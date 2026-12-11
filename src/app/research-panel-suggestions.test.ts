// @vitest-environment jsdom
import { act, createElement } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n/provider", () => ({
  useI18n: () => ({ locale: "es", t: (key: string) => key }),
}));

import ResearchPanel from "./research-panel";

const brief = {
  product: "Product", problem: "Problem", segment: "B2B", market: "CO",
  researchQuestion: "Question", ownValueProp: "", ownPricing: "",
  dimensions: ["Propuesta de valor", "Segmento objetivo", "Funcionalidades clave", "Precios y planes"],
  qa: [],
};
const suggestions = [1, 2, 3].map((number) => ({
  name: `Company ${number}`, website: `https://company${number}.example/`,
  sourceUrl: `https://company${number}.example/`, reason: "Competitor", type: "directo",
}));
let container: HTMLDivElement;
let root: Root | undefined;
let interview: Array<{ name: string; website: string }>;
let fetchMock: ReturnType<typeof vi.fn>;
let returnedSuggestions: typeof suggestions;

function button(text: string): HTMLButtonElement {
  const found = Array.from(container.querySelectorAll("button")).find((item) => item.textContent === text);
  if (!found) throw new Error(`Button not found: ${text}`);
  return found;
}

async function start() {
  const component = createElement(ResearchPanel, {
    projectId: "project", projectName: "Project", brief, authUsage: { role: "dueña", usage: null },
  });
  container.innerHTML = renderToString(component);
  await act(async () => { root = hydrateRoot(container, component); });
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  interview = [];
  returnedSuggestions = suggestions;
  container = document.createElement("div");
  document.body.append(container);
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/competitors/suggest")) return Response.json({
      suggestions: returnedSuggestions, discarded: 2, discardedDetails: [
        { name: "Rejected one", reason: "source_not_found" },
        { name: "Rejected two", reason: "website_timeout" },
      ],
    });
    if (url.endsWith("/competitors") && init?.method === "PUT") {
      const body = JSON.parse(String(init.body)) as { competitors: Array<{ name: string; website: string }> };
      return Response.json({
        competitors: body.competitors.map((item, index) => ({
          ...item, id: `00000000-0000-4000-8000-00000000000${index}`, canonicalWebsite: null,
        })),
        cachedPages: [],
      });
    }
    if (url.endsWith("/competitors")) return Response.json({
      competitors: [], cachedPages: [], interviewCompetitors: interview,
      interviewCompetitorCount: interview.length,
      interviewSuggestions: { competitors: interview, truncated: false },
    });
    if (url.endsWith("/research/extract")) return Response.json({ cells: [] });
    if (url.endsWith("/research/insights")) return Response.json({ insights: null, validation: null, manualReview: [], stale: false });
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = undefined;
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("renders eight candidates sharing a source and allows choosing up to four including interview competitors", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  interview = [{ name: "Own", website: "https://own.example/" }];
  returnedSuggestions = Array.from({ length: 8 }, (_, index) => ({
    name: `Company ${index + 1}`, website: `https://company${index + 1}.example/`,
    sourceUrl: "https://review.example/comparison", reason: "Competitor", type: "directo",
  }));
  await start();
  await act(async () => { button("suggestCompetitors").click(); });
  await act(async () => { button("confirmSuggestCompetitors").click(); });
  const checkboxes = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
  expect(checkboxes).toHaveLength(8);
  expect(container.textContent).toContain("Company 8");
  for (const checkbox of checkboxes.slice(0, 3)) {
    await act(async () => { checkbox.click(); });
  }
  expect(checkboxes[0].checked).toBe(true);
  expect(checkboxes[1].checked).toBe(true);
  expect(checkboxes[7].disabled).toBe(true);
  await act(async () => { checkboxes[0].click(); });
  expect(checkboxes[7].disabled).toBe(false);
  await act(async () => { checkboxes[7].click(); });
  expect(checkboxes[1].checked).toBe(true);
  expect(checkboxes[7].checked).toBe(true);
  expect(errors.mock.calls.flat().join(" ")).not.toContain("same key");
  expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
  await act(async () => { button("confirmCompetitors").click(); });
  const call = fetchMock.mock.calls.find(([, init]) => init?.method === "PUT");
  const saved = JSON.parse(String(call?.[1]?.body)) as { competitors: Array<{ name: string }> };
  expect(saved.competitors.map((item) => item.name)).toEqual(["Own", "Company 2", "Company 3", "Company 8"]);
});

describe("competitor suggestions UI", () => {
  it.each([false, true])("requires cost and selection confirmation with interview=%s", async (hasInterview) => {
    if (hasInterview) interview = [{ name: "Own", website: "https://own.example/" }];
    await start();
    expect(container.textContent).toContain(hasInterview ? "yourCompetitor" : "noInterviewCompetitors");
    await act(async () => { button("suggestCompetitors").click(); });
    expect(container.textContent).toContain("ownerSuggestCost");
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith("/competitors/suggest"))).toBe(false);
    await act(async () => { button("confirmSuggestCompetitors").click(); });
    expect(container.textContent).toContain("Rejected one: discardSourceNotFound");
    expect(container.textContent).toContain("Rejected two: discardWebsiteTimeout");
    const searchCall = fetchMock.mock.calls.find(([url]) => url.endsWith("/competitors/suggest"));
    expect(JSON.parse(String(searchCall?.[1]?.body))).toEqual({
      confirmed: true, expectedMaxSearches: 5, expectedAiCalls: 1,
    });
    const checkboxes = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
    expect(checkboxes).toHaveLength(3);
    expect(button("confirmCompetitors").disabled).toBe(true);
    const needed = hasInterview ? 2 : 3;
    for (const checkbox of checkboxes.slice(0, needed)) {
      await act(async () => { checkbox.click(); });
    }
    expect(button("confirmCompetitors").disabled).toBe(false);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
    await act(async () => { button("confirmCompetitors").click(); });
    const call = fetchMock.mock.calls.find(([, init]) => init?.method === "PUT");
    expect(call).toBeDefined();
    const saved = JSON.parse(String(call?.[1]?.body)) as { competitors: Array<{ name: string }>; confirmedSuggestions: boolean };
    expect(saved.confirmedSuggestions).toBe(true);
    expect(saved.competitors).toHaveLength(3);
    if (hasInterview) expect(saved.competitors[0].name).toBe("Own");
  });

  it("allows choosing an interview competitor beyond the first four", async () => {
    interview = [1, 2, 3, 4, 5].map((number) => ({
      name: `Own ${number}`, website: `https://own${number}.example/`,
    }));
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/competitors") && !init?.method) return Response.json({
        competitors: [], cachedPages: [], interviewCompetitors: interview,
        interviewCompetitorCount: interview.length,
        interviewSuggestions: { competitors: interview.slice(0, 4), truncated: true },
      });
      if (url.endsWith("/research/extract")) return Response.json({ cells: [] });
      if (url.endsWith("/research/insights")) return Response.json({ insights: null, validation: null, manualReview: [], stale: false });
      throw new Error(`Unexpected request: ${url}`);
    });
    await start();
    expect(container.textContent).toContain("Own 5");
    const fifth = container.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(fifth?.disabled).toBe(true);
    await act(async () => { button("delete").click(); });
    const choices = Array.from(container.querySelectorAll("label"));
    const fifthLabel = choices.find((label) => label.textContent?.includes("Own 5"));
    const fifthCheckbox = fifthLabel?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(fifthCheckbox?.disabled).toBe(false);
    await act(async () => { fifthCheckbox?.click(); });
    expect(container.querySelectorAll('input[value="Own 5"]')).toHaveLength(1);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
  });
});
