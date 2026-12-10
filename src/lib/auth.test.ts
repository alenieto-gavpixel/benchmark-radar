import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";
import {
  AUTH_SESSION_TTL_SECONDS,
  LOGIN_FAILURE_WINDOW_MS,
  checkPasswordAttempt,
  createSessionToken,
  decideAuthRequest,
  getAuthConfigurationError,
  readRuntimeAuthEnvironment,
  resolveClientAddress,
  verifySessionToken,
  type LoginAttemptStore,
} from "@/lib/auth";

const password = "local-only-password";
const secret = "5c1f5a2a3c4d5e6f7a8b9c0d1e2f3a4b";
const configuredEnvironment = {
  APP_PASSWORD: password,
  SESSION_SECRET: secret,
};
const originalPassword = process.env.APP_PASSWORD;
const originalGuestPassword = process.env.GUEST_PASSWORD;
const originalSecret = process.env.SESSION_SECRET;

beforeEach(() => {
  process.env.APP_PASSWORD = password;
  delete process.env.GUEST_PASSWORD;
  process.env.SESSION_SECRET = secret;
});

afterEach(() => {
  if (originalPassword === undefined) {
    delete process.env.APP_PASSWORD;
  } else {
    process.env.APP_PASSWORD = originalPassword;
  }
  if (originalSecret === undefined) {
    delete process.env.SESSION_SECRET;
  } else {
    process.env.SESSION_SECRET = originalSecret;
  }
  if (originalGuestPassword === undefined) delete process.env.GUEST_PASSWORD;
  else process.env.GUEST_PASSWORD = originalGuestPassword;
});

function createMemoryStore(): LoginAttemptStore {
  const attempts = new Map<string, number[]>();
  return {
    countFailures(addressKey, since) {
      return (attempts.get(addressKey) ?? []).filter((time) => time > since)
        .length;
    },
    recordFailure(addressKey, attemptedAt) {
      attempts.set(addressKey, [
        ...(attempts.get(addressKey) ?? []),
        attemptedAt,
      ]);
    },
    clearFailures(addressKey) {
      attempts.delete(addressKey);
    },
  };
}

