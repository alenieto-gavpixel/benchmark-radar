import { afterEach, describe, expect, it, vi } from "vitest";
import { register } from "./instrumentation";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("server startup auth diagnostics", () => {
  it("logs only runtime credential lengths in development on Node.js", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("APP_PASSWORD", "test-password");
    vi.stubEnv("GUEST_PASSWORD", "guest-test\r\n");
    vi.stubEnv("SESSION_SECRET", "test-session-secret-with-more-than-32-characters");
    const log = vi.spyOn(console, "info").mockImplementation(() => {});

    await register();

    expect(log.mock.calls).toEqual([
      ["APP_PASSWORD cargada: 13 caracteres"],
      ["GUEST_PASSWORD cargada: 10 caracteres"],
      ["SESSION_SECRET cargada: 48 caracteres"],
    ]);
    expect(JSON.stringify(log.mock.calls)).not.toContain("test-password");
    expect(JSON.stringify(log.mock.calls)).not.toContain("guest-test");
    expect(JSON.stringify(log.mock.calls)).not.toContain(
      "test-session-secret-with-more-than-32-characters",
    );
  });

  it("does not log auth configuration outside development", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    const log = vi.spyOn(console, "info").mockImplementation(() => {});

    await register();

    expect(log).not.toHaveBeenCalled();
  });
});
