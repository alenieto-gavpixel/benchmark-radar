import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  createProject: vi.fn(),
}));

vi.mock("@/server/db", () => ({
  createProject: state.createProject,
  listProjects: vi.fn(() => []),
}));

import { createSessionToken } from "@/lib/auth";
import { POST } from "./route";

const secret = "5c1f5a2a3c4d5e6f7a8b9c0d1e2f3a4b";
const guestPassword = "guest-only-password";
const previousAppPassword = process.env.APP_PASSWORD;
const previousGuestPassword = process.env.GUEST_PASSWORD;
const previousSessionSecret = process.env.SESSION_SECRET;

beforeEach(() => {
  state.createProject.mockClear();
  process.env.APP_PASSWORD = "owner-only-password";
  process.env.GUEST_PASSWORD = guestPassword;
  process.env.SESSION_SECRET = secret;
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
});

describe("POST /api/projects", () => {
  it("persists the creator role from the signed guest session", async () => {
    const token = createSessionToken(
      secret,
      Date.now(),
      "invitado",
      guestPassword,
    );
    const request = new Request("http://localhost/api/projects", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `wat-session=${token}`,
      },
      body: JSON.stringify({ name: "Proyecto del invitado" }),
    });

    const response = await POST(request);
    const payload = await response.json();

    expect(response.status).toBe(201);
    expect(payload.project.createdByRole).toBe("invitado");
    expect(state.createProject).toHaveBeenCalledWith(
      expect.objectContaining({ createdByRole: "invitado" }),
    );
  });
});
