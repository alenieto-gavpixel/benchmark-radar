import { z } from "zod";
import {
  ClaudeExtractionCellSchema,
  MatrixResponseSchema,
  MatrixCellSchema,
} from "@/lib/schemas";
import {
  competitorIdentifier,
  createResearchIdentityMap,
  filterEligiblePages,
  resolveDimensionIdentity,
  validateExtractionCells,
} from "@/lib/research-validation";
import {
  type CellRecord,
  getBrief,
  getCachedPagesWithMarkdown,
  getCells,
  getCompetitors,
  getIntakeSession,
  getProject,
  saveCells,
} from "@/server/db";
import {
  ClaudeConfigurationError,
  extractCompetitorCells,
} from "@/server/claude";
import {
  getResearchLanguage,
  researchLanguagePromptName,
} from "@/lib/language";
import { getRequestRole } from "@/lib/auth";
import { guestUsageErrorResponse, reserveGuestAiCall } from "@/server/guest-usage";

type RouteContext = { params: Promise<{ projectId: string }> };
type MatrixCell = z.infer<typeof MatrixCellSchema>;

const ConfirmExtractionRequestSchema = z.object({
  confirmed: z.literal(true),
  expectedCalls: z.number().int().min(1).max(4),
  competitorId: z.string().uuid().optional(),
});

function publicError(error: unknown, secret: string | undefined): string {
  const message = error instanceof Error ? error.message : "Error inesperado.";
  return (secret ? message.replaceAll(secret, "[redacted]") : message).slice(0, 300);
}

function approvedBrief(projectId: string) {
  const session = getIntakeSession(projectId);
  const brief = getBrief(projectId);
  return session?.status === "approved" ? brief : null;
}

async function extractDimensionBatch(input: {
  competitorId: string;
  promptCompetitorId: string;
  dimensions: Array<{ id: string; name: string }>;
  language: string;
  pages: Array<{ url: string; markdown: string }>;
  phase: string;
  beforeCall?: () => void;
}): Promise<Awaited<ReturnType<typeof extractCompetitorCells>>> {
  try {
    return await extractCompetitorCells({
      competitorId: input.promptCompetitorId,
      dimensions: input.dimensions,
      language: input.language,
      pages: input.pages,
      beforeCall: input.beforeCall,
    });
  } catch (error) {
    console.error("[claude-extraction] request failed", {
      competitorId: input.competitorId,
      phase: input.phase,
      dimensionCount: input.dimensions.length,
      stop_reason: null,
      input_tokens: null,
      output_tokens: null,
      cache_creation_input_tokens: null,
      cache_read_input_tokens: null,
      error: publicError(error, process.env.ANTHROPIC_API_KEY),
    });
    throw error;
  }
}

function rawDimensionIdentity(
  cell: unknown,
  dimensions: Array<{ id: string; name: string }>,
): string | null {
  if (!cell || typeof cell !== "object" || Array.isArray(cell)) {
    return null;
  }
  const record = cell as Record<string, unknown>;
  return resolveDimensionIdentity(
    record.dimensionId ?? record.dimension,
    dimensions,
  )?.id ?? null;
}

function isValidExtractionCell(cell: unknown): boolean {
  if (!cell || typeof cell !== "object" || Array.isArray(cell)) {
    return false;
  }
  const record = cell as Record<string, unknown>;
  const compatible =
    record.dimensionId === undefined && typeof record.dimension === "string"
      ? { ...record, dimensionId: record.dimension }
      : record;
  return ClaudeExtractionCellSchema.safeParse(compatible).success;
}

