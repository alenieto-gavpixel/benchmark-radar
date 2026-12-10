import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  aiUsage: 0,
  dataset: null as unknown,
  saveInsights: vi.fn(),
  generateProjectInsights: vi.fn(
    async (input: { retry?: boolean; beforeCall?: () => void | Promise<void> }) => {
      await input.beforeCall?.();
      return {
        raw: {},
        stopReason: input.retry ? "end_turn" : "max_tokens",
        usage: {
          inputTokens: 1,
          outputTokens: 1,
          cacheCreationInputTokens: null,
          cacheReadInputTokens: null,
        },
        parseError: null,
      };
    },
  ),
}));

vi.mock("@/server/db", () => ({
  getGuestDailyUsage: vi.fn(() => ({ ai: state.aiUsage, pages: 0 })),
  getInsights: vi.fn(() => null),
  getProject: vi.fn(() => ({ id: "project" })),
  reserveGuestDailyUsage: vi.fn(
    (_day: string, _category: "ai" | "pages", amount: number, limit: number) => {
      if (state.aiUsage + amount > limit) {
        return false;
      }
      state.aiUsage += amount;
      return true;
    },
  ),
  saveInsights: state.saveInsights,
}));

vi.mock("@/server/research-dataset", () => ({
  buildResearchDataset: vi.fn(() => state.dataset),
  includesPartialEvidence: vi.fn(() => false),
}));

vi.mock("@/server/claude", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/claude")>();
  return {
    ...actual,
    generateProjectInsights: state.generateProjectInsights,
  };
});

import { createSessionToken } from "@/lib/auth";
import { POST } from "./route";

const secret = "5c1f5a2a3c4d5e6f7a8b9c0d1e2f3a4b";
const guestPassword = "guest-only-password";
const competitorIds = [
  "72a8ea34-3f53-4d60-9549-3d4aa4f1773c",
  "83b9fb45-4a64-4e71-a065-4e5bb5a2884d",
  "94c0ac56-5b75-4f82-b176-5f6cc6b3995e",
];
const dimensions = [
  "Propuesta de valor",
  "Segmento objetivo",
  "Funcionalidades clave",
  "Precios y planes",
];
const previousEnvironment = {
  app: process.env.APP_PASSWORD,
  guest: process.env.GUEST_PASSWORD,
  session: process.env.SESSION_SECRET,
  aiLimit: process.env.GUEST_DAILY_AI_LIMIT,
};

function createDataset() {
  const competitors = competitorIds.map((id, index) => ({
    id,
    name: `Competidor ${index + 1}`,
  }));
  const researchCells = competitors.flatMap((competitor) =>
    dimensions.map((dimension) => ({
      competitorId: competitor.id,
      dimension,
      value: "No encontrado",
      evidence: null,
      status: "no_encontrado",
      sourceUrl: null,
    })),
  );
  return {
    brief: {
      product: "Producto",
      problem: "Problema",
      segment: "Segmento",
      market: "Colombia",
      researchQuestion: "Pregunta",
      ownValueProp: "",
      ownPricing: "",
      dimensions,
      qa: [],
    },
    language: "español",
    competitors,
    researchCells,
    matrixCells: [],
    inputHash: "dataset-hash",
  };
}

beforeEach(() => {
  state.aiUsage = 0;
  state.dataset = createDataset();
  state.saveInsights.mockClear();
  state.generateProjectInsights.mockClear();
  process.env.APP_PASSWORD = "owner-only-password";
  process.env.GUEST_PASSWORD = guestPassword;
  process.env.SESSION_SECRET = secret;
  process.env.GUEST_DAILY_AI_LIMIT = "1";
});

afterEach(() => {
  for (const [name, value] of [
    ["APP_PASSWORD", previousEnvironment.app],
    ["GUEST_PASSWORD", previousEnvironment.guest],
    ["SESSION_SECRET", previousEnvironment.session],
    ["GUEST_DAILY_AI_LIMIT", previousEnvironment.aiLimit],
  ] as const) {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }
});

describe("POST /api/projects/[projectId]/research/insights guest limit", () => {
  it("counts retries and blocks when the daily allowance runs out between calls", async () => {
    const token = createSessionToken(
      secret,
      Date.now(),
      "invitado",
      guestPassword,
    );
    const request = new Request("http://localhost/api/projects/project/research/insights", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `wat-session=${token}`,
      },
      body: JSON.stringify({ confirmed: true, expectedCalls: 2 }),
    });

    const response = await POST(request, {
      params: Promise.resolve({ projectId: "project" }),
    });

    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({
      error: expect.stringContaining("límite diario"),
    });
    expect(state.generateProjectInsights).toHaveBeenCalledTimes(2);
    expect(state.aiUsage).toBe(1);
    expect(state.saveInsights).not.toHaveBeenCalled();
  });
});
