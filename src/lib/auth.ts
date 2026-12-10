import {
  createHash,
  createHmac,
  timingSafeEqual,
} from "node:crypto";
import { isIP } from "node:net";

export const AUTH_SESSION_COOKIE = "wat-session";
export const AUTH_SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
export const LOGIN_FAILURE_LIMIT = 5;
export const LOGIN_FAILURE_WINDOW_MS = 15 * 60 * 1000;

const SESSION_SECRET_MIN_LENGTH = 32;

export type AuthRole = "dueña" | "invitado";

export type AuthEnvironment = {
  APP_PASSWORD?: string;
  GUEST_PASSWORD?: string;
  SESSION_SECRET?: string;
};

export type LoginAttemptStore = {
  countFailures: (addressKey: string, since: number) => number;
  recordFailure: (addressKey: string, attemptedAt: number) => void;
  clearFailures: (addressKey: string) => void;
};

export type AuthDecision =
  | "allow"
  | "redirect_to_home"
  | "redirect_to_login"
  | "unauthorized"
  | "misconfigured";

function withoutTrailingLineBreaks(value: string | undefined): string | undefined {
  return value?.replace(/[\r\n]+$/u, "");
}

export function readRuntimeAuthEnvironment(): AuthEnvironment {
  return {
    APP_PASSWORD: withoutTrailingLineBreaks(process.env.APP_PASSWORD),
    GUEST_PASSWORD: withoutTrailingLineBreaks(process.env.GUEST_PASSWORD),
    SESSION_SECRET: withoutTrailingLineBreaks(process.env.SESSION_SECRET),
  };
}

export function getAuthConfigurationError(
  environment: AuthEnvironment,
): "missing_password" | "invalid_session_secret" | null {
  const appPassword = withoutTrailingLineBreaks(environment.APP_PASSWORD);
  const sessionSecret = withoutTrailingLineBreaks(environment.SESSION_SECRET);
  if (!appPassword) {
    return "missing_password";
  }
  if (
    !sessionSecret ||
    Array.from(sessionSecret).length < SESSION_SECRET_MIN_LENGTH
  ) {
    return "invalid_session_secret";
  }
  return null;
}

export function verifyPassword(candidate: string, expected: string): boolean {
  const candidateDigest = createHash("sha256")
    .update(withoutTrailingLineBreaks(candidate) ?? "", "utf8")
    .digest();
  const expectedDigest = createHash("sha256")
    .update(withoutTrailingLineBreaks(expected) ?? "", "utf8")
    .digest();
  return timingSafeEqual(candidateDigest, expectedDigest);
}

function sessionSignature(encodedPayload: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(encodedPayload).digest();
}

function guestSessionSecret(secret: string, password: string): string {
  return createHmac("sha256", secret)
    .update("guest-session:")
    .update(createHash("sha256").update(password, "utf8").digest())
    .digest("hex");
}

export function createSessionToken(
  secret: string,
  now = Date.now(),
  role: AuthRole = "dueña",
  guestPassword?: string,
): string {
  const sessionSecret = withoutTrailingLineBreaks(secret) ?? "";
  if (Array.from(sessionSecret).length < SESSION_SECRET_MIN_LENGTH) {
    throw new Error("SESSION_SECRET debe tener al menos 32 caracteres.");
  }
  const guest = withoutTrailingLineBreaks(guestPassword);
  if (role === "invitado" && !guest) {
    throw new Error("GUEST_PASSWORD es necesario para crear una sesión de invitado.");
  }
  const issuedAt = Math.floor(now / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      version: 2,
      role,
      issuedAt,
      expiresAt: issuedAt + AUTH_SESSION_TTL_SECONDS,
    }),
  ).toString("base64url");
  const signingSecret = role === "invitado"
    ? guestSessionSecret(sessionSecret, guest!)
    : sessionSecret;
  const signature = sessionSignature(payload, signingSecret);
  return `${payload}.${signature.toString("base64url")}`;
}

export function getSessionRole(
  token: string | undefined,
  secret: string | undefined,
  guestPassword?: string,
  now = Date.now(),
): AuthRole | null {
  const sessionSecret = withoutTrailingLineBreaks(secret);
  if (
    !token ||
    !sessionSecret ||
    Array.from(sessionSecret).length < SESSION_SECRET_MIN_LENGTH ||
    token.length > 512
  ) {
    return null;
  }

  const [encodedPayload, encodedSignature, ...extra] = token.split(".");
  if (!encodedPayload || !encodedSignature || extra.length > 0) {
    return null;
  }

  let actualSignature: Buffer;
  let payload: unknown;
  try {
    actualSignature = Buffer.from(encodedSignature, "base64url");
    payload = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8"),
    ) as unknown;
  } catch {
    return null;
  }

  if (!payload || typeof payload !== "object") {
    return null;
  }
  const record = payload as Record<string, unknown>;
  const role = record.version === 1 ? "dueña"
    : record.version === 2 && (record.role === "dueña" || record.role === "invitado")
      ? record.role : null;
  const guest = withoutTrailingLineBreaks(guestPassword);
  if (!role || (role === "invitado" && !guest)) {
    return null;
  }
  const signingSecret = role === "invitado"
    ? guestSessionSecret(sessionSecret, guest!)
    : sessionSecret;
  const expectedSignature = sessionSignature(encodedPayload, signingSecret);
  if (
    actualSignature.length !== expectedSignature.length ||
    !timingSafeEqual(actualSignature, expectedSignature)
  ) {
    return null;
  }

  const currentTime = Math.floor(now / 1000);
  const valid = (
    Number.isSafeInteger(record.issuedAt) &&
    Number.isSafeInteger(record.expiresAt) &&
    (record.issuedAt as number) <= currentTime + 60 &&
    (record.expiresAt as number) > currentTime &&
    (record.expiresAt as number) - (record.issuedAt as number) <=
      AUTH_SESSION_TTL_SECONDS
  );
  return valid ? role : null;
}

