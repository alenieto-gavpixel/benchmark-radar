import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  search: vi.fn(),
  parse: vi.fn(),
  verify: vi.fn(),
  firecrawlOptions: undefined as unknown,
  claudeOptions: undefined as unknown,
}));
vi.mock("@mendable/firecrawl-js", () => ({
  default: class {
    search = state.search;
    constructor(options: unknown) { state.firecrawlOptions = options; }
  },
}));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { parse: state.parse };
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
  brief, competitorType: "directo", language: "es" as const, interview: [],
  firecrawlKey: "test", anthropicKey: "test", model: "test",
};

beforeEach(() => {
  state.search.mockReset();
  state.parse.mockReset();
  state.verify.mockReset().mockResolvedValue(true);
});

describe("suggestion service", () => {
  it("uses only the search results, disables retries, and charges each started call", async () => {
    state.search.mockResolvedValue({
      web: [{ url: "https://acme.example/", title: "Acme", description: "B2B product" }],
    });
    state.parse.mockResolvedValue({ parsed_output: { candidates: [
      { resultId: "result_1", name: "Acme", reason: "B2B product", type: "directo" },
      { resultId: "result_2", name: "Invented", reason: "Other", type: "directo" },
    ] } });
    const beforeSearch = vi.fn();
    const beforeAi = vi.fn();
    const output = await suggestCompetitors({ ...options, beforeSearch, beforeAi });
    expect(state.search).toHaveBeenCalledWith(
      expect.stringContaining("Product B2B Colombia directo"), expect.objectContaining({ sources: ["web"] }),
    );
    expect(state.firecrawlOptions).toMatchObject({ maxRetries: 1 });
    expect(state.claudeOptions).toMatchObject({ maxRetries: 0 });
    expect(beforeSearch).toHaveBeenCalledTimes(1);
    expect(beforeAi).toHaveBeenCalledTimes(1);
    expect(output.suggestions).toEqual([expect.objectContaining({ name: "Acme", sourceUrl: "https://acme.example/" })]);
    expect(output.discarded).toBe(1);
  });

  it("does not start or charge an AI analysis if the search returns no results", async () => {
    state.search.mockResolvedValue({ web: [] });
    const beforeSearch = vi.fn();
    const beforeAi = vi.fn();
    expect(await suggestCompetitors({ ...options, beforeSearch, beforeAi })).toEqual({ suggestions: [], discarded: 0 });
    expect(beforeSearch).toHaveBeenCalledTimes(1);
    expect(beforeAi).not.toHaveBeenCalled();
    expect(state.parse).not.toHaveBeenCalled();
  });

  it("distinguishes AI, validation and website failures", async () => {
    state.search.mockResolvedValue({
      web: [{ url: "https://acme.example/", title: "Acme", description: "B2B product" }],
    });
    state.parse.mockRejectedValueOnce(new Error("model unavailable"));
    await expect(suggestCompetitors(options)).rejects.toMatchObject({
      stage: "ai", original: { message: "model unavailable" },
    });
    state.parse.mockResolvedValueOnce({ parsed_output: null });
    await expect(suggestCompetitors(options)).rejects.toMatchObject({ stage: "validation" });
    state.parse.mockResolvedValueOnce({ parsed_output: { candidates: [
      { resultId: "result_1", name: "Acme", reason: "B2B", type: "directo" },
    ] } });
    state.verify.mockRejectedValueOnce(new Error("verification failed"));
    await expect(suggestCompetitors(options)).rejects.toMatchObject({
      stage: "website", original: { message: "verification failed" },
    });
  });
});
