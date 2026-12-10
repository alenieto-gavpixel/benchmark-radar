import { afterEach, describe, expect, it, vi } from "vitest";
import { inSuggestionStage, logSuggestionFailure } from "./competitor-suggestion-errors";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("suggestion failure diagnostics", () => {
  it("logs stage, message, HTTP status and body while redacting sensitive data", () => {
    vi.stubEnv("FIRECRAWL_API_KEY", "fc-secret-example");
    vi.stubEnv("ANTHROPIC_API_KEY", "ai-secret-example");
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const error = Object.assign(new Error("Failure Bearer fc-secret-example"), {
      status: 400,
      code: "BAD_REQUEST",
      response: {
        data: {
          error: "Invalid query",
          authorization: "Basic not-a-known-secret",
          nested: { apiKey: "another-secret", detail: "ai-secret-example", headers: { other: "private" } },
        },
        headers: { authorization: "should-not-be-logged" },
      },
    });
    logSuggestionFailure("search", error);
    expect(log).toHaveBeenCalledWith("[competitor-suggestions] request failed", {
      stage: "search",
      message: "Failure Bearer [redacted]",
      status: 400,
      code: "BAD_REQUEST",
      body: {
        error: "Invalid query",
        authorization: "[redacted]",
        nested: { apiKey: "[redacted]", detail: "[redacted]", headers: "[redacted]" },
      },
    });
    const output = JSON.stringify(log.mock.calls);
    for (const secret of ["fc-secret-example", "ai-secret-example", "another-secret", "should-not-be-logged", "not-a-known-secret"]) {
      expect(output).not.toContain(secret);
    }
  });

  it("preserves the most specific stage when a nested operation fails", async () => {
    await expect(inSuggestionStage("validation", () =>
      inSuggestionStage("website", () => { throw new Error("offline"); }),
    )).rejects.toMatchObject({ stage: "website", original: { message: "offline" } });
  });

  it("redacts credentials in plain-text error bodies", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    logSuggestionFailure("search", Object.assign(new Error("failure"), {
      response: { status: 401, data: 'authorization: "Basic credential-example"\napi_key=another-credential' },
    }));
    const output = JSON.stringify(log.mock.calls);
    expect(output).not.toContain("credential-example");
    expect(output).not.toContain("another-credential");
    expect(output).toContain("[redacted]");
  });
});
