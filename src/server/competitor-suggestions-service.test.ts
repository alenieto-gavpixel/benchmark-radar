import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  create: vi.fn(),
  verify: vi.fn(),
  claudeOptions: undefined as unknown,
}));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create: state.create };
    constructor(options: unknown) { state.claudeOptions = options; }
  },
}));
vi.mock("@/server/public-website", () => ({ verifyPublicWebsite: state.verify }));

import { suggestCompetitors } from "./competitor-suggestions";

const brief = {
  product: "Product", problem: "Problem", segment: "B2B", market: "Colombia",
  researchQuestion: "Question", ownValueProp: "", ownPricing: "",
  dimensions: ["Propuesta de valor", "Segmento objetivo", "Funcionalidades clave", "Precios y planes"],
  qa: [],
};
const options = {
  brief, competitorType: "directo", language: "es" as const,
  interview: [{ name: "Own", website: "https://own.example/" }],
  anthropicKey: "test", model: "test",
};
const candidate = {
  name: "Acme", website: "https://acme.example/", sourceUrl: "https://news.example/acme",
  reason: "B2B product", type: "indirecto",
};
function response(content: unknown[], stopReason = "tool_use") {
  return {
    content, stop_reason: stopReason,
    usage: { input_tokens: 120, output_tokens: 35, server_tool_use: { web_search_requests: 3 } },
  };
}
const resultBlock = {
  type: "web_search_tool_result",
  content: [{ type: "web_search_result", url: "https://news.example/acme", title: "Acme" }],
};
const finalBlock = { type: "tool_use", name: "submit_competitors", input: { candidates: [candidate] } };

beforeEach(() => {
  state.create.mockReset();
  state.verify.mockReset().mockResolvedValue({ ok: true });
});
afterEach(() => vi.restoreAllMocks());

