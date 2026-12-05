import { z } from "zod";
import {
  CellStatusSchema,
  ClaudeExtractionResponseSchema,
  createClaudeExtractionCoverageSchema,
  MatrixResponseSchema,
  MatrixCellSchema,
  normalizeDimensionKey,
} from "@/lib/schemas";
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
import { markdownBodyForEvidence } from "@/server/markdown";
import { normalizeUrlForComparison } from "@/server/urls";

type RouteContext = { params: Promise<{ projectId: string }> };
type ModelCell = z.infer<typeof ClaudeExtractionResponseSchema>["cells"][number];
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

function normalizedText(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}(?:[-+*]|\d+\.)\s+/gm, "")
    .replace(/(?:\*\*|__|~~|`{1,3})/g, "")
    .replace(/(^|[\s([{"'])[_*]+(?=\S)/g, "$1")
    .replace(/(?<=\S)[_*]+(?=$|[\s)\]},.!?;:'"])/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function latestReadDate(
  pages: Array<{ fetchedAt: string }>,
): string {
  return pages.reduce(
    (latest, page) => (page.fetchedAt > latest ? page.fetchedAt : latest),
    pages[0].fetchedAt,
  );
}

function missingDimensions(dimensions: string[], cells: ModelCell[]): string[] {
  const returnedDimensions = new Set(
    cells.map((cell) => normalizeDimensionKey(cell.dimension)),
  );
  return dimensions.filter(
    (dimension) => !returnedDimensions.has(normalizeDimensionKey(dimension)),
  );
}

async function extractDimensionBatch(input: {
  competitorId: string;
  dimensions: string[];
  language: string;
  pages: Array<{ url: string; markdown: string }>;
  phase: string;
  splitDepth?: number;
}): Promise<{ cells: ModelCell[]; failures: Map<string, string> }> {
  const phase = input.splitDepth
    ? `${input.phase}_split_${input.splitDepth}`
    : input.phase;
  let response: Awaited<ReturnType<typeof extractCompetitorCells>>;
  try {
    response = await extractCompetitorCells({
      dimensions: input.dimensions,
      language: input.language,
      pages: input.pages,
    });
  } catch (error) {
    console.error("[claude-extraction] request failed", {
      competitorId: input.competitorId,
      phase,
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

  console.log("[claude-extraction] response", {
    competitorId: input.competitorId,
    phase,
    dimensionCount: input.dimensions.length,
    stop_reason: response.stopReason,
    input_tokens: response.usage.inputTokens,
    output_tokens: response.usage.outputTokens,
    cache_creation_input_tokens: response.usage.cacheCreationInputTokens,
    cache_read_input_tokens: response.usage.cacheReadInputTokens,
    parse_error: response.parseError,
  });

  if (response.stopReason === "max_tokens") {
    if (input.dimensions.length === 1) {
      return {
        cells: [],
        failures: new Map([
          [
            normalizeDimensionKey(input.dimensions[0]),
            "Claude alcanzó el límite de salida incluso al extraer una sola dimensión.",
          ],
        ]),
      };
    }

    const midpoint = Math.ceil(input.dimensions.length / 2);
    const first = await extractDimensionBatch({
      ...input,
      dimensions: input.dimensions.slice(0, midpoint),
      splitDepth: (input.splitDepth ?? 0) + 1,
    });
    const second = await extractDimensionBatch({
      ...input,
      dimensions: input.dimensions.slice(midpoint),
      splitDepth: (input.splitDepth ?? 0) + 1,
    });
    return {
      cells: [...first.cells, ...second.cells],
      failures: new Map([...first.failures, ...second.failures]),
    };
  }

  if (!response.cells) {
    throw new Error(response.parseError ?? "Claude no devolvió celdas estructuradas.");
  }

  return { cells: response.cells.cells, failures: new Map() };
}

function unverifiedCell(
  competitorId: string,
  dimension: string,
  value: string,
  sourceUrl: string | null,
  evidence: string | null,
  validationReason: string,
  fetchedAt: string,
): CellRecord {
  return {
    competitorId,
    dimension,
    value,
    sourceUrl,
    evidence,
    status: CellStatusSchema.parse("evidencia_no_verificada"),
    validationReason,
    fetchedAt,
  };
}

function validatedCells(
  competitorId: string,
  dimensions: string[],
  modelCells: ModelCell[],
  pages: Array<{ url: string; markdown: string; fetchedAt: string }>,
  missingReasons: Map<string, string>,
): CellRecord[] {
  const pagesByUrl = new Map(
    pages.map((page) => [normalizeUrlForComparison(page.url), page]),
  );
  const mostRecentRead = latestReadDate(pages);
  const modelCellsByDimension = new Map<string, ModelCell[]>();
  for (const cell of modelCells) {
    const key = normalizeDimensionKey(cell.dimension);
    modelCellsByDimension.set(key, [
      ...(modelCellsByDimension.get(key) ?? []),
      cell,
    ]);
  }

  const expectedCells = dimensions.map((dimension) => {
    const matches = modelCellsByDimension.get(normalizeDimensionKey(dimension)) ?? [];
    if (matches.length === 0) {
      const missingReason =
        missingReasons.get(normalizeDimensionKey(dimension)) ??
        "Claude no devolvió una celda para esta dimensión.";
      return unverifiedCell(
        competitorId,
        dimension,
        "No se recibió una respuesta para esta dimensión.",
        null,
        null,
        missingReason,
        mostRecentRead,
      );
    }

    if (matches.length > 1) {
      return unverifiedCell(
        competitorId,
        dimension,
        matches.map((cell) => cell.value).join(" | ").slice(0, 5000),
        null,
        matches
          .flatMap((cell) => (cell.evidence ? [cell.evidence] : []))
          .join(" | ")
          .slice(0, 1000) || null,
        "Claude devolvió más de una celda para esta dimensión.",
        mostRecentRead,
      );
    }

    const cell = matches[0];
    if (cell.status === "no_encontrado") {
      return {
        competitorId,
        dimension,
        value: "No encontrado",
        sourceUrl: null,
        evidence: null,
        status: "no_encontrado" as const,
        validationReason: null,
        fetchedAt: mostRecentRead,
      };
    }

    const reasons: string[] = [];
    let sourcePage:
      | (typeof pages)[number]
      | undefined;
    if (!cell.sourceUrl) {
      reasons.push("No se indicó una URL fuente.");
    } else {
      try {
        sourcePage = pagesByUrl.get(normalizeUrlForComparison(cell.sourceUrl));
      } catch {
        sourcePage = undefined;
      }
      if (!sourcePage) {
        reasons.push("La URL fuente no es una página guardada de este competidor.");
      }
    }

    const normalizedEvidence = cell.evidence
      ? normalizedText(cell.evidence)
      : "";
    if (!normalizedEvidence) {
      reasons.push("No se proporcionó evidencia textual.");
    } else if (normalizedEvidence.split(" ").length >= 20) {
      reasons.push("La evidencia debe tener menos de 20 palabras.");
    } else if (
      sourcePage &&
      !normalizedText(markdownBodyForEvidence(sourcePage.markdown)).includes(
        normalizedEvidence,
      )
    ) {
      reasons.push("La evidencia no aparece textualmente en el markdown fuente.");
    }
    if (!cell.value.trim()) {
      reasons.push("El valor de la celda está vacío.");
    }

    if (reasons.length > 0) {
      return unverifiedCell(
        competitorId,
        dimension,
        cell.value,
        sourcePage?.url ?? null,
        cell.evidence ?? null,
        reasons.join(" "),
        sourcePage?.fetchedAt ?? mostRecentRead,
      );
    }

    if (!sourcePage || typeof cell.evidence !== "string") {
      return unverifiedCell(
        competitorId,
        dimension,
        cell.value,
        sourcePage?.url ?? null,
        cell.evidence ?? null,
        "No se pudo validar la URL fuente y la evidencia.",
        sourcePage?.fetchedAt ?? mostRecentRead,
      );
    }

    return {
      competitorId,
      dimension,
      value: cell.value,
      sourceUrl: sourcePage.url,
      evidence: cell.evidence,
      status: cell.status,
      validationReason: null,
      fetchedAt: sourcePage.fetchedAt,
    };
  });

  const expectedDimensions = new Set(
    dimensions.map(normalizeDimensionKey),
  );
  const occupiedDimensions = new Set(
    dimensions.map(normalizeDimensionKey),
  );
  const unexpectedCells = modelCells.filter(
    (cell) => !expectedDimensions.has(normalizeDimensionKey(cell.dimension)),
  );
  const additionalCells = unexpectedCells.map((cell, index) => {
    const base = `No reconocida: ${cell.dimension}`.slice(0, 120);
    let dimension = base;
    let suffix = 2;
    while (occupiedDimensions.has(normalizeDimensionKey(dimension))) {
      const ending = ` (${suffix})`;
      dimension = `${base.slice(0, 120 - ending.length)}${ending}`;
      suffix += 1;
    }
    occupiedDimensions.add(normalizeDimensionKey(dimension));

    let sourcePage:
      | (typeof pages)[number]
      | undefined;
    if (cell.sourceUrl) {
      try {
        sourcePage = pagesByUrl.get(normalizeUrlForComparison(cell.sourceUrl));
      } catch {
        sourcePage = undefined;
      }
    }

    return unverifiedCell(
      competitorId,
      dimension,
      cell.value,
      sourcePage?.url ?? null,
      cell.evidence ?? null,
      `Claude devolvió una dimensión que no existe en el brief (${index + 1}).`,
      sourcePage?.fetchedAt ?? mostRecentRead,
    );
  });

  return [...expectedCells, ...additionalCells];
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

  const pagesByCompetitor = new Map(
    extractionCompetitors.map((competitor) => [
      competitor.id,
      getCachedPagesWithMarkdown(competitor.id),
    ]),
  );
  const missingPages = extractionCompetitors.filter(
    (competitor) => (pagesByCompetitor.get(competitor.id)?.length ?? 0) === 0,
  );
  if (missingPages.length > 0) {
    return Response.json(
      {
        error: `Guarda al menos una página leída para cada competidor antes de extraer: ${missingPages.map((item) => item.name).join(", ")}.`,
      },
      { status: 409 },
    );
  }

  const language = researchLanguagePromptName(getResearchLanguage(brief));
  const cells: CellRecord[] = [];
  try {
    for (const competitor of extractionCompetitors) {
      const pages = pagesByCompetitor.get(competitor.id) ?? [];
      const initial = await extractDimensionBatch({
        competitorId: competitor.id,
        dimensions: brief.dimensions,
        language,
        pages: pages.map(({ url, markdown }) => ({ url, markdown })),
        phase: "initial",
      });
      const initialCoverage = createClaudeExtractionCoverageSchema(
        brief.dimensions,
      ).safeParse({ cells: initial.cells });
      const missingFromInitial = missingDimensions(brief.dimensions, initial.cells);
      const combinedCells = [...initial.cells];
      const missingReasons = new Map(initial.failures);
      const retryDimensions = missingFromInitial.filter(
        (dimension) => !initial.failures.has(normalizeDimensionKey(dimension)),
      );

      if (!initialCoverage.success && retryDimensions.length > 0) {
        try {
          const recovery = await extractDimensionBatch({
            competitorId: competitor.id,
            dimensions: retryDimensions,
            language,
            pages: pages.map(({ url, markdown }) => ({ url, markdown })),
            phase: "missing_retry",
          });
          const recoveryCoverage = createClaudeExtractionCoverageSchema(
            retryDimensions,
          ).safeParse({ cells: recovery.cells });
          combinedCells.push(...recovery.cells);
          for (const [dimension, reason] of recovery.failures) {
            missingReasons.set(normalizeDimensionKey(dimension), reason);
          }
          if (!recoveryCoverage.success) {
            for (const dimension of missingDimensions(
              retryDimensions,
              recovery.cells,
            )) {
              if (!missingReasons.has(normalizeDimensionKey(dimension))) {
                missingReasons.set(
                  normalizeDimensionKey(dimension),
                  "Claude no devolvió esta dimensión después del reintento.",
                );
              }
            }
          }
        } catch (error) {
          const reason = `Falló el reintento para las dimensiones faltantes: ${publicError(
            error,
            process.env.ANTHROPIC_API_KEY,
          )}`;
          console.error(
            `Falló el reintento de extracción para ${competitor.name}.`,
            publicError(error, process.env.ANTHROPIC_API_KEY),
          );
          for (const dimension of retryDimensions) {
            missingReasons.set(normalizeDimensionKey(dimension), reason);
          }
        }
      }

      cells.push(
        ...validatedCells(
          competitor.id,
          brief.dimensions,
          combinedCells,
          pages,
          missingReasons,
        ),
      );
    }
  } catch (error) {
    if (error instanceof ClaudeConfigurationError) {
      return Response.json({ error: error.message }, { status: 503 });
    }
    console.error(
      "No se pudo completar la extracción de la matriz.",
      publicError(error, process.env.ANTHROPIC_API_KEY),
    );
    return Response.json(
      { error: "No se pudo completar la extracción. Los resultados anteriores se conservaron." },
      { status: 502 },
    );
  }

  saveCells(cells);
  return matrixResponse(projectId);
}
