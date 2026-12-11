import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  competitors: [] as Array<{ id: string; name: string; website: string; canonicalWebsite: string | null }>,
  saved: false,
  status: "approved",
  interview: "Entrevista — https://entrevista.example",
  saveCompetitors: vi.fn(),
}));

vi.mock("@/server/db", () => ({
  getProject: vi.fn(() => ({ id: "project" })),
  getCompetitors: vi.fn(() => state.competitors),
  getCachedPages: vi.fn(() => []),
  getPageReviews: vi.fn(() => []),
  getBrief: vi.fn(() => ({})),
  getIntakeSession: vi.fn(() => ({
    status: state.status,
    answers: { knownCompetitors: state.interview },
  })),
  hasSavedCompetitorList: vi.fn(() => state.saved),
  saveCompetitors: state.saveCompetitors,
}));

import { GET, PUT } from "./route";

beforeEach(() => {
  state.competitors = [];
  state.saved = false;
  state.status = "approved";
  state.interview = "Entrevista — https://entrevista.example";
  state.saveCompetitors.mockClear();
});

describe("PUT competitor suggestions", () => {
  it("requires at least three competitors when confirming suggestions", async () => {
    const response = await PUT(new Request("http://localhost", {
      method: "PUT",
      body: JSON.stringify({
        competitors: [{ name: "Uno", website: "https://uno.example" }],
        confirmedSuggestions: true,
      }),
    }), { params: Promise.resolve({ projectId: "project" }) });
    expect(response.status).toBe(400);
    expect(state.saveCompetitors).not.toHaveBeenCalled();
  });

  it("reports a conflict if another session already saved the list", async () => {
    state.saveCompetitors.mockImplementationOnce(() => {
      throw new Error("La lista de competidores ya fue guardada. Recarga el proyecto para revisarla.");
    });
    const response = await PUT(new Request("http://localhost", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        competitors: [{ name: "Entrevista", website: "https://entrevista.example" }],
        onlyIfUninitialized: true,
      }),
    }), { params: Promise.resolve({ projectId: "project" }) });
    expect(response.status).toBe(409);
    expect(state.saveCompetitors).toHaveBeenCalledWith(
      "project", expect.any(Array), true,
    );
  });
});

describe("GET competitor suggestions", () => {
  const context = { params: Promise.resolve({ projectId: "project" }) };

  it("returns unsaved suggestions without persisting them", async () => {
    const response = await GET(new Request("http://localhost"), context);
    expect(await response.json()).toMatchObject({
      competitors: [],
      interviewSuggestions: {
        competitors: [{ name: "Entrevista", website: "https://entrevista.example/" }],
        truncated: false,
      },
    });
    expect(state.saveCompetitors).not.toHaveBeenCalled();
  });

  it("makes interview entries beyond the first four available for selection", async () => {
    state.interview = "Uno\nDos\nTres\nCuatro\nCinco";
    const response = await GET(new Request("http://localhost"), context);
    const payload = await response.json();
    expect(payload.interviewSuggestions.competitors).toHaveLength(4);
    expect(payload.interviewCompetitors.map((item: { name: string }) => item.name))
      .toEqual(["Uno", "Dos", "Tres", "Cuatro", "Cinco"]);
    expect(state.saveCompetitors).not.toHaveBeenCalled();
  });

  it("preserves competitors already saved instead of returning interview suggestions", async () => {
    state.competitors = [{
      id: "72a8ea34-3f53-4d60-9549-3d4aa4f1773c",
      name: "Guardado",
      website: "https://guardado.example/",
      canonicalWebsite: null,
    }];
    const response = await GET(new Request("http://localhost"), context);
    expect(await response.json()).toMatchObject({
      competitors: state.competitors,
      interviewSuggestions: null,
    });
    expect(state.saveCompetitors).not.toHaveBeenCalled();
  });

  it("does not restore suggestions after a saved list is emptied", async () => {
    state.saved = true;
    const response = await GET(new Request("http://localhost"), context);
    expect(await response.json()).toMatchObject({
      competitors: [],
      interviewSuggestions: null,
    });
  });

  it("does not suggest competitors before plan approval", async () => {
    state.status = "review";
    const response = await GET(new Request("http://localhost"), context);
    expect(await response.json()).toMatchObject({ interviewSuggestions: null });
  });
});
