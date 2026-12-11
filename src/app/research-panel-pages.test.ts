// @vitest-environment jsdom
import { act, createElement } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { translate, type MessageKey } from "@/i18n/messages";

vi.mock("@/i18n/provider", () => ({
  useI18n: () => ({ locale: "es", t: (key: MessageKey, values?: Record<string, string | number>) => translate("es", key, values) }),
}));

import ResearchPanel from "./research-panel";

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
type Review = {
  competitorId: string; mapUrlCount: number | null; acceptedUrlCount: number | null; error: string | null;
  pages: Array<{ url: string; dimensions: string[]; selected: boolean; source: "Claude" | "Manual" | "Guardada" }>;
};
let reviews: Review[];
let cached: Array<{ competitorId: string; url: string; dimensions: string[]; fetchedAt: string; characterCount: number }>;
let container: HTMLDivElement;
let root: Root | undefined;
let failSave: boolean;

async function mount() {
  const component = createElement(ResearchPanel, {
    projectId: "project", projectName: "Project", brief, authUsage: { role: "dueña", usage: null },
  });
  container.innerHTML = renderToString(component);
  await act(async () => { root = hydrateRoot(container, component); });
}
async function unmount() {
  if (root) await act(async () => root?.unmount());
  root = undefined;
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  reviews = [{
    competitorId: competitors[0].id, mapUrlCount: 5, acceptedUrlCount: 3, error: null,
    pages: [
      { url: competitors[0].website, dimensions: ["Propuesta de valor"], selected: true, source: "Manual" },
      { url: "https://site1.example/pricing", dimensions: ["Precios y planes"], selected: true, source: "Claude" },
      { url: "https://site1.example/help-center", dimensions: ["Propuesta de valor"], selected: true, source: "Manual" },
    ],
  }];
  cached = [];
  failSave = false;
  container = document.createElement("div");
  document.body.append(container);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/research/page-review") && init?.method === "PUT") {
      if (failSave) return Response.json({ error: "No se pudo guardar la selección de páginas. Inténtalo de nuevo." }, { status: 500 });
      const body = JSON.parse(String(init.body)) as { competitorId: string; pages: Review["pages"] };
      reviews = reviews.map((review) => review.competitorId === body.competitorId ? { ...review, pages: body.pages } : review);
      return Response.json({ saved: true });
    }
    if (url.endsWith("/competitors")) return Response.json({ competitors, cachedPages: cached, pageReviews: reviews });
    if (url.endsWith("/research/extract")) return Response.json({ cells: [] });
    if (url.endsWith("/research/insights")) return Response.json({ insights: null, validation: null, manualReview: [], stale: false });
    throw new Error(`Unexpected request: ${url}`);
  }));
});
afterEach(async () => {
  await unmount();
  container.remove();
  vi.unstubAllGlobals();
});

it("renders readable page labels and restores draft selection and origin after reload", async () => {
  await mount();
  const section = Array.from(container.querySelectorAll("section")).find((item) => item.querySelector("h4")?.textContent === "Site 1");
  if (!section) throw new Error("Competitor card missing");
  expect(section.querySelector("h4")?.nextElementSibling?.textContent).toBe("site1.example");
  const items = Array.from(section.querySelectorAll("li"));
  expect(items[0].textContent).toContain("Página principal");
  expect(items[0].textContent).toContain("Del competidor");
  expect(items[0].textContent).not.toContain("https://site1.example/");
  expect(items[0].querySelector("a")?.getAttribute("href")).toBe("https://site1.example/");
  expect(items[1].textContent).toContain("Precios");
  expect(items[1].textContent).toContain("Propuesta por IA");
  expect(items[2].textContent).toContain("Help center");
  expect(items[2].textContent).toContain("Agregada por ti");
  await act(async () => { items[1].querySelector<HTMLInputElement>('input[type="checkbox"]')?.click(); });
  expect(reviews[0].pages[1].selected).toBe(false);
  await unmount();
  await mount();
  const restored = Array.from(container.querySelectorAll("li")).find((item) => item.textContent?.includes("Propuesta por IA"));
  expect(restored?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(false);
  expect(container.textContent).toContain("Agregada por ti");
});

it("restores the previous selection and shows an error when saving fails", async () => {
  failSave = true;
  await mount();
  const proposal = Array.from(container.querySelectorAll("li")).find((item) => item.textContent?.includes("Propuesta por IA"));
  const checkbox = proposal?.querySelector<HTMLInputElement>('input[type="checkbox"]');
  if (!checkbox) throw new Error("Proposal checkbox missing");
  await act(async () => { checkbox.click(); });
  expect(checkbox.checked).toBe(true);
  expect(container.textContent).toContain("No se pudo guardar la selección de páginas");
  expect(reviews[0].pages[1].selected).toBe(true);
});

it("persists a manually added page and its removal", async () => {
  await mount();
  const section = Array.from(container.querySelectorAll("section")).find((item) => item.querySelector("h4")?.textContent === "Site 1");
  const form = section?.querySelector("form");
  const input = form?.querySelector<HTMLInputElement>('input[type="url"]');
  if (!form || !input) throw new Error("Manual page form missing");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "https://site1.example/contact");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(reviews[0].pages).toContainEqual({
    url: "https://site1.example/contact", dimensions: ["Propuesta de valor"], selected: true, source: "Manual",
  });
  await unmount();
  await mount();
  const added = Array.from(container.querySelectorAll("li")).find((item) => item.textContent?.includes("https://site1.example/contact"));
  expect(added?.textContent).toContain("Agregada por ti");
  await act(async () => { added?.querySelector("button")?.click(); });
  await unmount();
  await mount();
  expect(container.textContent).not.toContain("https://site1.example/contact");
});

it("invites a page search when only an old cached homepage is available", async () => {
  reviews = [];
  cached = [{
    competitorId: competitors[0].id, url: competitors[0].website,
    dimensions: ["Propuesta de valor"], fetchedAt: "2026-01-01T00:00:00.000Z", characterCount: 100,
  }];
  await mount();
  const section = Array.from(container.querySelectorAll("section")).find((item) => item.querySelector("h4")?.textContent === "Site 1");
  expect(section?.textContent).toContain("No hay propuestas guardadas");
  expect(section?.textContent).toContain("Del competidor");
  expect(section?.textContent).not.toContain("Agregada por ti");
});
