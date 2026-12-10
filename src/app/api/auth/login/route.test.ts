import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  attempts: [] as Array<{ addressHash: string; attemptedAt: number }>,
}));

vi.mock("@/server/db", () => ({
  loginAttemptStore: {
    countFailures(addressHash: string, since: number) {
      return state.attempts.filter(
        (attempt) =>
          attempt.addressHash === addressHash && attempt.attemptedAt > since,
      ).length;
    },
    recordFailure(addressHash: string, attemptedAt: number) {
      state.attempts.push({ addressHash, attemptedAt });
    },
    clearFailures(addressHash: string) {
      state.attempts = state.attempts.filter(
        (attempt) => attempt.addressHash !== addressHash,
      );
    },
  },
}));

import { getSessionRole, verifySessionToken } from "@/lib/auth";
import { POST } from "./route";

const password = "local-only-password";
const secret = "5c1f5a2a3c4d5e6f7a8b9c0d1e2f3a4b";
const previousPassword = process.env.APP_PASSWORD;
const previousGuestPassword = process.env.GUEST_PASSWORD;
const previousSecret = process.env.SESSION_SECRET;

function loginRequest(candidate: string): Request {
  return new Request("http://localhost/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: candidate }),
  });
}

beforeEach(() => {
  state.attempts = [];
  process.env.APP_PASSWORD = password;
  delete process.env.GUEST_PASSWORD;
  process.env.SESSION_SECRET = secret;
  vi.stubEnv("NODE_ENV", "test");
});

afterEach(() => {
  if (previousPassword === undefined) {
    delete process.env.APP_PASSWORD;
  } else {
    process.env.APP_PASSWORD = previousPassword;
  }
  if (previousSecret === undefined) {
    delete process.env.SESSION_SECRET;
  } else {
    process.env.SESSION_SECRET = previousSecret;
  }
  vi.unstubAllEnvs();
  if (previousGuestPassword === undefined) delete process.env.GUEST_PASSWORD;
  else process.env.GUEST_PASSWORD = previousGuestPassword;
});

describe("POST /api/auth/login", () => {
  it("returns 401 and does not set a cookie for an incorrect password", async () => {
    const response = await POST(loginRequest("wrong-password"));
    expect(response.status).toBe(401);
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(state.attempts).toHaveLength(1);
  });

  it("sets a signed HttpOnly, SameSite=Strict seven-day cookie for the correct password", async () => {
    const response = await POST(loginRequest(password));
    const cookie = response.headers.get("set-cookie") ?? "";
    const token = cookie.match(/wat-session=([^;]+)/)?.[1];

    expect(response.status).toBe(200);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toContain("Max-Age=604800");
    expect(cookie).not.toContain("Secure");
    expect(token).toBeTruthy();
    expect(verifySessionToken(token, secret)).toBe(true);
    expect(state.attempts).toHaveLength(0);
  });

  it("accepts the configured password when Windows line endings follow it", async () => {
    process.env.APP_PASSWORD = `${password}\r\n`;

    const response = await POST(loginRequest(password));

    expect(response.status).toBe(200);
    expect(response.headers.has("set-cookie")).toBe(true);
  });

  it("reads a guest password at request time, preserves spaces and removes CRLF", async () => {
    process.env.GUEST_PASSWORD = " guest test \r\n";
    const response = await POST(loginRequest(" guest test "));
    const token = (response.headers.get("set-cookie") ?? "").match(/wat-session=([^;]+)/)?.[1];
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ role: "invitado" });
    expect(getSessionRole(token, secret, process.env.GUEST_PASSWORD)).toBe("invitado");
    expect(getSessionRole(token, secret, "changed")).toBeNull();
    expect(getSessionRole(token, secret, undefined)).toBeNull();

    const wrong = await POST(loginRequest("guest test"));
    expect(wrong.status).toBe(401);
    delete process.env.GUEST_PASSWORD;
    expect((await POST(loginRequest(" guest test "))).status).toBe(401);
  });

  it("marks the session cookie Secure in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const response = await POST(loginRequest(password));
    expect(response.headers.get("set-cookie")).toContain("Secure");
  });

  it("returns 429 after five failed attempts from the same address", async () => {
    for (let count = 0; count < 5; count += 1) {
      await POST(loginRequest("wrong-password"));
    }
    const response = await POST(loginRequest("wrong-password"));
    expect(response.status).toBe(429);
    expect(state.attempts).toHaveLength(5);
  });
});
