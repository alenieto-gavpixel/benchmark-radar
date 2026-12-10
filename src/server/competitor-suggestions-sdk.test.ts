import { createRequire } from "node:module";
import type { AxiosStatic, InternalAxiosRequestConfig } from "axios";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const http = require("node:http") as typeof import("node:http");
const https = require("node:https") as typeof import("node:https");
const net = require("node:net") as typeof import("node:net");
const requireFromSdk = createRequire(require.resolve("@mendable/firecrawl-js"));
const axios = requireFromSdk("axios") as AxiosStatic;
const { default: Firecrawl } = require("@mendable/firecrawl-js") as typeof import("@mendable/firecrawl-js");
const request = vi.fn();

beforeEach(() => {
  request.mockReset();
  vi.spyOn(http, "request").mockImplementation(() => { throw new Error("Network disabled"); });
  vi.spyOn(https, "request").mockImplementation(() => { throw new Error("Network disabled"); });
  vi.spyOn(net.Socket.prototype, "connect").mockImplementation(() => { throw new Error("Network disabled"); });
  vi.stubGlobal("fetch", () => { throw new Error("Network disabled"); });
  const instance = axios.create();
  instance.defaults.adapter = async (config) => request(config);
  vi.spyOn(axios, "create").mockReturnValue(instance);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("installed Firecrawl SDK search contract", () => {
  it("makes one v2 request and exposes the web results", async () => {
    request.mockImplementation(async (config: InternalAxiosRequestConfig) => ({
      config, status: 200, statusText: "OK", headers: {},
      data: { success: true, data: { web: [{ url: "https://acme.example/", title: "Acme" }] } },
    }));
    const client = new Firecrawl({ apiKey: "test-key", maxRetries: 1 });
    const output = await client.search("Product B2B Colombia directo competitors", {
      sources: ["web"], limit: 20,
    });
    expect(request).toHaveBeenCalledTimes(1);
    const config = request.mock.calls[0][0] as InternalAxiosRequestConfig;
    expect(config.method).toBe("post");
    expect(config.url).toBe("/v2/search");
    const body = JSON.parse(String(config.data)) as Record<string, unknown>;
    expect(body).toMatchObject({
      query: "Product B2B Colombia directo competitors", limit: 20, sources: ["web"],
    });
    expect(body).not.toHaveProperty("lang");
    expect(body).not.toHaveProperty("location");
    expect(output.web).toEqual([{ url: "https://acme.example/", title: "Acme" }]);
  });

  it.each([400, 502])("sends no retry after HTTP %s and preserves its status and details", async (status) => {
    request.mockImplementation(async (config: InternalAxiosRequestConfig) => {
      throw new axios.AxiosError("Bad request", "ERR_BAD_REQUEST", config, undefined, {
        config, status, statusText: "Bad Request", headers: {},
        data: { error: "Bad query", details: [{ message: "Invalid" }] },
      });
    });
    const client = new Firecrawl({ apiKey: "test-key", maxRetries: 1 });
    await expect(client.search("query", { sources: ["web"], limit: 20 })).rejects.toMatchObject({
      status, message: expect.stringContaining("Bad query"), details: [{ message: "Invalid" }],
    });
    expect(request).toHaveBeenCalledTimes(1);
  });
});
