import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/db", () => ({
  loginAttemptStore: {
    countFailures: () => 0,
    recordFailure: vi.fn(),
    clearFailures: vi.fn(),
  },
}));

import { POST as login } from "../login/route";
import { POST as logout } from "./route";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/auth/logout", () => {
  it.each(["test", "production"])(
    "expires the session cookie with the login attributes in %s",
    async (environment) => {
      vi.stubEnv("NODE_ENV", environment);
      vi.stubEnv("APP_PASSWORD", "test-password");
      vi.stubEnv("SESSION_SECRET", "test-session-secret-at-least-32-characters");
      vi.stubEnv("GUEST_PASSWORD", "");

      const loginResponse = await login(new Request("https://example.test/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": "203.0.113.1",
          "X-Forwarded-Proto": "https",
        },
        body: JSON.stringify({ password: "test-password" }),
      }));
      const logoutResponse = await logout();
      const loginCookie = loginResponse.headers.get("set-cookie") ?? "";
      const logoutCookie = logoutResponse.headers.get("set-cookie") ?? "";

      expect(loginResponse.status).toBe(200);
      expect(logoutResponse.status).toBe(200);
      expect(await logoutResponse.json()).toEqual({ authenticated: false });
      expect(logoutCookie).toMatch(/^wat-session=;/);
      expect(logoutCookie).toMatch(/Max-Age=0/i);
      expect(logoutCookie).toMatch(/Expires=Thu, 01 Jan 1970 00:00:00 GMT/i);
      for (const attribute of [/Path=\//i, /HttpOnly/i, /SameSite=Strict/i]) {
        expect(loginCookie).toMatch(attribute);
        expect(logoutCookie).toMatch(attribute);
      }
      expect(/;\s*Secure(?:;|$)/i.test(logoutCookie)).toBe(
        /;\s*Secure(?:;|$)/i.test(loginCookie),
      );
      expect(/;\s*Secure(?:;|$)/i.test(logoutCookie)).toBe(environment === "production");
      expect(loginCookie).not.toMatch(/;\s*Domain=/i);
      expect(logoutCookie).not.toMatch(/;\s*Domain=/i);
    },
  );
});
