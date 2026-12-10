import {
  ProjectDetailResponseSchema,
  ProjectSchema,
  UpdateProjectRequestSchema,
} from "@/lib/schemas";
import {
  deleteProject,
  getBrief,
  getIntakeSession,
  getProject,
  renameProject,
} from "@/server/db";
import { getRequestRole } from "@/lib/auth";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ projectId: string }> },
): Promise<Response> {
  const { projectId } = await params;
  const project = getProject(projectId);

  if (!project) {
    return Response.json({ error: "No se encontró el proyecto." }, { status: 404 });
  }

  return Response.json(
    ProjectDetailResponseSchema.parse({
      project,
      intake: getIntakeSession(projectId),
      brief: getBrief(projectId),
    }),
  );
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ projectId: string }> },
): Promise<Response> {
  const { projectId } = await params;
  if (!getProject(projectId)) {
    return Response.json({ error: "No se encontró el proyecto." }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: "El cuerpo de la solicitud no es JSON válido." },
      { status: 400 },
    );
  }

  const parsed = UpdateProjectRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Nombre de proyecto inválido." },
      { status: 400 },
    );
  }

  renameProject(projectId, parsed.data.name);
  const project = getProject(projectId);
  if (!project) {
    return Response.json({ error: "No se encontró el proyecto." }, { status: 404 });
  }

  return Response.json({ project: ProjectSchema.parse(project) });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ projectId: string }> },
): Promise<Response> {
  const { projectId } = await params;
  const role = getRequestRole(request);
  if (!role) {
    return Response.json({ error: "Inicia sesión para continuar." }, { status: 401 });
  }
  const project = getProject(projectId);
  if (!project) {
    return Response.json({ error: "No se encontró el proyecto." }, { status: 404 });
  }
  if (role === "invitado" && project.createdByRole !== "invitado") {
    return Response.json(
      { error: "No tienes permiso para eliminar proyectos creados por la dueña." },
      { status: 403 },
    );
  }
  if (!deleteProject(projectId)) {
    return Response.json({ error: "No se encontró el proyecto." }, { status: 404 });
  }

  return Response.json({ deleted: true });
}
