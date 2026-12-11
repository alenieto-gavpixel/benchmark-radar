import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  map: vi.fn(),
  propose: vi.fn(),
  save: vi.fn(),
  cached: [] as Array<{ competitorId: string; url: string; dimensions: string[] }>,
  reviews: [] as Array<{
    competitorId: string; mapUrlCount: number; acceptedUrlCount: number; error: null;
    pages: Array<{ url: string; dimensions: string[]; selected: boolean; source: "Claude" | "Manual" }>;
  }>,
}));
vi.mock("@mendable/firecrawl-js", () => ({
  default: function () { return { map: state.map }; },
}));
vi.mock("@/lib/auth", () => ({ getRequestRole: () => "dueña" }));
vi.mock("@/server/db", () => ({
  getProject: () => ({ id: "project" }),
  getBrief: () => ({ dimensions: ["Precio"] }),
  getIntakeSession: () => ({ status: "approved" }),
  getCompetitors: () => [1, 2, 3].map((n) => ({
    id: `72a8ea34-3f53-4d60-9549-3d4aa4f1773${n}`,
    name: `Site ${n}`, website: `https://site${n}.example/`, canonicalWebsite: null,
  })),
  getCachedPages: () => state.cached,
  getPageReviews: () => state.reviews,
  setCompetitorCanonicalWebsite: vi.fn(),
  savePageReviews: state.save,
}));
vi.mock("@/server/claude", () => ({
  ClaudeConfigurationError: class extends Error {},
  proposeResearchPages: state.propose,
}));
vi.mock("@/server/urls", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/server/urls")>(),
  resolvePublicWebsite: async (url: string) => new URL(url),
}));

import { POST } from "./route";

beforeEach(() => {
  vi.stubEnv("FIRECRAWL_API_KEY", "fake");
  vi.stubEnv("ANTHROPIC_API_KEY", "fake");
  vi.stubEnv("ANTHROPIC_MODEL", "fake");
  state.save.mockReset();
  state.map.mockReset();
  state.propose.mockReset();
  state.reviews = [];
  state.cached = [];
});

it("keeps the previous draft when a new map has no usable pages", async () => {
  state.reviews = [{
    competitorId: "72a8ea34-3f53-4d60-9549-3d4aa4f17731", mapUrlCount: 2, acceptedUrlCount: 1, error: null,
    pages: [
      { url: "https://site1.example/pricing", dimensions: ["Precio"], selected: false, source: "Claude" },
      { url: "https://site1.example/help", dimensions: ["Precio"], selected: true, source: "Manual" },
    ],
  }];
  state.map.mockResolvedValue({ links: [] });
  const response = await POST(new Request("http://localhost", { method: "POST" }), {
    params: Promise.resolve({ projectId: "project" }),
  });
  expect(response.status).toBe(200);
  const payload = await response.json();
  expect(payload.pageReviews[0].pages).toEqual(state.reviews[0].pages);
  expect(state.propose).not.toHaveBeenCalled();
});

it("keeps earlier proposals and selections when AI returns no valid pages", async () => {
  state.reviews = [{
    competitorId: "72a8ea34-3f53-4d60-9549-3d4aa4f17731", mapUrlCount: 2, acceptedUrlCount: 1, error: null,
    pages: [{ url: "https://site1.example/pricing", dimensions: ["Precio"], selected: false, source: "Claude" }],
  }];
  state.map.mockResolvedValue({ links: [{ url: "https://site1.example/pricing" }] });
  state.propose.mockResolvedValue([{
    competitorId: state.reviews[0].competitorId, pages: [], issues: ["Propuesta inválida."], receivedCount: 1,
  }]);
  const response = await POST(new Request("http://localhost", { method: "POST" }), {
    params: Promise.resolve({ projectId: "project" }),
  });
  expect(response.status).toBe(200);
  const payload = await response.json();
  expect(payload.pageReviews[0].pages).toEqual(state.reviews[0].pages);
  expect(payload.pageReviews[0].error).toBe("Propuesta inválida.");
});

it("selects and labels a newly proposed page even if it is already cached", async () => {
  state.cached = [{
    competitorId: "72a8ea34-3f53-4d60-9549-3d4aa4f17731",
    url: "https://site1.example/pricing", dimensions: ["Precio"],
  }];
  state.map.mockResolvedValue({ links: [{ url: state.cached[0].url }] });
  state.propose.mockResolvedValue([{
    competitorId: state.cached[0].competitorId, pages: [{ url: state.cached[0].url, dimensions: ["Precio"] }],
    issues: [], receivedCount: 1,
  }]);
  const response = await POST(new Request("http://localhost", { method: "POST" }), {
    params: Promise.resolve({ projectId: "project" }),
  });
  expect(response.status).toBe(200);
  const payload = await response.json();
  expect(payload.pageReviews[0].pages).toEqual([{
    url: state.cached[0].url, dimensions: ["Precio"], selected: true, source: "Claude",
  }]);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it("persists proposals and logs map, quality and AI counts separately", async () => {
  state.map.mockImplementation(async (url: string) => ({
    links: url.includes("site1") ? [
      { url: "https://site1.example/" },
      { url: "https://site1.example/pricing" },
      { url: "https://site1.example/login" },
      { url: "https://other.example/" },
    ] : [],
  }));
  state.propose.mockResolvedValue([{
    competitorId: "72a8ea34-3f53-4d60-9549-3d4aa4f17731",
    pages: [{ url: "https://site1.example/pricing", dimensions: ["Precio"] }],
    issues: [], receivedCount: 2,
  }]);
  const log = vi.spyOn(console, "info").mockImplementation(() => undefined);
  const response = await POST(new Request("http://localhost", { method: "POST" }), {
    params: Promise.resolve({ projectId: "project" }),
  });
  expect(response.status).toBe(200);
  const payload = await response.json();
  expect(payload.pageReviews[0].pages).toEqual([{
    url: "https://site1.example/pricing", dimensions: ["Precio"], selected: true, source: "Claude",
  }]);
  expect(state.save).toHaveBeenCalledOnce();
  expect(log).toHaveBeenCalledWith("[research:page-diagnostics]", {
    competitors: expect.arrayContaining([expect.objectContaining({
      competitorId: "72a8ea34-3f53-4d60-9549-3d4aa4f17731",
      map_received: 4, rejected_domain: 1, rejected_invalid: 0,
      rejected_quality: 1, ai_received: 2, ai_valid: 1,
    })]),
  });
});
