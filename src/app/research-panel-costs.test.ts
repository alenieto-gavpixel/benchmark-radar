// @vitest-environment jsdom
import { act, createElement } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate, type MessageKey } from "@/i18n/messages";
import type { z } from "zod";
import type { AuthUsageResponseSchema } from "@/lib/schemas";

const state = vi.hoisted(() => ({ locale: "es" as "es" | "en" }));
vi.mock("@/i18n/provider", () => ({
  useI18n: () => ({
    locale: state.locale,
    t: (key: MessageKey, values?: Record<string, string | number>) => translate(state.locale, key, values),
  }),
}));

import ResearchPanel from "./research-panel";

type AuthUsage = z.infer<typeof AuthUsageResponseSchema> | null;
const brief = {
  product: "Product", problem: "Problem", segment: "B2B", market: "CO",
  researchQuestion: "Question", ownValueProp: "", ownPricing: "",
  dimensions: ["Propuesta de valor", "Segmento objetivo", "Funcionalidades clave", "Precios y planes"],
  qa: [],
};
const competitors = [1, 2, 3].map((n) => ({
  id: `72a8ea34-3f53-4d60-9549-3d4aa4f1773${n}`,
  name: `Site ${n}`, website: `https://site${n}.example/`, canonicalWebsite: null,
}));
const guest = (aiRemaining: number): AuthUsage => ({
  role: "invitado",
  usage: { aiUsed: 7 - aiRemaining, aiLimit: 7, aiRemaining, pagesUsed: 5, pagesLimit: 12, pagesRemaining: 7 },
});
let container: HTMLDivElement;
let root: Root | undefined;
let fetchMock: ReturnType<typeof vi.fn>;

function panel(authUsage: AuthUsage) {
  return createElement(ResearchPanel, { projectId: "project", projectName: "Project", brief, authUsage });
}
async function mount(authUsage: AuthUsage) {
  container.innerHTML = renderToString(panel(authUsage));
  await act(async () => { root = hydrateRoot(container, panel(authUsage)); });
}
async function update(authUsage: AuthUsage) {
  await act(async () => { root?.render(panel(authUsage)); });
}
function button(label: string) {
  const found = Array.from(container.querySelectorAll("button")).find((item) => item.textContent === label);
  if (!found) throw new Error(`Missing button: ${label}`);
  return found;
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  state.locale = "es";
  container = document.createElement("div");
  document.body.append(container);
  fetchMock = vi.fn(async (url: string) => {
    if (url.endsWith("/competitors")) return Response.json({
      competitors,
      cachedPages: [{
        competitorId: competitors[0].id, url: "https://site1.example/",
        dimensions: [brief.dimensions[0]], fetchedAt: "2026-01-01T00:00:00.000Z", characterCount: 100,
      }],
      pageReviews: [{
        competitorId: competitors[0].id, mapUrlCount: 2, acceptedUrlCount: 2, error: null,
        pages: [
          { url: "https://site1.example/", dimensions: [brief.dimensions[0]], selected: true, source: "Guardada" },
          { url: "https://site1.example/pricing", dimensions: [brief.dimensions[3]], selected: true, source: "Claude" },
        ],
      }],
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
});

describe.each(["es", "en"] as const)("cost notices in %s", (locale) => {
  it("explains service costs to the owner without guest allowances", async () => {
    state.locale = locale;
    await mount({ role: "dueña", usage: null });
    await act(async () => { button(translate(locale, "suggestCompetitors")).click(); });
    expect(container.textContent).toContain(translate(locale, "ownerSuggestCost"));
    expect(container.textContent).toContain(translate(locale, "ownerMapCost"));
    expect(container.textContent).toContain(translate(locale, "ownerReadCost"));
    expect(container.textContent).toContain(translate(locale, "ownerExtractionCost"));
    expect(container.textContent).toContain(translate(locale, "ownerInsightsCost"));
    expect(container.textContent).not.toContain(translate(locale, "guestSuggestCost", { remaining: 5 }));
  });

  it("shows actual guest balances and counts only uncached pages", async () => {
    state.locale = locale;
    await mount(guest(5));
    await act(async () => { button(translate(locale, "suggestCompetitors")).click(); });
    expect(container.textContent).toContain(translate(locale, "guestSuggestCost", { remaining: 5 }));
    expect(container.textContent).toContain(translate(locale, "guestMapCost", { remaining: 5 }));
    expect(container.textContent).toContain(translate(locale, "guestReadCost", { count: 1, remaining: 7 }));
    expect(container.textContent).toContain(translate(locale, "guestRefreshCost", { count: 2 }));
    expect(container.textContent).toContain(translate(locale, "guestExtractionCost", { count: 3, remaining: 5 }));
    expect(container.textContent).toContain(translate(locale, "guestInsightsCost", { remaining: 5 }));
    expect(container.textContent).not.toContain(translate(locale, "ownerSuggestCost"));
  });
});

it("disables suggestions when balance is unavailable or exhausted, including after an update", async () => {
  await mount(null);
  const suggestion = button(translate("es", "suggestCompetitors"));
  expect(suggestion.disabled).toBe(true);
  expect(container.textContent).toContain(translate("es", "usageUnavailable"));
  await update(guest(1));
  expect(suggestion.disabled).toBe(false);
  await act(async () => { suggestion.click(); });
  expect(container.textContent).toContain(translate("es", "guestSuggestCost", { remaining: 1 }));
  await update(guest(0));
  expect(suggestion.disabled).toBe(true);
  expect(button(translate("es", "confirmSuggestCompetitors")).disabled).toBe(true);
  expect(container.textContent).toContain(translate("es", "guestAiRenewsTomorrow"));
  expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining("/competitors/suggest"), expect.anything());
});

it("requests a balance refresh even when the suggestion request fails", async () => {
  await mount(guest(1));
  const listener = vi.fn();
  window.addEventListener("guest-usage-changed", listener);
  try {
    fetchMock.mockRejectedValueOnce(new Error("Connection failed"));
    await act(async () => { button(translate("es", "suggestCompetitors")).click(); });
    await act(async () => { button(translate("es", "confirmSuggestCompetitors")).click(); });
    expect(listener).toHaveBeenCalledOnce();
    expect(container.textContent).toContain("Connection failed");
  } finally {
    window.removeEventListener("guest-usage-changed", listener);
  }
});
