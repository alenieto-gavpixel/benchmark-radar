import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  project: {
    id: "72a8ea34-3f53-4d60-9549-3d4aa4f1773c",
    name: "Proyecto de prueba",
    createdAt: "2026-12-09T12:00:00.000Z",
    createdByRole: "dueña" as "dueña" | "invitado",
  },
  deleteProject: vi.fn(() => true),
}));

vi.mock("@/server/db", () => ({
  deleteProject: state.deleteProject,
  getBrief: vi.fn(() => null),
  getIntakeSession: vi.fn(() => null),
  getProject: vi.fn(() => state.project),
  renameProject: vi.fn(),
}));

import { createSessionToken } from "@/lib/auth";
import { DELETE } from "./route";

const secret = "5c1f5a2a3c4d5e6f7a8b9c0d1e2f3a4b";
const guestPassword = "guest-only-password";
const projectId = state.project.id;
const previousAppPassword = process.env.APP_PASSWORD;
const previousGuestPassword = process.env.GUEST_PASSWORD;
const previousSessionSecret = process.env.SESSION_SECRET;

function deleteRequest(role: "dueña" | "invitado"): Request {
  const token = createSessionToken(
    secret,
    Date.now(),
    role,
    role === "invitado" ? guestPassword : undefined,
  );
  return new Request(`http://localhost/api/projects/${projectId}`, {
    method: "DELETE",
    headers: { Cookie: `wat-session=${token}` },
  });
}

beforeEach(() => {
  state.project.createdByRole = "dueña";
  state.deleteProject.mockClear();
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

describe("DELETE /api/projects/[projectId]", () => {
  it("blocks a guest from deleting a project created by the owner", async () => {
    const response = await DELETE(deleteRequest("invitado"), {
      params: Promise.resolve({ projectId }),
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: "No tienes permiso para eliminar proyectos creados por la dueña.",
    });
    expect(state.deleteProject).not.toHaveBeenCalled();
  });

  it("allows the owner to delete a project created by the guest", async () => {
    state.project.createdByRole = "invitado";

    const response = await DELETE(deleteRequest("dueña"), {
      params: Promise.resolve({ projectId }),
    });

    expect(response.status).toBe(200);
    expect(state.deleteProject).toHaveBeenCalledWith(projectId);
  });

  it("allows a guest to delete a project they created", async () => {
    state.project.createdByRole = "invitado";

    const response = await DELETE(deleteRequest("invitado"), {
      params: Promise.resolve({ projectId }),
    });

    expect(response.status).toBe(200);
    expect(state.deleteProject).toHaveBeenCalledWith(projectId);
  });
});
