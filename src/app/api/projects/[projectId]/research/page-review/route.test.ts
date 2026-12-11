import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  role: "dueña" as string | null,
  save: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getRequestRole: () => state.role }));
vi.mock("@/server/db", () => ({
  getProject: () => ({ id: "project" }),
  getBrief: () => ({ dimensions: ["Precio"] }),
  getIntakeSession: () => ({ status: "approved" }),
  getCompetitors: () => [{
    id: "72a8ea34-3f53-4d60-9549-3d4aa4f1773c",
    website: "https://example.com/", canonicalWebsite: null,
  }],
  getPageReviews: () => [{
    competitorId: "72a8ea34-3f53-4d60-9549-3d4aa4f1773c",
    pages: [], mapUrlCount: 8, acceptedUrlCount: 3, error: null,
  }],
  savePageReviews: state.save,
}));

import { PUT } from "./route";

const context = { params: Promise.resolve({ projectId: "project" }) };
const competitorId = "72a8ea34-3f53-4d60-9549-3d4aa4f1773c";
const page = { url: "https://example.com/pricing", dimensions: ["Precio"], selected: true, source: "Manual" };
function request(body: unknown) {
  return new Request("http://localhost", { method: "PUT", body: JSON.stringify(body) });
}

beforeEach(() => {
  state.role = "dueña";
  state.save.mockReset();
});

describe("page review persistence", () => {
  it("saves the draft and keeps the existing map diagnostics", async () => {
    const response = await PUT(request({ competitorId, pages: [page] }), context);
    expect(response.status).toBe(200);
    expect(state.save).toHaveBeenCalledWith([{
      competitorId, pages: [page], mapUrlCount: 8, acceptedUrlCount: 3, error: null,
    }]);
  });

  it("rejects unauthenticated, foreign and invalid drafts", async () => {
    state.role = null;
    expect((await PUT(request({ competitorId, pages: [page] }), context)).status).toBe(401);
    state.role = "dueña";
    expect((await PUT(request({ competitorId, pages: [{ ...page, url: "https://other.example/" }] }), context)).status).toBe(400);
    expect((await PUT(request({ competitorId, pages: [{ ...page, dimensions: ["Otro"] }] }), context)).status).toBe(400);
    expect(state.save).not.toHaveBeenCalled();
  });
});
