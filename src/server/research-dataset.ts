import { createHash } from "node:crypto";
import { MatrixCellSchema } from "@/lib/schemas";
import { normalizeDimensionKey } from "@/lib/research-validation";
import {
  getBrief,
  getCachedPages,
  getCells,
  getCompetitors,
  getIntakeSession,
  type CellRecord,
} from "@/server/db";
import {
  getResearchLanguage,
  researchLanguagePromptName,
} from "@/lib/language";

export function buildResearchDataset(projectId: string) {
  const session = getIntakeSession(projectId);
  const brief = getBrief(projectId);
  if (session?.status !== "approved" || !brief) {
    return null;
  }

  const competitors = getCompetitors(projectId);
  const cells = getCells(projectId);
  const cachedPages = getCachedPages(projectId);
  const pagesByCompetitor = new Map(
    competitors.map((competitor) => [
      competitor.id,
      cachedPages
        .filter((page) => page.competitorId === competitor.id)
        .map((page) => ({ url: page.url, fetchedAt: page.fetchedAt })),
    ]),
  );
  const matrixCells = cells.map((cell) =>
    MatrixCellSchema.parse({
      ...cell,
      reviewedPages: pagesByCompetitor.get(cell.competitorId) ?? [],
    }),
  );
  const briefDimensions = new Set(brief.dimensions.map(normalizeDimensionKey));
  const researchCells = cells.filter((cell) =>
    briefDimensions.has(normalizeDimensionKey(cell.dimension)),
  );
  const researchLanguage = getResearchLanguage(brief);
  const language = researchLanguagePromptName(researchLanguage);
  const inputHash = createHash("sha256")
    .update(
      JSON.stringify({
        brief: {
          product: brief.product,
          problem: brief.problem,
          ownValueProp: brief.ownValueProp,
          ownPricing: brief.ownPricing,
          researchQuestion: brief.researchQuestion,
          segment: brief.segment,
          market: brief.market,
          dimensions: brief.dimensions,
          language: researchLanguage,
        },
        competitors: competitors.map(({ id, name }) => ({ id, name })),
        cells: researchCells,
      }),
    )
    .digest("hex");

  return {
    brief,
    language,
    competitors,
    cells,
    matrixCells,
    researchCells,
    cachedPages,
    inputHash,
  };
}

export function includesPartialEvidence(
  citations: Array<{ competitorId: string; dimension: string }>,
  cells: CellRecord[],
): boolean {
  return citations.some((citation) =>
    cells.some(
      (cell) =>
        cell.competitorId === citation.competitorId &&
        normalizeDimensionKey(cell.dimension) ===
          normalizeDimensionKey(citation.dimension) &&
        cell.status === "parcial",
    ),
  );
}
