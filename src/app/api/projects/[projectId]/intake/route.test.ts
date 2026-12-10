import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  dailyUsage: 0,
  saveIntakeSession: vi.fn(),
  evaluateIntake: vi.fn(async (_session: unknown, beforeCall?: () => void) => {
    await beforeCall?.();
    return { kind: "questions", questions: [] };
  }),
}));

vi.mock("@/server/db", () => ({
  getGuestDailyUsage: vi.fn(() => ({ ai: state.dailyUsage, pages: 0 })),
  getIntakeSession: vi.fn(() => null),
  getProject: vi.fn(() => ({
    id: "72a8ea34-3f53-4d60-9549-3d4aa4f1773c",
    name: "Proyecto de prueba",
    createdAt: "2026-12-09T12:00:00.000Z",
    createdByRole: "invitado",
  })),
  reserveGuestDailyUsage: vi.fn(() => false),
  saveIntakeSession: state.saveIntakeSession,
}));

vi.mock("@/server/claude", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/claude")>();
  return {
    ...actual,
    evaluateIntake: state.evaluateIntake,
  };
});

import { createSessionToken } from "@/lib/auth";
import { POST } from "./route";

const secret = "5c1f5a2a3c4d5e6f7a8b9c0d1e2f3a4b";
const guestPassword = "guest-only-password";
const previousAppPassword = process.env.APP_PASSWORD;
const previousGuestPassword = process.env.GUEST_PASSWORD;
const previousSessionSecret = process.env.SESSION_SECRET;
const previousAiLimit = process.env.GUEST_DAILY_AI_LIMIT;

beforeEach(() => {
  state.dailyUsage = 0;
  state.saveIntakeSession.mockClear();
  state.evaluateIntake.mockClear();
  process.env.APP_PASSWORD = "owner-only-password";
  process.env.GUEST_PASSWORD = guestPassword;
  process.env.SESSION_SECRET = secret;
  process.env.GUEST_DAILY_AI_LIMIT = "0";
});

afterEach(() => {
  if (previousAppPassword === undefined) {
    delete process.env.APP_PASSWORD;
  } else {
    process.env.APP_PASSWORD = previousAppPassword;
  }
  if (previousGuestPassword === undefined) {
    delete process.env.GUEST_PASSWORD;
  } else {
    process.env.GUEST_PASSWORD = previousGuestPassword;
  }
  if (previousSessionSecret === undefined) {
    delete process.env.SESSION_SECRET;
  } else {
    process.env.SESSION_SECRET = previousSessionSecret;
  }
  if (previousAiLimit === undefined) {
    delete process.env.GUEST_DAILY_AI_LIMIT;
  } else {
    process.env.GUEST_DAILY_AI_LIMIT = previousAiLimit;
  }
});

describe("POST /api/projects/[projectId]/intake guest limit", () => {
  it("blocks Claude server-side when the guest has used the daily allowance", async () => {
    const token = createSessionToken(
      secret,
      Date.now(),
      "invitado",
      guestPassword,
    );
    const request = new Request("http://localhost/api/projects/test/intake", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `wat-session=${token}`,
      },
      body: JSON.stringify({
        kind: "initial",
        answers: {
          product: "Plataforma",
          problem: "Problema",
          segment: "Empresas",
          market: "Colombia",
          researchQuestion: "¿Qué comparar?",
          ownValueProp: "",
          ownPricing: "",
          knownCompetitors: "",
          dimensions: "",
          language: "es",
          competitorType: "",
        },
      }),
    });

    const response = await POST(request, {
      params: Promise.resolve({ projectId: "72a8ea34-3f53-4d60-9549-3d4aa4f1773c" }),
    });

    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({
      error: expect.stringContaining("límite diario"),
    });
    expect(state.evaluateIntake).toHaveBeenCalledOnce();
    expect(state.saveIntakeSession).toHaveBeenCalledOnce();
  });
});
