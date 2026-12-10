import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  pages: 0,
  ai: 0,
  interview: "",
  status: "approved",
  role: "invitado",
  callAi: true,
  suggest: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getRequestRole: () => state.role }));
vi.mock("@/server/db", () => ({
  getProject: () => ({ id: "project" }),
  getBrief: () => ({
    product: "Product", segment: "B2B", market: "CO",
    qa: [{ question: "Tipo de competidor", answer: "directo" }],
  }),
  getIntakeSession: () => ({
    status: state.status,
    answers: { knownCompetitors: state.interview, competitorType: "directo", language: "es" },
  }),
  getGuestDailyUsage: () => ({ pages: state.pages, ai: state.ai }),
  reserveGuestDailyUsage: (_day: string, category: "pages" | "ai", amount: number, limit: number) => {
    if (state[category] + amount > limit) return false;
    state[category] += amount;
    return true;
  },
}));
vi.mock("@/server/competitor-suggestions", () => ({ suggestCompetitors: state.suggest }));

import { POST } from "./route";
import { CompetitorSuggestionError, type SuggestionStage } from "@/server/competitor-suggestion-errors";

const context = { params: Promise.resolve({ projectId: "project" }) };
function request(body: unknown = { confirmed: true, expectedMaxSearches: 5, expectedAiCalls: 1 }) {
  return new Request("http://localhost", { method: "POST", body: JSON.stringify(body) });
}

beforeEach(() => {
  state.pages = 0;
  state.ai = 0;
  state.interview = "";
  state.status = "approved";
  state.role = "invitado";
  state.callAi = true;
  vi.stubEnv("FIRECRAWL_API_KEY", "");
  vi.stubEnv("ANTHROPIC_API_KEY", "test");
  vi.stubEnv("ANTHROPIC_MODEL", "test");
  vi.stubEnv("GUEST_DAILY_PAGE_LIMIT", "1");
  vi.stubEnv("GUEST_DAILY_AI_LIMIT", "1");
  state.suggest.mockReset().mockImplementation(async (options) => {
    if (state.callAi) options.beforeAi?.();
    return { suggestions: [], discarded: 0, discardedDetails: [] };
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("competitor suggestion route", () => {
  it("charges one AI call and no pages, even if the page allowance is exhausted", async () => {
    state.pages = 1;
    expect((await POST(request(), context)).status).toBe(200);
    expect(state.pages).toBe(1);
    expect(state.ai).toBe(1);
    expect((await POST(request(), context)).status).toBe(429);
    expect(state.suggest).toHaveBeenCalledTimes(1);
  });

  it("does not charge AI or pages when no AI call is started", async () => {
    state.callAi = false;
    expect((await POST(request(), context)).status).toBe(200);
    expect(state.pages).toBe(0);
    expect(state.ai).toBe(0);
  });

  it("passes interview competitors through and accepts an empty interview", async () => {
    state.role = "dueña";
    state.interview = "Own — https://own.example";
    await POST(request(), context);
    expect(state.suggest.mock.calls[0][0].interview).toEqual([{ name: "Own", website: "https://own.example/" }]);
    state.interview = "";
    await POST(request(), context);
    expect(state.suggest.mock.calls[1][0].interview).toEqual([]);
    expect(state.pages).toBe(0);
    expect(state.ai).toBe(0);
  });

  it("requires explicit cost confirmation and an approved plan", async () => {
    expect((await POST(request({ confirmed: false }), context)).status).toBe(400);
    expect((await POST(request({ confirmed: true, expectedSearches: 1, expectedAiCalls: 1 }), context)).status).toBe(400);
    state.status = "review";
    expect((await POST(request(), context)).status).toBe(409);
    expect(state.suggest).not.toHaveBeenCalled();
  });

  it.each([
    ["search", "No se pudo completar la búsqueda web de competidores."],
    ["ai", "No se pudo completar el análisis de competidores con IA."],
    ["validation", "No se pudieron validar los resultados de competidores."],
    ["website", "No se pudo verificar el sitio de un competidor."],
  ] as Array<[SuggestionStage, string]>)("reports a clear error for the %s stage", async (stage, message) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    state.suggest.mockRejectedValue(new CompetitorSuggestionError(
      stage, Object.assign(new Error("failure"), { status: 503, details: { error: "service unavailable" } }),
    ));
    const response = await POST(request(), context);
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: message });
    expect(log).toHaveBeenCalledWith("[competitor-suggestions] request failed", {
      stage, message: "failure", status: 503, body: { error: "service unavailable" },
    });
  });
});
