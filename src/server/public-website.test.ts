import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  addresses: ["8.8.8.8"],
  status: 200,
  body: "",
  location: undefined as string | undefined,
  requestOptions: null as null | { lookup: (...args: unknown[]) => void },
  calls: 0,
}));
vi.mock("node:dns/promises", () => ({ resolve4: vi.fn(async () => state.addresses) }));
vi.mock("node:http", () => ({ request: fakeRequest }));
vi.mock("node:https", () => ({ request: fakeRequest }));

function fakeRequest(_url: URL, options: { lookup: (...args: unknown[]) => void; method: string }, callback: (response: unknown) => void) {
  state.calls += 1;
  state.requestOptions = options;
  const emitter = new EventEmitter();
  return Object.assign(emitter, {
    end: () => queueMicrotask(() => {
      const response = Object.assign(new EventEmitter(), {
        statusCode: state.status,
        headers: { location: state.location },
        destroy: () => undefined,
      });
      callback(response);
      if (options.method === "GET" && state.status >= 400) {
        response.emit("data", Buffer.from(state.body));
        response.emit("close");
      }
    }),
  });
}

import { verifyPublicWebsite } from "./public-website";

beforeEach(() => {
  state.addresses = ["8.8.8.8"];
  state.status = 200;
  state.body = "";
  state.location = undefined;
  state.requestOptions = null;
  state.calls = 0;
});

describe("public website verification", () => {
  it("pins a verified public DNS address and rejects unreachable statuses", async () => {
    expect(await verifyPublicWebsite("https://example.com/")).toBe(true);
    const callback = vi.fn();
    state.requestOptions?.lookup("example.com", {}, callback);
    expect(callback).toHaveBeenCalledWith(null, "8.8.8.8", 4);
    state.status = 500;
    expect(await verifyPublicWebsite("https://example.com/")).toBe(false);
  });

  it("rejects private DNS answers and redirects to non-public URLs before requesting them", async () => {
    state.addresses = ["127.0.0.1"];
    expect(await verifyPublicWebsite("https://example.com/")).toBe(false);
    expect(state.calls).toBe(0);
    state.addresses = ["8.8.8.8"];
    state.status = 302;
    state.location = "http://localhost/private";
    expect(await verifyPublicWebsite("https://example.com/")).toBe(false);
    expect(state.calls).toBe(1);
  });

  it("reports the status and sanitized body when the fallback GET fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    state.status = 403;
    state.body = '{"error":"denied","authorization":"Bearer private-value"}';
    expect(await verifyPublicWebsite("https://example.com/")).toBe(false);
    expect(log).toHaveBeenCalledWith("[competitor-suggestions] request failed", {
      stage: "website", message: "El sitio no respondió correctamente.", status: 403,
      body: { error: "denied", authorization: "[redacted]" },
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain("private-value");
    log.mockRestore();
  });
});
