import { z } from "zod";
import {
  ClaudeInsightsSchema,
  ProjectInsightsResponseSchema,
} from "@/lib/schemas";
import {
  getInsights,
  getProject,
  saveInsights,
} from "@/server/db";
import {
  buildResearchDataset,
  includesPartialEvidence,
} from "@/server/research-dataset";
import {
  createResearchIdentityMap,
  normalizeDimensionKey,
  retryTruncatedOnce,
  validateInsightResponse,
} from "@/lib/research-validation";
import {
  ClaudeConfigurationError,
  generateProjectInsights,
} from "@/server/claude";
import { getRequestRole } from "@/lib/auth";
import { guestUsageErrorResponse, reserveGuestAiCall } from "@/server/guest-usage";

type RouteContext = { params: Promise<{ projectId: string }> };

const ConfirmInsightsRequestSchema = z.object({
  confirmed: z.literal(true),
  expectedCalls: z.literal(2),
});

function publicError(error: unknown, secret: string | undefined): string {
  const message = error instanceof Error ? error.message : "Error inesperado.";
  return (secret ? message.replaceAll(secret, "[redacted]") : message).slice(0, 300);
}

function mergePartialResponses(
  responses: Array<{
    raw: Record<string, unknown> | null;
    parseError: string | null;
  }>,
): { raw: Record<string, unknown> | null; parseError: string | null } {
  const merged: Record<string, unknown> = {};
  const errors = responses.flatMap((response) =>
    response.parseError ? [response.parseError] : [],
  );
  const arrayFields = ["findings", "gaps", "opportunities"] as const;
  for (const field of arrayFields) {
    const items = responses.flatMap((response) => {
      const value = response.raw?.[field];
      return Array.isArray(value) ? value : [];
    });
    const unique = new Map<string, unknown>();
    for (const item of items) {
      unique.set(JSON.stringify(item), item);
    }
    if (items.length > 0) {
      merged[field] = [...unique.values()];
    }
  }
  const answerability = [...responses]
    .reverse()
    .find((response) => response.raw?.answerability !== undefined)
    ?.raw?.answerability;
  if (answerability !== undefined) {
    merged.answerability = answerability;
  }
  return {
    raw: Object.keys(merged).length > 0 ? merged : null,
    parseError: errors.length > 0 ? errors.join(" | ") : null,
  };
}

function responseForProject(projectId: string): Response {
  const dataset = buildResearchDataset(projectId);
  if (!dataset) {
    return Response.json(
      { error: "Aprueba el brief antes de consultar los insights." },
      { status: 409 },
    );
  }

  const saved = getInsights(projectId);
  const isStale = Boolean(saved && saved.inputHash !== dataset.inputHash);
  const insights =
    saved && !isStale
      ? {
          answerability: {
            ...saved.answerability,
            includesPartialEvidence: includesPartialEvidence(
              saved.answerability.citations,
              dataset.cells,
            ),
          },
          findings: saved.findings.map((item) => ({
            ...item,
            includesPartialEvidence: includesPartialEvidence(
              item.citations,
              dataset.cells,
            ),
          })),
          gaps: saved.gaps.map((item) => ({
            ...item,
            includesPartialEvidence: includesPartialEvidence(
              item.citations,
              dataset.cells,
            ),
          })),
          opportunities: saved.opportunities.map((item) => ({
            ...item,
            includesPartialEvidence: includesPartialEvidence(
              item.citations,
              dataset.cells,
            ),
          })),
          generatedAt: saved.generatedAt,
        }
      : null;
  const manualReview = dataset.matrixCells.filter(
    (cell) =>
      cell.status === "no_encontrado" ||
      cell.status === "evidencia_no_verificada",
  );

  return Response.json(
    ProjectInsightsResponseSchema.parse({
      insights,
      validation: saved && !isStale ? saved.validation : null,
      manualReview,
      stale: isStale,
    }),
  );
}

export async function GET(
  _request: Request,
  { params }: RouteContext,
): Promise<Response> {
  const { projectId } = await params;
  if (!getProject(projectId)) {
    return Response.json({ error: "No se encontró el proyecto." }, { status: 404 });
  }
  return responseForProject(projectId);
}

