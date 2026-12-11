// @vitest-environment jsdom
import { act, createElement } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate, type MessageKey } from "@/i18n/messages";

const state = vi.hoisted(() => ({
  replace: vi.fn(),
  setLocale: vi.fn(),
  locale: "es" as "es" | "en",
  t: (key: MessageKey): string => key,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: state.replace }),
}));
vi.mock("@/i18n/provider", () => ({
  useI18n: () => ({ locale: state.locale, setLocale: state.setLocale, t: state.t }),
}));

import Dashboard from "./dashboard";

let container: HTMLDivElement;
let root: Root | undefined;
let fetchMock: ReturnType<typeof vi.fn>;

function button(text: string): HTMLButtonElement {
  const found = Array.from(container.querySelectorAll("button"))
    .find((element) => element.textContent === text);
  if (!found) throw new Error(`Button not found: ${text}`);
  return found;
}

async function hydrateDashboard() {
  container.innerHTML = renderToString(createElement(Dashboard));
  await act(async () => {
    root = hydrateRoot(container, createElement(Dashboard));
  });
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  state.replace.mockReset();
  state.setLocale.mockReset();
  state.locale = "es";
  state.t = (key) => key;
  container = document.createElement("div");
  document.body.append(container);
  fetchMock = vi.fn(async (url: string) => {
    if (url === "/api/projects") return Response.json({ projects: [] });
    if (url === "/api/auth/usage") return Response.json({ role: "dueña", usage: null });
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

it("keeps the newest guest balance when an older usage request finishes later", async () => {
  let finishInitial!: (response: Response) => void;
  let requests = 0;
  fetchMock.mockImplementation(async (url: string) => {
    if (url === "/api/projects") return Response.json({ projects: [] });
    if (url === "/api/auth/usage") {
      requests += 1;
      if (requests === 1) return new Promise<Response>((resolve) => { finishInitial = resolve; });
      return Response.json({
        role: "invitado",
        usage: { aiUsed: 7, aiLimit: 7, aiRemaining: 0, pagesUsed: 0, pagesLimit: 12, pagesRemaining: 12 },
      });
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  await hydrateDashboard();
  await act(async () => { window.dispatchEvent(new Event("guest-usage-changed")); });
  expect(container.querySelector(".guest-usage")).not.toBeNull();
  await act(async () => { finishInitial(Response.json({ role: "dueña", usage: null })); });
  expect(container.querySelector(".guest-usage")).not.toBeNull();
});

describe("logout button", () => {
  it.each([
    { locale: "es" as const, idle: "Cerrar sesión", pending: "Cerrando sesión...", error: "No se pudo cerrar la sesión. Inténtalo de nuevo.", newProject: "Nuevo proyecto" },
    { locale: "en" as const, idle: "Sign out", pending: "Signing out...", error: "Could not sign out. Please try again.", newProject: "New project" },
  ])("uses the real $locale labels during unrelated work and a failed logout", async ({ locale, idle, pending, error, newProject }) => {
    let finishCreate!: (response: Response) => void;
    let finishLogout!: (response: Response) => void;
    state.locale = locale;
    state.t = (key) => translate(locale, key);
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/projects" && init?.method === "POST") {
        return new Promise<Response>((resolve) => { finishCreate = resolve; });
      }
      if (url === "/api/auth/logout") {
        return new Promise<Response>((resolve) => { finishLogout = resolve; });
      }
      if (url === "/api/projects") return Response.json({ projects: [] });
      if (url === "/api/auth/usage") return Response.json({ role: "dueña", usage: null });
      throw new Error(`Unexpected request: ${url}`);
    });
    container.innerHTML = renderToString(createElement(Dashboard));
    expect(button(idle).disabled).toBe(false);
    await act(async () => { root = hydrateRoot(container, createElement(Dashboard)); });
    expect(button(idle).disabled).toBe(false);
    await act(async () => { button(newProject).click(); });
    const input = container.querySelector<HTMLInputElement>("#project-name");
    if (!input) throw new Error("Project name field not found");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "Example");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const form = container.querySelector("form");
    if (!form) throw new Error("Project form not found");
    await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(button(idle).disabled).toBe(false);
    expect(fetchMock).not.toHaveBeenCalledWith("/api/auth/logout", expect.anything());
    await act(async () => { button(idle).click(); });
    expect(button(pending).disabled).toBe(true);
    await act(async () => { finishLogout(new Response(null, { status: 500 })); });
    expect(button(idle).disabled).toBe(false);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(error);
    expect(state.replace).not.toHaveBeenCalled();
    await act(async () => { finishCreate(Response.json({ error: "test error" }, { status: 500 })); });
  });

  it("stays enabled during server rendering, hydration and unrelated actions", async () => {
    let finishCreate!: (response: Response) => void;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/projects" && init?.method === "POST") {
        return new Promise<Response>((resolve) => { finishCreate = resolve; });
      }
      if (url === "/api/projects") return Response.json({ projects: [] });
      if (url === "/api/auth/usage") return Response.json({ role: "dueña", usage: null });
      throw new Error(`Unexpected request: ${url}`);
    });
    container.innerHTML = renderToString(createElement(Dashboard));
    expect(button("logout").disabled).toBe(false);
    await act(async () => {
      root = hydrateRoot(container, createElement(Dashboard));
    });
    expect(button("logout").disabled).toBe(false);
    await act(async () => { button("newProject").click(); });
    const input = container.querySelector<HTMLInputElement>("#project-name");
    if (!input) throw new Error("Project name field not found");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "Example");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const form = container.querySelector("form");
    if (!form) throw new Error("Project form not found");
    await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(button("creating").disabled).toBe(true);
    expect(button("logout").disabled).toBe(false);
    await act(async () => {
      finishCreate(Response.json({ error: "test error" }, { status: 500 }));
    });
    expect(fetchMock).not.toHaveBeenCalledWith(
      "/api/auth/logout", expect.anything(),
    );
  });

  it("shows loading only during logout and recovers with an error on failure", async () => {
    let finish!: (response: Response) => void;
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/auth/logout") {
        return new Promise<Response>((resolve) => { finish = resolve; });
      }
      if (url === "/api/projects") return Response.json({ projects: [] });
      if (url === "/api/auth/usage") return Response.json({ role: "dueña", usage: null });
      throw new Error(`Unexpected request: ${url}`);
    });
    await hydrateDashboard();
    await act(async () => { button("logout").click(); });
    expect(button("loggingOut").disabled).toBe(true);
    await act(async () => { finish(new Response(null, { status: 500 })); });
    expect(button("logout").disabled).toBe(false);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("logoutError");
    expect(state.replace).not.toHaveBeenCalled();
  });

  it("navigates to login and does not leave the button stuck if navigation is delayed", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/auth/logout") return Response.json({ authenticated: false });
      if (url === "/api/projects") return Response.json({ projects: [] });
      if (url === "/api/auth/usage") return Response.json({ role: "dueña", usage: null });
      throw new Error(`Unexpected request: ${url}`);
    });
    await hydrateDashboard();
    await act(async () => { button("logout").click(); });
    expect(state.replace).toHaveBeenCalledWith("/login");
    expect(button("logout").disabled).toBe(false);
  });

  it("shows the real Spanish loading label and redirects after a successful logout", async () => {
    let finish!: (response: Response) => void;
    state.t = (key) => translate("es", key);
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/auth/logout") return new Promise<Response>((resolve) => { finish = resolve; });
      if (url === "/api/projects") return Response.json({ projects: [] });
      if (url === "/api/auth/usage") return Response.json({ role: "dueña", usage: null });
      throw new Error(`Unexpected request: ${url}`);
    });
    await hydrateDashboard();
    await act(async () => { button("Cerrar sesión").click(); });
    expect(button("Cerrando sesión...").disabled).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/logout", { method: "POST" });
    await act(async () => { finish(Response.json({ authenticated: false })); });
    expect(state.replace).toHaveBeenCalledWith("/login");
    expect(button("Cerrar sesión").disabled).toBe(false);
  });

  it("recovers and shows a localized error when the logout request fails", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/auth/logout") throw new Error("Network failure");
      if (url === "/api/projects") return Response.json({ projects: [] });
      if (url === "/api/auth/usage") return Response.json({ role: "dueña", usage: null });
      throw new Error(`Unexpected request: ${url}`);
    });
    await hydrateDashboard();
    await act(async () => { button("logout").click(); });
    expect(button("logout").disabled).toBe(false);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("logoutError");
    expect(state.replace).not.toHaveBeenCalled();
  });
});
