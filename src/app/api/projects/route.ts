import { randomUUID } from "node:crypto";
import {
  CreateProjectRequestSchema,
  ProjectListResponseSchema,
  ProjectSchema,
} from "@/lib/schemas";
import { createProject, listProjects } from "@/server/db";
import { getRequestRole } from "@/lib/auth";

export async function GET(): Promise<Response> {
  return Response.json(ProjectListResponseSchema.parse({ projects: listProjects() }));
}

export async function POST(request: Request): Promise<Response> {
  const createdByRole = getRequestRole(request);
  if (!createdByRole) {
    return Response.json({ error: "Inicia sesión para continuar." }, { status: 401 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "El cuerpo de la solicitud no es JSON válido." }, { status: 400 });
  }

  const parsed = CreateProjectRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Nombre de proyecto inválido." },
      { status: 400 },
    );
  }

  const project = ProjectSchema.parse({
    id: randomUUID(),
    name: parsed.data.name,
    createdAt: new Date().toISOString(),
    createdByRole,
  });

  createProject(project);
  return Response.json({ project }, { status: 201 });
}
