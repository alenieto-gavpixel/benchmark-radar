import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

type MockResponse = { status?: number; location?: string; error?: Error; body?: string };
const state = vi.hoisted(() => ({
  ipv4: ["8.8.8.8"],
  ipv6: [] as string[],
  dnsError: null as Error | null,
  ipv4Error: null as Error | null,
  ipv6Error: null as Error | null,
  responses: [] as MockResponse[],
  requests: [] as Array<{ url: string; method: string; headers: Record<string, string>; lookup: (...args: unknown[]) => void }>,
}));
vi.mock("node:dns/promises", () => ({
  resolve4: vi.fn(async () => { if (state.dnsError || state.ipv4Error) throw state.dnsError ?? state.ipv4Error; return state.ipv4; }),
  resolve6: vi.fn(async () => { if (state.dnsError || state.ipv6Error) throw state.dnsError ?? state.ipv6Error; return state.ipv6; }),
}));
vi.mock("node:http", () => ({ request: fakeRequest }));
vi.mock("node:https", () => ({ request: fakeRequest }));

function fakeRequest(url: URL, options: { lookup: (...args: unknown[]) => void; method: string; headers: Record<string, string> }, callback: (response: unknown) => void) {
  state.requests.push({ url: url.toString(), ...options });
  const result = state.responses.shift() ?? { status: 200 };
  const emitter = new EventEmitter();
  return Object.assign(emitter, {
    end: () => queueMicrotask(() => {
      if (result.error) {
        emitter.emit("error", result.error);
        return;
      }
      const response = Object.assign(new EventEmitter(), {
        statusCode: result.status,
        headers: { location: result.location },
        destroy: () => undefined,
      });
      callback(response);
      if (options.method === "GET" && (result.status === 404 || result.status === 410 || (result.status ?? 0) >= 500)) {
        response.emit("data", Buffer.from(result.body ?? ""));
        response.emit("close");
      }
    }),
  });
}

import { verifyPublicWebsite } from "./public-website";

beforeEach(() => {
  state.ipv4 = ["8.8.8.8"];
  state.ipv6 = [];
  state.dnsError = null;
  state.ipv4Error = null;
  state.ipv6Error = null;
  state.responses = [];
  state.requests = [];
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("public website verification", () => {
  it.each([401, 403, 405, 429])("accepts an existing site returning HTTP %i after retrying GET", async (status) => {
    state.responses = [{ status }, { status }];
    expect(await verifyPublicWebsite("https://example.com/")).toEqual({ ok: true });
    expect(state.requests.map((request) => request.method)).toEqual(["HEAD", "GET"]);
    expect(state.requests[0].headers["user-agent"]).toContain("Mozilla/5.0");
  });

  it("falls back to GET after a failed HEAD and follows public redirects", async () => {
    state.responses = [{ error: new Error("HEAD failed") }, { status: 302, location: "https://other.example/" }, { status: 200 }];
    expect(await verifyPublicWebsite("https://example.com/")).toEqual({ ok: true });
    expect(state.requests.map((request) => request.method)).toEqual(["HEAD", "GET", "HEAD"]);
    expect(state.requests[2].url).toBe("https://other.example/");
  });

  it("accepts a protected HEAD response even if its GET fails", async () => {
    state.responses = [{ status: 403 }, { error: new Error("connection closed") }];
    expect(await verifyPublicWebsite("https://example.com/")).toEqual({ ok: true });
  });

  it.each([404, 410])("rejects a confirmed HTTP %i", async (status) => {
    state.responses = [{ status }, { status }];
    expect(await verifyPublicWebsite("https://example.com/")).toEqual({ ok: false, reason: "website_not_found" });
  });

  it("rejects persistent 5xx but accepts a successful GET retry", async () => {
    state.responses = [{ status: 503 }, { status: 503 }];
    expect(await verifyPublicWebsite("https://example.com/")).toEqual({ ok: false, reason: "website_server_error" });
    state.responses = [{ status: 503 }, { status: 200 }];
    expect(await verifyPublicWebsite("https://example.com/")).toEqual({ ok: true });
  });

  it("reports DNS failures and timeouts", async () => {
    state.dnsError = Object.assign(new Error("DNS unavailable"), { code: "ENOTFOUND" });
    expect(await verifyPublicWebsite("https://example.com/")).toEqual({ ok: false, reason: "website_dns" });
    state.dnsError = null;
    state.responses = [
      { error: Object.assign(new Error("timeout"), { name: "AbortError" }) },
      { error: Object.assign(new Error("timeout"), { name: "AbortError" }) },
    ];
    expect(await verifyPublicWebsite("https://example.com/")).toEqual({ ok: false, reason: "website_timeout" });
  });

  it("uses verified IPv6 addresses and falls back when IPv4 cannot connect", async () => {
    state.ipv6 = ["2606:4700:4700::1111"];
    state.responses = [{ error: new Error("IPv4 unreachable") }, { status: 200 }];
    expect(await verifyPublicWebsite("https://example.com/")).toEqual({ ok: true });
    const callback = vi.fn();
    state.requests[1].lookup("example.com", {}, callback);
    expect(callback).toHaveBeenCalledWith(null, "2606:4700:4700::1111", 6);
  });

  it("accepts IPv6-only domains when DNS has no IPv4 record", async () => {
    state.ipv4Error = Object.assign(new Error("No A records"), { code: "ENODATA" });
    state.ipv6 = ["2606:4700:4700::1111"];
    expect(await verifyPublicWebsite("https://example.com/")).toEqual({ ok: true });
    const callback = vi.fn();
    state.requests[0].lookup("example.com", {}, callback);
    expect(callback).toHaveBeenCalledWith(null, "2606:4700:4700::1111", 6);
  });

  it("accepts public IP literals but blocks private or mapped addresses and unsafe DNS answers", async () => {
    expect(await verifyPublicWebsite("https://8.8.8.8/")).toEqual({ ok: true });
    expect(await verifyPublicWebsite("https://[2606:4700:4700::1111]/")).toEqual({ ok: true });
    for (const address of ["127.0.0.1", "10.0.0.1", "::1", "fc00::1", "fe80::1", "::ffff:127.0.0.1", "2002:7f00:1::"]) {
      state.ipv6 = address.includes(":") ? [address] : [];
      state.ipv4 = address.includes(":") ? ["8.8.8.8"] : [address];
      state.requests = [];
      expect(await verifyPublicWebsite("https://example.com/")).toEqual({ ok: false, reason: "website_unsafe" });
      expect(state.requests).toHaveLength(0);
    }
    expect(await verifyPublicWebsite("http://[::1]/")).toEqual({ ok: false, reason: "website_unsafe" });
  });

  it("rejects redirects to private destinations", async () => {
    state.responses = [{ status: 302, location: "http://localhost/private" }];
    expect(await verifyPublicWebsite("https://example.com/")).toEqual({ ok: false, reason: "website_unsafe" });
    expect(state.requests).toHaveLength(1);
  });

  it("logs sanitized error bodies for unreachable pages", async () => {
    state.responses = [
      { status: 404 },
      { status: 404, body: '{"error":"missing","authorization":"Bearer private-value"}' },
    ];
    await verifyPublicWebsite("https://example.com/");
    expect(vi.mocked(console.error)).toHaveBeenCalledWith("[competitor-suggestions] request failed", {
      stage: "website", message: "El sitio no respondió correctamente.", status: 404,
      body: { error: "missing", authorization: "[redacted]" },
    });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("private-value");
  });
});
