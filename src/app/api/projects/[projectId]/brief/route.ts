import { BriefSchema, BriefResponseSchema } from "@/lib/schemas";
import {
  approveBrief,
  getIntakeSession,
  getProject,
} from "@/server/db";

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ projectId: string }> },
): Promise<Response> {
  const { projectId } = await params;
  const project = getProject(projectId);
  if (!project) {
    return Response.json({ error: "No se encontró el proyecto." }, { status: 404 });
  }

  const session = getIntakeSession(projectId);
  if (!session || (session.status !== "review" && session.status !== "approved")) {
    return Response.json(
      { error: "Completa la entrevista antes de aprobar el brief." },
      { status: 409 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "El cuerpo de la solicitud no es JSON válido." }, { status: 400 });
  }

  const parsed = BriefSchema.safeParse(
    typeof body === "object" && body !== null && "brief" in body
      ? body.brief
      : undefined,
  );
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "El brief no es válido." },
      { status: 400 },
    );
  }

  approveBrief(projectId, parsed.data, session);
  return Response.json(BriefResponseSchema.parse({ brief: parsed.data }));
}