function mergeExtractionAttempts(
  initial: unknown[],
  retry: unknown[],
  dimensions: Array<{ id: string; name: string }>,
): unknown[] {
  const initialByDimension = new Map<string, unknown[]>();
  const retryByDimension = new Map<string, unknown[]>();
  const unrecognized: unknown[] = [];
  for (const cell of initial) {
    const id = rawDimensionIdentity(cell, dimensions);
    if (!id) {
      unrecognized.push(cell);
    } else {
      initialByDimension.set(id, [
        ...(initialByDimension.get(id) ?? []),
        cell,
      ]);
    }
  }
  for (const cell of retry) {
    const id = rawDimensionIdentity(cell, dimensions);
    if (!id) {
      unrecognized.push(cell);
    } else {
      retryByDimension.set(id, [...(retryByDimension.get(id) ?? []), cell]);
    }
  }

  const merged: unknown[] = [...unrecognized];
  for (const dimension of dimensions) {
    const first = initialByDimension.get(dimension.id) ?? [];
    const second = retryByDimension.get(dimension.id) ?? [];
    const validFirst = first.filter(isValidExtractionCell);
    const validSecond = second.filter(isValidExtractionCell);
    if (validFirst.length === 1) {
      merged.push(validFirst[0]);
    } else if (validFirst.length > 1) {
      merged.push(...validFirst);
    } else if (validSecond.length > 0) {
      merged.push(...validSecond);
    } else {
      merged.push(...(first.length > 0 ? first : second));
    }
  }
  return merged;
}

function matrixResponse(projectId: string): Response {
  const pagesByCompetitor = new Map(
    getCompetitors(projectId).map((competitor) => [
      competitor.id,
      getCachedPagesWithMarkdown(competitor.id).map((page) => ({
        url: page.url,
        fetchedAt: page.fetchedAt,
      })),
    ]),
  );
  const cells: MatrixCell[] = getCells(projectId).map((cell) => ({
    ...cell,
    reviewedPages: pagesByCompetitor.get(cell.competitorId) ?? [],
  }));
  return Response.json(MatrixResponseSchema.parse({ cells }));
}

