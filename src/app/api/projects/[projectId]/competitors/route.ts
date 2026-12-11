import { randomUUID } from "node:crypto";
import {
  CompetitorsResponseSchema,
  SaveCompetitorsRequestSchema,
  type CompetitorInput,
} from "@/lib/schemas";
import {
  getBrief,
  getCachedPages,
  getCompetitors,
  getIntakeSession,
  getPageReviews,
  getProject,
  hasSavedCompetitorList,
  saveCompetitors,
} from "@/server/db";
import { parseInterviewCompetitors } from "@/server/interview-competitors";
import { normalizePublicWebUrl } from "@/server/urls";

type RouteContext = { params: Promise<{ projectId: string }> };

function isBriefApproved(projectId: string): boolean {
  return getIntakeSession(projectId)?.status === "approved" && getBrief(projectId) !== null;
}

export async function GET(
  _request: Request,
  { params }: RouteContext,
): Promise<Response> {
  const { projectId } = await params;
  if (!getProject(projectId)) {
    return Response.json({ error: "No se encontró el proyecto." }, { status: 404 });
  }

  const competitors = getCompetitors(projectId);
  const intake = getIntakeSession(projectId);
  const interviewCompetitors = intake
    ? parseInterviewCompetitors(intake.answers.knownCompetitors, 2500).competitors
    : [];
  const interviewSuggestions =
    competitors.length === 0 &&
    !hasSavedCompetitorList(projectId) &&
    intake?.status === "approved" &&
    getBrief(projectId) !== null
      ? parseInterviewCompetitors(intake.answers.knownCompetitors)
      : null;

  return Response.json(
    CompetitorsResponseSchema.parse({
      competitors,
      cachedPages: getCachedPages(projectId),
      pageReviews: getPageReviews(projectId),
      interviewSuggestions,
      interviewCompetitorCount: interviewCompetitors.length,
      interviewCompetitors,
    }),
  );
}

export async function PUT(
  request: Request,
  { params }: RouteContext,
): Promise<Response> {
  const { projectId } = await params;
  if (!getProject(projectId)) {
    return Response.json({ error: "No se encontró el proyecto." }, { status: 404 });
  }
  if (!isBriefApproved(projectId)) {
    return Response.json(
      { error: "Aprueba el brief antes de cargar competidores." },
      { status: 409 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "El cuerpo de la solicitud no es JSON válido." }, { status: 400 });
  }

  const parsed = SaveCompetitorsRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "La lista de competidores no es válida." },
      { status: 400 },
    );
  }

  const competitors: Array<CompetitorInput & { id: string }> = [];
  for (const competitor of parsed.data.competitors) {
    let website: string;
    try {
      website = normalizePublicWebUrl(competitor.website).toString();
    } catch (error) {
      return Response.json(
        {
          error: error instanceof Error
            ? error.message
            : "La URL del competidor no es válida.",
        },
        { status: 400 },
      );
    }

    competitors.push({
      ...competitor,
      id: competitor.id ?? randomUUID(),
      website,
    });
  }

  try {
    saveCompetitors(projectId, competitors, parsed.data.onlyIfUninitialized);
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "La lista de competidores ya fue guardada. Recarga el proyecto para revisarla."
    ) {
      return Response.json({ error: error.message }, { status: 409 });
    }
    if (
      error instanceof Error &&
      error.message === "La lista incluye un competidor que no pertenece a este proyecto."
    ) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    console.error("No se pudieron guardar los competidores.", error);
    return Response.json(
      { error: "No se pudieron guardar los competidores." },
      { status: 500 },
    );
  }

  return Response.json(
    CompetitorsResponseSchema.parse({
      competitors: getCompetitors(projectId),
      cachedPages: getCachedPages(projectId),
      pageReviews: getPageReviews(projectId),
    }),
  );
}