describe("app authentication", () => {
  it("blocks unauthenticated API requests and redirects pages to login", () => {
    expect(
      decideAuthRequest({
        pathname: "/api/projects",
        environment: configuredEnvironment,
      }),
    ).toBe("unauthorized");
    expect(
      decideAuthRequest({
        pathname: "/",
        environment: configuredEnvironment,
      }),
    ).toBe("redirect_to_login");
  });

  it("returns an API 401 and redirects an unauthenticated page request", async () => {
    const apiResponse = proxy(
      new NextRequest("http://localhost/api/projects"),
    );
    expect(apiResponse.status).toBe(401);
    expect(await apiResponse.json()).toMatchObject({
      error: "Inicia sesión para continuar.",
    });

    const pageResponse = proxy(new NextRequest("http://localhost/"));
    expect(pageResponse.status).toBe(307);
    expect(pageResponse.headers.get("location")).toBe("http://localhost/login");
  });

  it("allows the public health endpoint without opening other APIs", async () => {
    const healthResponse = proxy(
      new NextRequest("http://localhost/api/health"),
    );
    const projectsResponse = proxy(
      new NextRequest("http://localhost/api/projects"),
    );

    expect(healthResponse.status).toBe(200);
    expect(projectsResponse.status).toBe(401);
  });

  it("rejects an incorrect password", () => {
    expect(
      checkPasswordAttempt({
        candidate: "wrong-password",
        expectedPassword: password,
        address: "203.0.113.12",
        sessionSecret: secret,
        store: createMemoryStore(),
      }),
    ).toBe("invalid_password");
  });

  it("accepts the correct password and creates a valid seven-day session", () => {
    const now = Date.UTC(2026, 11, 5);
    const store = createMemoryStore();
    expect(
      checkPasswordAttempt({
        candidate: password,
        expectedPassword: password,
        address: "203.0.113.12",
        sessionSecret: secret,
        store,
        now,
      }),
    ).toBe("authenticated");

    const token = createSessionToken(secret, now);
    expect(verifySessionToken(token, secret, now)).toBe(true);
    expect(
      verifySessionToken(
        token,
        secret,
        now + AUTH_SESSION_TTL_SECONDS * 1000 + 1000,
      ),
    ).toBe(false);
    expect(
      decideAuthRequest({
        pathname: "/api/projects",
        sessionToken: token,
        environment: configuredEnvironment,
        now,
      }),
    ).toBe("allow");
  });

  it("reads current runtime credentials and ignores only trailing Windows line endings", () => {
    process.env.APP_PASSWORD = `${password}\r\n`;
    process.env.SESSION_SECRET = `${secret}\r`;

    expect(readRuntimeAuthEnvironment()).toEqual({
      APP_PASSWORD: password,
      GUEST_PASSWORD: undefined,
      SESSION_SECRET: secret,
    });

    process.env.APP_PASSWORD = ` ${password} `;
    expect(readRuntimeAuthEnvironment().APP_PASSWORD).toBe(` ${password} `);
  });

  it("limits an address after five failures and reopens the window after fifteen minutes", () => {
    const now = Date.UTC(2026, 11, 5);
    const store = createMemoryStore();
    const attempt = (at: number) =>
      checkPasswordAttempt({
        candidate: "wrong-password",
        expectedPassword: password,
        address: "203.0.113.12",
        sessionSecret: secret,
        store,
        now: at,
      });

    for (let count = 0; count < 5; count += 1) {
      expect(attempt(now + count)).toBe("invalid_password");
    }
    expect(attempt(now + 6)).toBe("rate_limited");
    expect(attempt(now + LOGIN_FAILURE_WINDOW_MS)).toBe(
      "invalid_password",
    );
  });

  it("does not share failure counts between client addresses", () => {
    const store = createMemoryStore();
    const base = {
      expectedPassword: password,
      sessionSecret: secret,
      store,
    };
    for (let count = 0; count < 5; count += 1) {
      checkPasswordAttempt({
        ...base,
        candidate: "wrong-password",
        address: "203.0.113.12",
      });
    }
    expect(
      checkPasswordAttempt({
        ...base,
        candidate: password,
        address: "203.0.113.13",
      }),
    ).toBe("authenticated");
    expect(
      checkPasswordAttempt({
        ...base,
        candidate: password,
        address: "203.0.113.12",
      }),
    ).toBe("rate_limited");
  });

  it("clears recent failures after a successful login from the same address", () => {
    const store = createMemoryStore();
    const base = {
      expectedPassword: password,
      address: "203.0.113.12",
      sessionSecret: secret,
      store,
    };
    for (let count = 0; count < 2; count += 1) {
      checkPasswordAttempt({ ...base, candidate: "wrong-password" });
    }
    expect(
      checkPasswordAttempt({ ...base, candidate: password }),
    ).toBe("authenticated");

    for (let count = 0; count < 5; count += 1) {
      expect(
        checkPasswordAttempt({ ...base, candidate: "wrong-password" }),
      ).toBe("invalid_password");
    }
    expect(
      checkPasswordAttempt({ ...base, candidate: "wrong-password" }),
    ).toBe("rate_limited");
  });

  it("fails closed when the password is missing or the signing secret is short", () => {
    expect(getAuthConfigurationError({ SESSION_SECRET: secret })).toBe(
      "missing_password",
    );
    expect(
      getAuthConfigurationError({
        APP_PASSWORD: password,
        SESSION_SECRET: "too-short",
      }),
    ).toBe("invalid_session_secret");
    expect(
      decideAuthRequest({
        pathname: "/api/projects",
        environment: { APP_PASSWORD: password, SESSION_SECRET: "short" },
      }),
    ).toBe("misconfigured");
  });

  it("returns a setup error instead of opening the API when configuration is absent", async () => {
    delete process.env.APP_PASSWORD;
    delete process.env.SESSION_SECRET;
    const response = proxy(
      new NextRequest("http://localhost/api/projects"),
    );
    expect(response.status).toBe(503);
    expect((await response.json()).error).toContain("no está configurada");
  });

  it("uses the first forwarded address in production and the direct address locally", () => {
    expect(
      resolveClientAddress("198.51.100.10, 10.0.0.2", "production"),
    ).toBe("198.51.100.10");
    expect(resolveClientAddress("198.51.100.11", "development")).toBe(
      "198.51.100.11",
    );
    expect(
      resolveClientAddress("198.51.100.10, 10.0.0.2", "development"),
    ).toBe("10.0.0.2");
    expect(resolveClientAddress(null, "development")).toBe("127.0.0.1");
    expect(resolveClientAddress("invalid", "production")).toBe("unknown");
  });
});