export async function GET(
  _request: Request,
  { params }: RouteContext,
): Promise<Response> {
  const { projectId } = await params;
  if (!getProject(projectId)) {
    return Response.json({ error: "No se encontró el proyecto." }, { status: 404 });
  }
  return matrixResponse(projectId);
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

  const brief = approvedBrief(projectId);
  if (!brief) {
    return Response.json(
      { error: "Aprueba el brief antes de extraer la matriz." },
      { status: 409 },
    );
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
  const confirmation = ConfirmExtractionRequestSchema.safeParse(body);
  if (!confirmation.success) {
    return Response.json(
      { error: "Confirma explícitamente la extracción antes de continuar." },
      { status: 400 },
    );
  }

  const competitors = getCompetitors(projectId);
  if (competitors.length < 3 || competitors.length > 4) {
    return Response.json(
      { error: "El proyecto debe tener entre 3 y 4 competidores." },
      { status: 409 },
    );
  }
  const selectedCompetitor = confirmation.data.competitorId
    ? competitors.find(
        (competitor) => competitor.id === confirmation.data.competitorId,
      )
    : undefined;
  if (confirmation.data.competitorId && !selectedCompetitor) {
    return Response.json(
      { error: "El competidor solicitado no pertenece a este proyecto." },
      { status: 400 },
    );
  }
  const extractionCompetitors = selectedCompetitor
    ? [selectedCompetitor]
    : competitors;
  if (confirmation.data.expectedCalls !== extractionCompetitors.length) {
    return Response.json(
      { error: "El número de llamadas confirmado ya no coincide con los competidores guardados." },
      { status: 409 },
    );
  }

  const language = researchLanguagePromptName(getResearchLanguage(brief));
  const identities = createResearchIdentityMap({
    dimensions: brief.dimensions,
    competitors: extractionCompetitors.map(({ id, name }) => ({ id, name })),
  });
  const dimensionIdentities = identities.dimensions;
  const pagesByCompetitor = new Map(
    extractionCompetitors.map((competitor) => [
      competitor.id,
      filterEligiblePages(getCachedPagesWithMarkdown(competitor.id)).accepted,
    ]),
  );
  const cells: CellRecord[] = [];
  for (const competitor of extractionCompetitors) {
    const pages = pagesByCompetitor.get(competitor.id) ?? [];
    if (pages.length === 0) {
      const noPages = validateExtractionCells({
        competitorId: competitor.id,
        dimensions: dimensionIdentities,
        rawCells: [],
        pages: [],
        missingReasons: new Map(
          dimensionIdentities.map((dimension) => [
            dimension.id,
            "No hay páginas adecuadas guardadas para este competidor.",
          ]),
        ),
      });
      cells.push(...noPages.cells);
      console.warn("[research-extraction:page-quality]", {
        competitorId: competitor.id,
        rejected_count: getCachedPagesWithMarkdown(competitor.id).length,
        validation_failures: ["No hay páginas adecuadas guardadas."],
      });
      continue;
    }

    let initial: Awaited<ReturnType<typeof extractDimensionBatch>>;
    try {
      initial = await extractDimensionBatch({
        competitorId: competitor.id,
        promptCompetitorId: competitorIdentifier(competitor.id),
        dimensions: dimensionIdentities,
        language,
        pages: pages.map(({ url, markdown }) => ({ url, markdown })),
        phase: "initial",
        beforeCall: role === "invitado" ? reserveGuestAiCall : undefined,
      });
    } catch (error) {
      const usageResponse = guestUsageErrorResponse(error);
      if (usageResponse) return usageResponse;
      if (error instanceof ClaudeConfigurationError) {
        return Response.json({ error: error.message }, { status: 503 });
      }
      const failed = validateExtractionCells({
        competitorId: competitor.id,
        dimensions: dimensionIdentities,
        rawCells: [],
        pages,
        missingReasons: new Map(
          dimensionIdentities.map((dimension) => [
            dimension.id,
            `Falló el análisis: ${publicError(error, process.env.ANTHROPIC_API_KEY)}`,
          ]),
        ),
      });
      cells.push(...failed.cells);
      console.error("[research-extraction:competitor-failed]", {
        competitorId: competitor.id,
        validation_failures: failed.cells.map((cell) => cell.validationReason),
      });
      continue;
    }

    const validInitialIds = new Set(
      initial.cells.flatMap((cell) => {
        if (!isValidExtractionCell(cell)) {
          return [];
        }
        const id = rawDimensionIdentity(cell, dimensionIdentities);
        return id ? [id] : [];
      }),
    );
    const retryDimensions =
      initial.stopReason === "max_tokens"
        ? dimensionIdentities
        : dimensionIdentities.filter(
            (dimension) => !validInitialIds.has(dimension.id),
          );
    let combinedCells = initial.cells;
    let finalParseError = initial.parseError;
    if (retryDimensions.length > 0) {
      try {
        const retry = await extractDimensionBatch({
          competitorId: competitor.id,
          promptCompetitorId: competitorIdentifier(competitor.id),
          dimensions: retryDimensions,
          language,
          pages: pages.map(({ url, markdown }) => ({ url, markdown })),
          phase: "single_retry",
          beforeCall: role === "invitado" ? reserveGuestAiCall : undefined,
        });
        combinedCells = mergeExtractionAttempts(
          initial.cells,
          retry.cells,
          dimensionIdentities,
        );
        finalParseError = retry.parseError ?? initial.parseError;
      } catch (error) {
        const usageResponse = guestUsageErrorResponse(error);
        if (usageResponse) return usageResponse;
        finalParseError = publicError(error, process.env.ANTHROPIC_API_KEY);
        console.error("[research-extraction:retry-failed]", {
          competitorId: competitor.id,
          validation_failures: [finalParseError],
        });
      }
    }

    const validated = validateExtractionCells({
      competitorId: competitor.id,
      dimensions: dimensionIdentities,
      rawCells: combinedCells,
      pages,
      missingReasons: finalParseError
        ? new Map(
            retryDimensions.map((dimension) => [
              dimension.id,
              `La respuesta quedó incompleta y no se pudo recuperar: ${finalParseError}`,
            ]),
          )
        : undefined,
    });
    cells.push(...validated.cells);
    if (validated.rejected > 0 || initial.invalidRows.length > 0) {
      console.warn("[research-extraction:validation]", {
        competitorId: competitor.id,
        accepted_count: validated.accepted,
        rejected_count: validated.rejected,
        parse_error: finalParseError,
        validation_failures: validated.cells
          .filter((cell) => cell.validationReason)
          .map((cell) => cell.validationReason),
      });
    }
  }

  saveCells(cells);
  return matrixResponse(projectId);
}
