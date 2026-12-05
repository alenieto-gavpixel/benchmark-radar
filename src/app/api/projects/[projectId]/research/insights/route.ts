import { z } from "zod";
import {
  ClaudeInsightsSchema,
  InsightItemSchema,
  normalizeDimensionKey,
  ProjectInsightsResponseSchema,
} from "@/lib/schemas";
import {
  type CellRecord,
  getInsights,
  getProject,
  saveInsights,
} from "@/server/db";
import {
  buildResearchDataset,
  includesPartialEvidence,
} from "@/server/research-dataset";
import {
  ClaudeConfigurationError,
  generateProjectInsights,
} from "@/server/claude";

type RouteContext = { params: Promise<{ projectId: string }> };
type InsightItem = z.infer<typeof InsightItemSchema>;
type InsightCitation = { competitorId: string; dimension: string };

const ConfirmInsightsRequestSchema = z.object({
  confirmed: z.literal(true),
  expectedCalls: z.literal(1),
});

function publicError(error: unknown, secret: string | undefined): string {
  const message = error instanceof Error ? error.message : "Error inesperado.";
  return (secret ? message.replaceAll(secret, "[redacted]") : message).slice(0, 300);
}

function canonicalizeCitations(
  citations: InsightCitation[],
  competitors: Array<{ id: string; name: string }>,
  cells: CellRecord[],
): InsightCitation[] {
  const competitorIds = new Set(competitors.map((competitor) => competitor.id));
  const canonicalCells = new Map(
    cells.map((cell) => [
      `${cell.competitorId}\n${normalizeDimensionKey(cell.dimension)}`,
      cell,
    ]),
  );
  const canonicalByKey = new Map<
    string,
    { competitorId: string; dimension: string }
  >();

  for (const citation of citations) {
    if (!competitorIds.has(citation.competitorId)) {
      throw new Error("Claude citó un competidor que no pertenece al proyecto.");
    }
    const key = `${citation.competitorId}\n${normalizeDimensionKey(citation.dimension)}`;
    const cell = canonicalCells.get(key);
    if (!cell) {
      throw new Error("Claude citó una celda que no existe en la matriz guardada.");
    }
    canonicalByKey.set(key, {
      competitorId: cell.competitorId,
      dimension: cell.dimension,
    });
  }

  return [...canonicalByKey.values()];
}

function canonicalizeInsightItem(
  item: InsightItem,
  competitors: Array<{ id: string; name: string }>,
  cells: CellRecord[],
): InsightItem {
  return {
    ...item,
    citations: canonicalizeCitations(item.citations, competitors, cells),
  };
}

function canonicalizeInsights(
  insights: z.infer<typeof ClaudeInsightsSchema>,
  competitors: Array<{ id: string; name: string }>,
  cells: CellRecord[],
): z.infer<typeof ClaudeInsightsSchema> {
  return ClaudeInsightsSchema.parse({
    answerability: {
      ...insights.answerability,
      citations: canonicalizeCitations(
        insights.answerability.citations,
        competitors,
        cells,
      ),
    },
    findings: insights.findings.map((item) =>
      canonicalizeInsightItem(item, competitors, cells),
    ),
    gaps: insights.gaps.map((item) =>
      canonicalizeInsightItem(item, competitors, cells),
    ),
    opportunities: insights.opportunities.map((item) =>
      canonicalizeInsightItem(item, competitors, cells),
    ),
  });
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
  const { projectId } = await params;
  if (!getProject(projectId)) {
    return Response.json({ error: "No se encontró el proyecto." }, { status: 404 });
  }

  const confirmation = ConfirmInsightsRequestSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!confirmation.success) {
    return Response.json(
      { error: "Confirma explícitamente la única llamada de generación a Claude." },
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
    const generated = await generateProjectInsights({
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
    });
    const insights = canonicalizeInsights(
      generated,
      dataset.competitors.map(({ id, name }) => ({ id, name })),
      dataset.researchCells,
    );
    const generatedAt = new Date().toISOString();
    saveInsights(projectId, insights, dataset.inputHash, generatedAt);
    return responseForProject(projectId);
  } catch (error) {
    if (error instanceof ClaudeConfigurationError) {
      return Response.json({ error: error.message }, { status: 503 });
    }
    console.error(
      "No se pudieron generar los insights del proyecto.",
      publicError(error, process.env.ANTHROPIC_API_KEY),
    );
    return Response.json(
      { error: "No se pudieron generar insights válidos. No se guardó ningún resultado." },
      { status: 502 },
    );
  }
}
