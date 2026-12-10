import { createRequire } from "node:module";
import Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const http = require("node:http") as typeof import("node:http");
const https = require("node:https") as typeof import("node:https");
const net = require("node:net") as typeof import("node:net");

beforeEach(() => {
  vi.spyOn(http, "request").mockImplementation(() => { throw new Error("Network disabled"); });
  vi.spyOn(https, "request").mockImplementation(() => { throw new Error("Network disabled"); });
  vi.spyOn(net.Socket.prototype, "connect").mockImplementation(() => { throw new Error("Network disabled"); });
  vi.stubGlobal("fetch", () => { throw new Error("Network disabled"); });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("installed Anthropic SDK web search contract", () => {
  it("sends a single request with bounded server search and structured tool input", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => Response.json({
      id: "msg_test", type: "message", role: "assistant", model: "test",
      content: [
        { type: "web_search_tool_result", tool_use_id: "srv1", content: [
          { type: "web_search_result", url: "https://source.example/", title: "Source", encrypted_content: "test", page_age: null },
        ] },
        { type: "tool_use", id: "tool1", name: "submit_competitors", input: { candidates: [] } },
      ],
      stop_reason: "tool_use", stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 5, server_tool_use: { web_search_requests: 1, web_fetch_requests: 0 } },
    }));
    const client = new Anthropic({ apiKey: "test-key", maxRetries: 0, fetch: fetchMock });
    const response = await client.messages.create({
      model: "test", max_tokens: 256,
      messages: [{ role: "user", content: "Research competitors" }],
      tools: [
        { type: "web_search_20250305", name: "web_search", max_uses: 5 },
        { name: "submit_competitors", input_schema: { type: "object", properties: { candidates: { type: "array" } } } },
      ],
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const init = fetchMock.mock.calls[0][1];
    const body = JSON.parse(String(init?.body)) as { tools: Array<{ name: string; max_uses?: number }> };
    expect(body.tools).toEqual([
      expect.objectContaining({ type: "web_search_20250305", name: "web_search", max_uses: 5 }),
      expect.objectContaining({ name: "submit_competitors" }),
    ]);
    expect(response.content[0]).toMatchObject({
      type: "web_search_tool_result", content: [{ url: "https://source.example/" }],
    });
    expect(response.usage.server_tool_use?.web_search_requests).toBe(1);
  });
});