export function verifySessionToken(
  token: string | undefined,
  secret: string | undefined,
  now = Date.now(),
  guestPassword?: string,
): boolean {
  return getSessionRole(token, secret, guestPassword, now) !== null;
}

export function getRequestRole(
  request: Request,
  environment = readRuntimeAuthEnvironment(),
): AuthRole | null {
  if (getAuthConfigurationError(environment)) return null;
  const cookie = request.headers.get("cookie")?.split(";")
    .map((item) => item.trim())
    .find((item) => item.startsWith(`${AUTH_SESSION_COOKIE}=`));
  return getSessionRole(
    cookie?.slice(AUTH_SESSION_COOKIE.length + 1),
    environment.SESSION_SECRET,
    environment.GUEST_PASSWORD,
  );
}

export function decideAuthRequest(input: {
  pathname: string;
  sessionToken?: string;
  environment: AuthEnvironment;
  now?: number;
}): AuthDecision {
  const isLoginPage = input.pathname === "/login";
  const isLoginApi = input.pathname === "/api/auth/login";
  const isHealthApi = input.pathname === "/api/health";
  const isApi =
    input.pathname === "/api" || input.pathname.startsWith("/api/");
  if (isHealthApi) {
    return "allow";
  }
  const environment = {
    APP_PASSWORD: withoutTrailingLineBreaks(input.environment.APP_PASSWORD),
    GUEST_PASSWORD: withoutTrailingLineBreaks(input.environment.GUEST_PASSWORD),
    SESSION_SECRET: withoutTrailingLineBreaks(input.environment.SESSION_SECRET),
  };
  const configurationError = getAuthConfigurationError(environment);

  if (isLoginPage || isLoginApi) {
    if (configurationError || isLoginApi) {
      return "allow";
    }
    return verifySessionToken(
      input.sessionToken,
      environment.SESSION_SECRET,
      input.now,
      environment.GUEST_PASSWORD,
    )
      ? "redirect_to_home"
      : "allow";
  }

  if (configurationError) {
    return isApi ? "misconfigured" : "redirect_to_login";
  }

  if (
    verifySessionToken(
      input.sessionToken,
      environment.SESSION_SECRET,
      input.now,
      environment.GUEST_PASSWORD,
    )
  ) {
    return "allow";
  }
  return isApi ? "unauthorized" : "redirect_to_login";
}

export function resolveClientAddress(
  forwardedFor: string | null,
  environment: string | undefined,
): string {
  if (environment === "production") {
    const proxyAddress = forwardedFor?.split(",")[0]?.trim();
    return proxyAddress && isIP(proxyAddress) ? proxyAddress : "unknown";
  }

  const directAddresses = forwardedFor
    ?.split(",")
    .map((address) => address.trim())
    .filter((address) => isIP(address));
  return directAddresses?.[directAddresses.length - 1] ?? "127.0.0.1";
}

export function checkPasswordAttempt(input: {
  candidate: string;
  expectedPassword: string;
  guestPassword?: string;
  address: string;
  sessionSecret: string;
  store: LoginAttemptStore;
  now?: number;
}): "authenticated" | "guest_authenticated" | "invalid_password" | "rate_limited" {
  const now = input.now ?? Date.now();
  const sessionSecret = withoutTrailingLineBreaks(input.sessionSecret) ?? "";
  const addressKey = createHmac("sha256", sessionSecret)
    .update(input.address)
    .digest("hex");
  const failures = input.store.countFailures(
    addressKey,
    now - LOGIN_FAILURE_WINDOW_MS,
  );
  if (failures >= LOGIN_FAILURE_LIMIT) {
    return "rate_limited";
  }

  const ownerMatches = verifyPassword(input.candidate, input.expectedPassword);
  const guestMatches = input.guestPassword
    ? verifyPassword(input.candidate, input.guestPassword)
    : false;
  if (!ownerMatches && !guestMatches) {
    input.store.recordFailure(addressKey, now);
    return "invalid_password";
  }

  input.store.clearFailures(addressKey);
  return ownerMatches ? "authenticated" : "guest_authenticated";
}