describe("suggestion service", () => {
  it("uses one call with five searches, grounded sources and logged usage", async () => {
    state.create.mockResolvedValue(response([
      { type: "text", text: "Searching", citations: [] }, resultBlock, finalBlock,
    ]));
    const log = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const beforeAi = vi.fn();
    const output = await suggestCompetitors({ ...options, beforeAi });
    const request = state.create.mock.calls[0][0];
    expect(state.create).toHaveBeenCalledTimes(1);
    expect(state.claudeOptions).toMatchObject({ maxRetries: 0 });
    expect(request.tools).toEqual([
      { type: "web_search_20250305", name: "web_search", max_uses: 5 },
      expect.objectContaining({ name: "submit_competitors", input_schema: expect.objectContaining({ type: "object" }) }),
    ]);
    expect(request.system).toContain("entre 6 y 8");
    expect(request.system).toContain("independientemente de cuántos competidores se elegirán");
    expect(request.system).toContain("alternativas a los competidores conocidos");
    expect(request.system).toContain("comparativas y reseñas");
    expect(request.system).toContain("líderes del mercado, alternativas populares y nichos relevantes");
    expect(request.system).toContain("directos e indirectos");
    expect(request.system).toContain("Una misma fuente puede respaldar varios candidatos");
    expect(request.system).toContain("sin inventar");
    expect(JSON.parse(request.messages[0].content)).toMatchObject({
      plan: { product: "Product", segment: "B2B", market: "Colombia" },
      interviewCompetitors: options.interview,
    });
    expect(beforeAi).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith("[claude:competitor-suggestions]", {
      max_searches: 5, web_search_requests: 3, input_tokens: 120, output_tokens: 35, stop_reason: "tool_use",
    });
    expect(output.suggestions).toEqual([candidate]);
  });

  it.each([
    { interview: [] },
    { interview: options.interview },
    { interview: Array.from({ length: 4 }, (_, index) => ({
      name: `Known ${index + 1}`, website: `https://known${index + 1}.example/`,
    })) },
  ])("returns eight sourced candidates regardless of interview competitors", async ({ interview }) => {
    const candidates = Array.from({ length: 8 }, (_, index) => ({
      ...candidate, name: `Company ${index + 1}`, website: `https://company${index + 1}.example/`,
      type: index % 2 ? "indirecto" : "directo",
    }));
    state.create.mockResolvedValue(response([
      resultBlock, { type: "tool_use", name: "submit_competitors", input: { candidates } },
    ]));
    const output = await suggestCompetitors({ ...options, interview });
    expect(output.suggestions).toHaveLength(8);
    expect(output.suggestions.every((item) => item.sourceUrl === candidate.sourceUrl)).toBe(true);
    expect(output.discarded).toBe(0);
    expect(state.create).toHaveBeenCalledTimes(1);
  });

  it("accepts native web citations and rejects a fabricated source", async () => {
    const citation = { type: "web_search_result_location", url: candidate.sourceUrl };
    state.create.mockResolvedValue(response([
      { type: "text", text: "Evidence", citations: [citation] },
      { type: "tool_use", name: "submit_competitors", input: { candidates: [
        candidate, { ...candidate, name: "Fake", website: "https://fake.example/", sourceUrl: "https://fake.example/source" },
      ] } },
    ]));
    const output = await suggestCompetitors(options);
    expect(output.suggestions).toEqual([candidate]);
    expect(output.discarded).toBe(1);
  });

  it.each(["pause_turn", "max_tokens", "refusal"])("does not continue or accept an incomplete %s response", async (stopReason) => {
    state.create.mockResolvedValue(response([resultBlock, finalBlock], stopReason));
    await expect(suggestCompetitors(options)).rejects.toMatchObject({ stage: "validation" });
    expect(state.create).toHaveBeenCalledTimes(1);
    expect(state.verify).not.toHaveBeenCalled();
  });

  it("surfaces search tool errors and malformed or unverifiable output", async () => {
    state.create.mockResolvedValueOnce(response([
      { type: "web_search_tool_result", content: { type: "web_search_tool_result_error", error_code: "unavailable" } },
      finalBlock,
    ], "end_turn"));
    await expect(suggestCompetitors(options)).rejects.toMatchObject({ stage: "search" });
    state.create.mockResolvedValueOnce(response([resultBlock, { type: "tool_use", name: "submit_competitors", input: { candidates: "invalid" } }]));
    await expect(suggestCompetitors(options)).rejects.toMatchObject({ stage: "validation" });
    state.create.mockResolvedValueOnce(response([resultBlock, finalBlock]));
    state.verify.mockRejectedValueOnce(new Error("verification failed"));
    await expect(suggestCompetitors(options)).rejects.toMatchObject({ stage: "website" });
  });

  it("returns no candidates when searches yield no sources", async () => {
    state.create.mockResolvedValue(response([
      { type: "web_search_tool_result", content: [] }, finalBlock,
    ]));
    await expect(suggestCompetitors(options)).resolves.toEqual({
      suggestions: [], discarded: 1,
      discardedDetails: [{ name: "Acme", reason: "source_not_found" }],
    });
    expect(state.verify).not.toHaveBeenCalled();
  });

  it("rejects missing or multiple final tool calls", async () => {
    state.create.mockResolvedValueOnce(response([resultBlock]));
    await expect(suggestCompetitors(options)).rejects.toMatchObject({ stage: "validation" });
    state.create.mockResolvedValueOnce(response([resultBlock, finalBlock, finalBlock]));
    await expect(suggestCompetitors(options)).rejects.toMatchObject({ stage: "validation" });
  });

  it("rejects reported search usage beyond the authorized maximum", async () => {
    state.create.mockResolvedValue({
      ...response([resultBlock, finalBlock]),
      usage: { input_tokens: 1, output_tokens: 1, server_tool_use: { web_search_requests: 6 } },
    });
    await expect(suggestCompetitors(options)).rejects.toMatchObject({ stage: "validation" });
    expect(state.verify).not.toHaveBeenCalled();
  });
});
