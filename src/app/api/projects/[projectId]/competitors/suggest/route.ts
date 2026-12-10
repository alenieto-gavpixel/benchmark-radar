import { z } from "zod";
import { getRequestRole } from "@/lib/auth";
import { getResearchLanguage } from "@/lib/language";
import { getBrief, getIntakeSession, getProject } from "@/server/db";
import { suggestCompetitors } from "@/server/competitor-suggestions";
import { CompetitorSuggestionError, logSuggestionFailure } from "@/server/competitor-suggestion-errors";
import { parseInterviewCompetitors } from "@/server/interview-competitors";
import {
  getGuestUsageState,
  GuestUsageLimitError,
  guestUsageErrorResponse,
  reserveGuestAiCall,
  reserveGuestPageReads,
} from "@/server/guest-usage";

const ConfirmSchema = z.object({
  confirmed: z.literal(true),
  expectedSearches: z.literal(1),
  expectedAiCalls: z.literal(1),
});

export async function POST(
  request: Request,
  { params }: { params: Promise<{ projectId: string }> },
): Promise<Response> {
  const role = getRequestRole(request);
  if (!role) return Response.json({ error: "Inicia sesión para continuar." }, { status: 401 });
  const { projectId } = await params;
  if (!getProject(projectId)) {
    return Response.json({ error: "No se encontró el proyecto." }, { status: 404 });
  }
  const intake = getIntakeSession(projectId);
  const brief = getBrief(projectId);
  if (!brief || intake?.status !== "approved") {
    return Response.json({ error: "Aprueba el brief antes de sugerir competidores." }, { status: 409 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "El cuerpo de la solicitud no es JSON válido." }, { status: 400 });
  }
  if (!ConfirmSchema.safeParse(body).success) {
    return Response.json({ error: "Confirma una búsqueda y un análisis con IA antes de continuar." }, { status: 400 });
  }
  const firecrawlKey = process.env.FIRECRAWL_API_KEY;
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  const model = process.env.ANTHROPIC_MODEL;
  if (!firecrawlKey || !anthropicKey || !model) {
    return Response.json({ error: "Configura Firecrawl y Claude para sugerir competidores." }, { status: 503 });
  }
  try {
    if (role === "invitado") {
      const usage = getGuestUsageState();
      if (usage.pagesRemaining < 1) throw new GuestUsageLimitError("pages", usage);
      if (usage.aiRemaining < 1) throw new GuestUsageLimitError("ai", usage);
    }
    const result = await suggestCompetitors({
      brief,
      competitorType: brief.qa.find((item) => item.question.trim().toLowerCase() === "tipo de competidor")?.answer ?? "",
      language: getResearchLanguage(brief),
      interview: parseInterviewCompetitors(intake.answers.knownCompetitors, 2500).competitors,
      firecrawlKey,
      anthropicKey,
      model,
      beforeSearch: role === "invitado" ? () => reserveGuestPageReads(1) : undefined,
      beforeAi: role === "invitado" ? reserveGuestAiCall : undefined,
    });
    return Response.json(result);
  } catch (error) {
    const usageResponse = guestUsageErrorResponse(error);
    if (usageResponse) return usageResponse;
    const stage = error instanceof CompetitorSuggestionError ? error.stage : "validation";
    logSuggestionFailure(stage, error instanceof CompetitorSuggestionError ? error.original : error);
    const messages = {
      search: "No se pudo completar la búsqueda de competidores en Firecrawl.",
      ai: "No se pudo completar el análisis de competidores con IA.",
      validation: "No se pudieron validar los resultados de competidores.",
      website: "No se pudo verificar el sitio de un competidor.",
    };
    return Response.json({ error: messages[stage] }, { status: 502 });
  }
}