export async function POST(
  request: Request,
  { params }: RouteContext,
): Promise<Response> {
  const role = getRequestRole(request);
  if (!role) return Response.json({ error: "Inicia sesión para continuar." }, { status: 401 });
  const { projectId } = await params;
  if (!getProject(projectId)) {
    return Response.json({ error: "No se encontró el proyecto." }, { status: 404 });
  }

  const confirmation = ConfirmInsightsRequestSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!confirmation.success) {
    return Response.json(
      { error: "Confirma explícitamente hasta dos análisis con IA." },
      { status: 400 },
    );
  }

  const dataset = buildResearchDataset(projectId);
  if (!dataset) {
    return Response.json(
      { error: "Aprueba el brief antes de generar insights." },
      { status: 409 },
    );
  }
  if (dataset.competitors.length < 3 || dataset.competitors.length > 4) {
    return Response.json(
      { error: "El proyecto debe tener entre 3 y 4 competidores." },
      { status: 409 },
    );
  }

  const expectedCells = dataset.competitors.flatMap((competitor) =>
    dataset.brief.dimensions.map((dimension) => ({
      competitorId: competitor.id,
      dimension: normalizeDimensionKey(dimension),
    })),
  );
  const savedCellKeys = new Set(
    dataset.researchCells.map(
      (cell) =>
        `${cell.competitorId}\n${normalizeDimensionKey(cell.dimension)}`,
    ),
  );
  const missingCells = expectedCells.filter(
    (cell) => !savedCellKeys.has(`${cell.competitorId}\n${cell.dimension}`),
  );
  if (missingCells.length > 0) {
    return Response.json(
      { error: "Completa la extracción de todas las celdas antes de generar insights." },
      { status: 409 },
    );
  }

  try {
    const identities = createResearchIdentityMap({
      dimensions: dataset.brief.dimensions,
      competitors: dataset.competitors.map(({ id, name }) => ({ id, name })),
    });
    const insightRequest = (retry: boolean) =>
      generateProjectInsights({
        brief: dataset.brief,
        language: dataset.language,
        competitors: dataset.competitors.map(({ id, name }) => ({ id, name })),
        cells: dataset.researchCells.map((cell) => ({
          competitorId: cell.competitorId,
          dimension: cell.dimension,
          value: cell.value,
          evidence: cell.evidence,
          status: cell.status,
          sourceUrl: cell.sourceUrl,
        })),
        retry,
        beforeCall: role === "invitado" ? reserveGuestAiCall : undefined,
      });
    const retried = await retryTruncatedOnce(insightRequest);
    const retryUsageResponse = guestUsageErrorResponse(retried.retryError);
    if (retryUsageResponse) return retryUsageResponse;
    const attempts = retried.attempts;
    const retryError = retried.retryError
      ? publicError(retried.retryError, process.env.ANTHROPIC_API_KEY)
      : null;
    if (retryError) {
      console.error("[claude:insights-retry-failed]", {
        stop_reason: null,
        input_tokens: null,
        output_tokens: null,
        parse_error: retryError,
        validation_failures: [retryError],
      });
    }
    const retryResolvedTruncation =
      attempts.length > 1 &&
      attempts[1].stopReason !== "max_tokens" &&
      !attempts[1].parseError;
    const merged = mergePartialResponses(attempts);
    const validated = validateInsightResponse({
      raw: merged.raw,
      identities,
      cells: dataset.researchCells,
      language: dataset.language,
      parseError:
        retryError ??
        (retryResolvedTruncation ? null : merged.parseError),
    });
    const insights = ClaudeInsightsSchema.parse(validated.insights);
    console.info("[research-insights:validation]", {
      accepted_count: validated.validation.accepted,
      rejected_count: validated.validation.rejected,
      validation_failures: validated.validation.issues.map(
        (issue) => `${issue.section}: ${issue.reason}`,
      ),
    });
    const generatedAt = new Date().toISOString();
    saveInsights(
      projectId,
      insights,
      validated.validation,
      dataset.inputHash,
      generatedAt,
    );
    return responseForProject(projectId);
  } catch (error) {
    const usageResponse = guestUsageErrorResponse(error);
    if (usageResponse) return usageResponse;
    if (error instanceof ClaudeConfigurationError) {
      console.error("[claude:insights] unavailable", {
        stop_reason: null,
        input_tokens: null,
        output_tokens: null,
        parse_error: error.message,
        validation_failures: [error.message],
      });
      return Response.json({ error: error.message }, { status: 503 });
    }
    const message = publicError(error, process.env.ANTHROPIC_API_KEY);
    console.error("[claude:insights] request failed", {
      stop_reason: null,
      input_tokens: null,
      output_tokens: null,
      parse_error: message,
      validation_failures: [message],
    });
    return Response.json(
      { error: "No se pudieron generar insights válidos. No se guardó ningún resultado." },
      { status: 502 },
    );
  }
}
