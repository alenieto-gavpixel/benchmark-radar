import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  cachedPage: null as null | {
    competitorId: string;
    url: string;
    markdown: string;
    fetchedAt: string;
    dimensions: string[];
  },
  pageUsage: 0,
  scrape: vi.fn(async () => ({ markdown: "Public page content ".repeat(80) })),
  reserveGuestDailyUsage: vi.fn(
    (_day: string, _category: "ai" | "pages", amount: number, limit: number) => {
      if (state.pageUsage + amount > limit) {
        return false;
      }
      state.pageUsage += amount;
      return true;
    },
  ),
}));

const competitorIds = [
  "72a8ea34-3f53-4d60-9549-3d4aa4f1773c",
  "83b9fb45-4a64-4e71-a065-4e5bb5a2884d",
  "94c0ac56-5b75-4f82-b176-5f6cc6b3995e",
];
const selectedUrl = "https://competitor-1.example/pricing";

vi.mock("@mendable/firecrawl-js", () => ({
  default: class {
    scrape = state.scrape;
  },
}));

vi.mock("@/server/db", () => ({
  getBrief: vi.fn(() => ({
    product: "Producto",
    problem: "Problema",
    segment: "Segmento",
    market: "Colombia",
    researchQuestion: "Pregunta",
    ownValueProp: "",
    ownPricing: "",
    dimensions: [
      "Propuesta de valor",
      "Segmento objetivo",
      "Funcionalidades clave",
      "Precios y planes",
    ],
    qa: [],
  })),
  getCachedPage: vi.fn(() => state.cachedPage),
  getCompetitors: vi.fn(() =>
    competitorIds.map((id, index) => ({
      id,
      name: `Competidor ${index + 1}`,
      website: `https://competitor-${index + 1}.example`,
      canonicalWebsite: null,
    })),
  ),
  getGuestDailyUsage: vi.fn(() => ({ ai: 0, pages: state.pageUsage })),
  getIntakeSession: vi.fn(() => ({ status: "approved" })),
  getProject: vi.fn(() => ({ id: "project" })),
  reserveGuestDailyUsage: state.reserveGuestDailyUsage,
  saveCachedPage: vi.fn(),
}));

import { createSessionToken } from "@/lib/auth";
import { POST } from "./route";

const secret = "5c1f5a2a3c4d5e6f7a8b9c0d1e2f3a4b";
const guestPassword = "guest-only-password";
const previousEnvironment = {
  app: process.env.APP_PASSWORD,
  guest: process.env.GUEST_PASSWORD,
  session: process.env.SESSION_SECRET,
  pageLimit: process.env.GUEST_DAILY_PAGE_LIMIT,
  firecrawl: process.env.FIRECRAWL_API_KEY,
};

function scrapeRequest(): Request {
  const token = createSessionToken(secret, Date.now(), "invitado", guestPassword);
  return new Request("http://localhost/api/projects/project/research/scrape", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: `wat-session=${token}`,
    },
    body: JSON.stringify({
      pages: [
        {
          competitorId: competitorIds[0],
          url: selectedUrl,
          dimensions: ["Precios y planes"],
        },
      ],
    }),
  });
}

beforeEach(() => {
  state.cachedPage = null;
  state.pageUsage = 0;
  state.scrape.mockClear();
  state.reserveGuestDailyUsage.mockClear();
  process.env.APP_PASSWORD = "owner-only-password";
  process.env.GUEST_PASSWORD = guestPassword;
  process.env.SESSION_SECRET = secret;
  process.env.GUEST_DAILY_PAGE_LIMIT = "0";
  process.env.FIRECRAWL_API_KEY = "test-firecrawl-key";
});

afterEach(() => {
  for (const [name, value] of [
    ["APP_PASSWORD", previousEnvironment.app],
    ["GUEST_PASSWORD", previousEnvironment.guest],
    ["SESSION_SECRET", previousEnvironment.session],
    ["GUEST_DAILY_PAGE_LIMIT", previousEnvironment.pageLimit],
    ["FIRECRAWL_API_KEY", previousEnvironment.firecrawl],
  ] as const) {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }
});

describe("POST /api/projects/[projectId]/research/scrape guest page limit", () => {
  it("does not charge a page served from the cache", async () => {
    state.cachedPage = {
      competitorId: competitorIds[0],
      url: selectedUrl,
      markdown: "Previously saved public page content ".repeat(50),
      fetchedAt: "2026-12-09T12:00:00.000Z",
      dimensions: ["Precios y planes"],
    };

    const response = await POST(scrapeRequest(), {
      params: Promise.resolve({ projectId: "project" }),
    });

    const payload = await response.json();
    expect(response.status, JSON.stringify(payload)).toBe(200);
    expect(payload.results[0].cached).toBe(true);
    expect(state.reserveGuestDailyUsage).not.toHaveBeenCalled();
    expect(state.scrape).not.toHaveBeenCalled();
  });

  it("blocks a fresh Firecrawl read when the guest page allowance is exhausted", async () => {
    const response = await POST(scrapeRequest(), {
      params: Promise.resolve({ projectId: "project" }),
    });

    const payload = await response.json();
    expect(response.status, JSON.stringify(payload)).toBe(429);
    expect(payload).toMatchObject({
      error: expect.stringContaining("límite diario de páginas"),
    });
    expect(state.reserveGuestDailyUsage).toHaveBeenCalledOnce();
    expect(state.scrape).not.toHaveBeenCalled();
  });
});
