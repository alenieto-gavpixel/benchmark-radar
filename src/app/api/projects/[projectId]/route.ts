import { ProjectDetailResponseSchema } from "@/lib/schemas";
import { getBrief, getIntakeSession, getProject } from "@/server/db";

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
