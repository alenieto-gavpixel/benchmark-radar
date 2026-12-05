import {
  ClaudeExtractionCellSchema,
  ClaudeInsightCitationSchema,
  ClaudeInsightItemSchema,
  CellStatusSchema,
  normalizeDimensionKey,
} from "@/lib/schemas";
import type { z } from "zod";

export { normalizeDimensionKey };

export type DimensionIdentity = {
  id: string;
  name: string;
};

export type CompetitorIdentity = {
  id: string;
  competitorId: string;
  name: string;
};

export type ResearchIdentityMap = {
  dimensions: DimensionIdentity[];
  competitors: CompetitorIdentity[];
};

export type PageCandidate = {
  url: string;
  title?: string;
  description?: string;
};

export async function retryTruncatedOnce<
  T extends { stopReason: string | null },
>(
  request: (retry: boolean) => Promise<T>,
): Promise<{ attempts: T[]; retryError: unknown | null }> {
  const first = await request(false);
  if (first.stopReason !== "max_tokens") {
    return { attempts: [first], retryError: null };
  }
  try {
    return { attempts: [first, await request(true)], retryError: null };
  } catch (retryError) {
    return { attempts: [first], retryError };
  }
}

const METADATA_LINE =
  /^\s*(?:title|page title|description|url|canonical(?: url)?|source url|og:title|og:description|twitter:title)\s*:/i;

function isMetadataLine(line: string): boolean {
  return METADATA_LINE.test(line.replace(/[#*_`]/g, "").trim());
}

export function markdownBodyForEvidence(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  let start = 0;
  while (start < lines.length && !lines[start].trim()) {
    start += 1;
  }
  if (lines[start]?.trim() === "---") {
    const end = lines.findIndex(
      (line, index) => index > start && line.trim() === "---",
    );
    if (end > start) {
      start = end + 1;
    }
  }

  let skippedTitle = false;
  while (start < lines.length) {
    const line = lines[start].trim();
    if (!line || isMetadataLine(line) || /^<title>.*<\/title>$/i.test(line)) {
      start += 1;
      continue;
    }
    if (!skippedTitle && /^#\s+/.test(line)) {
      skippedTitle = true;
      start += 1;
      continue;
    }
    if (
      !skippedTitle &&
      start + 1 < lines.length &&
      /^=+\s*$/.test(lines[start + 1].trim())
    ) {
      skippedTitle = true;
      start += 2;
      continue;
    }
    break;
  }
  return lines.slice(start).join("\n").trim();
}

export type ValidatedCell = {
  competitorId: string;
  dimension: string;
  value: string;
  sourceUrl: string | null;
  evidence: string | null;
  status: z.infer<typeof CellStatusSchema>;
  fetchedAt: string;
  validationReason: string | null;
};

export type RejectedInsight = {
  section: "answerability" | "finding" | "gap" | "opportunity" | "response";
  text: string;
  reason: string;
};

export type ValidatedInsights = {
  insights: {
    answerability: {
      status: "sufficient" | "insufficient";
      explanation: string;
      citations: Array<{ competitorId: string; dimension: string }>;
    };
    findings: Array<{
      text: string;
      citations: Array<{ competitorId: string; dimension: string }>;
    }>;
    gaps: Array<{
      text: string;
      citations: Array<{ competitorId: string; dimension: string }>;
    }>;
    opportunities: Array<{
      text: string;
      citations: Array<{ competitorId: string; dimension: string }>;
    }>;
  };
  validation: { accepted: number; rejected: number; issues: RejectedInsight[] };
};

function stableHash(value: string): string {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    first = Math.imul(first ^ code, 0x01000193) >>> 0;
    second = Math.imul(second ^ code, 0x85ebca6b) >>> 0;
  }
  return `${first.toString(16).padStart(8, "0")}${second
    .toString(16)
    .padStart(8, "0")}`;
}

export function dimensionIdentifier(name: string): string {
  return `dim_${stableHash(normalizeDimensionKey(name))}`;
}

export function competitorIdentifier(id: string): string {
  return `comp_${id.toLowerCase().replace(/[^a-f0-9]/g, "")}`;
}

export function createResearchIdentityMap(input: {
  dimensions: string[];
  competitors: Array<{ id: string; name: string }>;
}): ResearchIdentityMap {
  return {
    dimensions: input.dimensions.map((name) => ({
      id: dimensionIdentifier(name),
      name,
    })),
    competitors: input.competitors.map((competitor) => ({
      id: competitorIdentifier(competitor.id),
      competitorId: competitor.id,
      name: competitor.name,
    })),
  };
}

export function resolveDimensionIdentity(
  reference: unknown,
  dimensions: DimensionIdentity[],
): DimensionIdentity | null {
  if (typeof reference !== "string") {
    return null;
  }
  const exactId = dimensions.find((dimension) => dimension.id === reference);
  if (exactId) {
    return exactId;
  }
  const normalized = normalizeDimensionKey(reference);
  return (
    dimensions.find(
      (dimension) => normalizeDimensionKey(dimension.name) === normalized,
    ) ?? null
  );
}

export function resolveCompetitorIdentity(
  reference: unknown,
  competitors: CompetitorIdentity[],
): CompetitorIdentity | null {
  if (typeof reference !== "string") {
    return null;
  }
  const exactId = competitors.find(
    (competitor) =>
      competitor.id === reference || competitor.competitorId === reference,
  );
  if (exactId) {
    return exactId;
  }
  const normalized = normalizeDimensionKey(reference);
  return (
    competitors.find(
      (competitor) => normalizeDimensionKey(competitor.name) === normalized,
    ) ?? null
  );
}

export function normalizeEvidenceText(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}(?:[-+*]|\d+\.)\s+/gm, "")
    .replace(/(?:\*\*|__|~~|`{1,3})/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/(^|[\s([{"'])[_*]+(?=\S)/g, "$1")
    .replace(/(?<=\S)[_*]+(?=$|[\s)\]},.!?;:'"])/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function normalizeResearchUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return null;
    }
    url.hash = "";
    if (url.pathname !== "/") {
      url.pathname = url.pathname.replace(/\/+$/, "");
    }
    return url.toString();
  } catch {
    return null;
  }
}

export function validateEvidenceQuote(input: {
  quote: string | null;
  sourceUrl: string | null;
  pages: Array<{ url: string; markdown: string }>;
}): { valid: boolean; reason: string | null; sourceUrl: string | null } {
  if (!input.sourceUrl) {
    return { valid: false, reason: "No se indicó una URL fuente.", sourceUrl: null };
  }
  const sourceKey = normalizeResearchUrl(input.sourceUrl);
  const sourcePage = sourceKey
    ? input.pages.find(
        (page) => normalizeResearchUrl(page.url) === sourceKey,
      )
    : undefined;
  if (!sourcePage) {
    return {
      valid: false,
      reason: "La URL fuente no es una página guardada de este competidor.",
      sourceUrl: null,
    };
  }
  const quote = input.quote ? normalizeEvidenceText(input.quote) : "";
  if (!quote) {
    return {
      valid: false,
      reason: "No se proporcionó evidencia textual.",
      sourceUrl: sourcePage.url,
    };
  }
  if (quote.split(" ").length >= 20) {
    return {
      valid: false,
      reason: "La evidencia debe tener menos de 20 palabras.",
      sourceUrl: sourcePage.url,
    };
  }
  if (
    !normalizeEvidenceText(
      markdownBodyForEvidence(sourcePage.markdown),
    ).includes(quote)
  ) {
    return {
      valid: false,
      reason: "La evidencia no aparece textualmente en la página fuente.",
      sourceUrl: sourcePage.url,
    };
  }
  return { valid: true, reason: null, sourceUrl: sourcePage.url };
}

function unverifiedCell(
  competitorId: string,
  dimension: string,
  value: string,
  sourceUrl: string | null,
  evidence: string | null,
  validationReason: string,
  fetchedAt: string,
): ValidatedCell {
  return {
    competitorId,
    dimension,
    value,
    sourceUrl,
    evidence,
    status: "evidencia_no_verificada",
    validationReason,
    fetchedAt,
  };
}

export function validateExtractionCells(input: {
  competitorId: string;
  dimensions: DimensionIdentity[];
  rawCells: unknown[];
  pages: Array<{ url: string; markdown: string; fetchedAt: string }>;
  missingReasons?: Map<string, string>;
}): { cells: ValidatedCell[]; accepted: number; rejected: number } {
  const latestRead = input.pages.reduce(
    (latest, page) => (page.fetchedAt > latest ? page.fetchedAt : latest),
    input.pages[0]?.fetchedAt ?? new Date(0).toISOString(),
  );
  const cellsById = new Map<string, Array<z.infer<typeof ClaudeExtractionCellSchema>>>();
  const invalidById = new Map<string, string[]>();
  const unrecognized: ValidatedCell[] = [];
  const occupiedDimensions = new Set(
    input.dimensions.map((dimension) => normalizeDimensionKey(dimension.name)),
  );
  const uniqueUnrecognizedName = (base: string): string => {
    const trimmed = base.slice(0, 120);
    let name = trimmed;
    let suffix = 2;
    while (occupiedDimensions.has(normalizeDimensionKey(name))) {
      const ending = ` (${suffix})`;
      name = `${trimmed.slice(0, 120 - ending.length)}${ending}`;
      suffix += 1;
    }
    occupiedDimensions.add(normalizeDimensionKey(name));
    return name;
  };

  for (const rawCell of input.rawCells) {
    const compatible =
      rawCell &&
      typeof rawCell === "object" &&
      !Array.isArray(rawCell) &&
      (rawCell as Record<string, unknown>).dimensionId === undefined &&
      typeof (rawCell as Record<string, unknown>).dimension === "string"
        ? {
            ...(rawCell as Record<string, unknown>),
            dimensionId: (rawCell as Record<string, unknown>).dimension,
          }
        : rawCell;
    const parsed = ClaudeExtractionCellSchema.safeParse(compatible);
    if (!parsed.success) {
      const rawRecord =
        compatible && typeof compatible === "object" && !Array.isArray(compatible)
          ? (compatible as Record<string, unknown>)
          : {};
      const invalidDimension = resolveDimensionIdentity(
        rawRecord.dimensionId,
        input.dimensions,
      );
      if (invalidDimension) {
        invalidById.set(invalidDimension.id, [
          ...(invalidById.get(invalidDimension.id) ?? []),
          ...parsed.error.issues.map((issue) => issue.message),
        ]);
        continue;
      }
      unrecognized.push(
        unverifiedCell(
          input.competitorId,
          uniqueUnrecognizedName("No reconocida"),
          JSON.stringify(rawCell).slice(0, 5000),
          null,
          null,
          `La respuesta no cumple el formato de una celda: ${parsed.error.issues
            .map((issue) => issue.message)
            .join("; ")}`.slice(0, 500),
          latestRead,
        ),
      );
      continue;
    }

    const dimension = resolveDimensionIdentity(
      parsed.data.dimensionId,
      input.dimensions,
    );
    if (!dimension) {
      unrecognized.push(
        unverifiedCell(
          input.competitorId,
          uniqueUnrecognizedName(
            `No reconocida: ${parsed.data.dimensionId}`,
          ),
          parsed.data.value,
          parsed.data.sourceUrl,
          parsed.data.evidence,
          "La respuesta cita una dimensión que no pertenece al plan aprobado.",
          latestRead,
        ),
      );
      continue;
    }
    cellsById.set(dimension.id, [
      ...(cellsById.get(dimension.id) ?? []),
      parsed.data,
    ]);
  }

  for (const [dimensionId, reasons] of invalidById) {
    const dimension = input.dimensions.find((item) => item.id === dimensionId);
    if (dimension && (cellsById.get(dimensionId)?.length ?? 0) === 1) {
      unrecognized.push(
        unverifiedCell(
          input.competitorId,
          uniqueUnrecognizedName(`Respuesta inválida: ${dimension.name}`),
          "Se recibió una respuesta adicional que no cumple el formato.",
          null,
          null,
          reasons.join("; ").slice(0, 500),
          latestRead,
        ),
      );
    }
  }

  const cells = input.dimensions.map((dimension) => {
    const matching = cellsById.get(dimension.id) ?? [];
    const invalidReasons = invalidById.get(dimension.id) ?? [];
    if (invalidReasons.length > 0 && matching.length === 0) {
      return unverifiedCell(
        input.competitorId,
        dimension.name,
        "La respuesta para este aspecto no pasó la validación.",
        null,
        null,
        invalidReasons.join("; ").slice(0, 500),
        latestRead,
      );
    }
    if (matching.length === 0) {
      return unverifiedCell(
        input.competitorId,
        dimension.name,
        "No se recibió una respuesta para este aspecto.",
        null,
        null,
        input.missingReasons?.get(dimension.id) ??
          "La respuesta no incluyó este aspecto.",
        latestRead,
      );
    }
    if (matching.length > 1) {
      return unverifiedCell(
        input.competitorId,
        dimension.name,
        matching.map((cell) => cell.value).join(" | ").slice(0, 5000),
        null,
        matching
          .flatMap((cell) => (cell.evidence ? [cell.evidence] : []))
          .join(" | ")
          .slice(0, 1000) || null,
        "La respuesta incluyó más de una celda para este aspecto.",
        latestRead,
      );
    }

    const cell = matching[0];
    if (cell.status === "no_encontrado") {
      return {
        competitorId: input.competitorId,
        dimension: dimension.name,
        value: "No encontrado",
        sourceUrl: null,
        evidence: null,
        status: "no_encontrado" as const,
        validationReason: null,
        fetchedAt: latestRead,
      };
    }

    const validation = validateEvidenceQuote({
      quote: cell.evidence,
      sourceUrl: cell.sourceUrl,
      pages: input.pages,
    });
    if (!validation.valid) {
      return unverifiedCell(
        input.competitorId,
        dimension.name,
        cell.value,
        validation.sourceUrl,
        cell.evidence,
        validation.reason ?? "No se pudo validar la cita.",
        validation.sourceUrl
          ? input.pages.find((page) => page.url === validation.sourceUrl)?.fetchedAt ??
            latestRead
          : latestRead,
      );
    }
    if (!cell.value.trim()) {
      return unverifiedCell(
        input.competitorId,
        dimension.name,
        cell.value,
        validation.sourceUrl,
        cell.evidence,
        "El valor de la celda está vacío.",
        latestRead,
      );
    }
    const page = input.pages.find((item) => item.url === validation.sourceUrl);
    return {
      competitorId: input.competitorId,
      dimension: dimension.name,
      value: cell.value,
      sourceUrl: validation.sourceUrl,
      evidence: cell.evidence,
      status: cell.status,
      validationReason: null,
      fetchedAt: page?.fetchedAt ?? latestRead,
    };
  });

  const result = [...cells, ...unrecognized];
  return {
    cells: result,
    accepted: result.filter((cell) => cell.status !== "evidencia_no_verificada")
      .length,
    rejected: result.filter((cell) => cell.status === "evidencia_no_verificada")
      .length,
  };
}

function isQualifiedNotFoundStatement(text: string): boolean {
  const plainText = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  const mentionsNotFound =
    /\b(?:no encontrado|no se encontro|no aparece|no figura|no se menciona|no esta publicado|no hay informacion|not found|not mentioned|not published|does not appear|nao encontrado|nao foi encontrado|nao aparece|nao consta)\b/i.test(
      plainText,
    );
  const mentionsReviewedSources =
    /\b(?:paginas?|fuentes?|contenido|sitios?|pages?|sources?|sites?)\b.{0,60}\b(?:revisados?|revisadas?|consultados?|consultadas?|analizados?|analizadas?|reviewed|checked|consulted)\b|\b(?:revisados?|revisadas?|consultados?|consultadas?|analizados?|analizadas?|reviewed|checked|consulted)\b.{0,60}\b(?:paginas?|fuentes?|contenido|sitios?|pages?|sources?|sites?)\b/i.test(
      plainText,
    );
  return mentionsNotFound && mentionsReviewedSources;
}

function rawItemText(value: unknown): string {
  if (typeof value === "string") {
    return value.slice(0, 2000);
  }
  if (value && typeof value === "object" && "text" in value) {
    const text = (value as { text?: unknown }).text;
    return typeof text === "string" ? text.slice(0, 2000) : "";
  }
  return (JSON.stringify(value) ?? String(value)).slice(0, 2000);
}

export function validateInsightResponse(input: {
  raw: Record<string, unknown> | null;
  identities: ResearchIdentityMap;
  language?: string;
  cells: Array<{
    competitorId: string;
    dimension: string;
    status: string;
  }>;
  parseError?: string | null;
}): ValidatedInsights {
  const issues: RejectedInsight[] = [];
  const canonicalCellKeys = new Set(
    input.cells.map(
      (cell) =>
        `${cell.competitorId}\n${normalizeDimensionKey(cell.dimension)}`,
    ),
  );
  const cellsByKey = new Map(
    input.cells.map((cell) => [
      `${cell.competitorId}\n${normalizeDimensionKey(cell.dimension)}`,
      cell,
    ]),
  );
  const acceptedCitations = (
    rawCitations: unknown,
    text: string,
    section: RejectedInsight["section"],
  ) => {
    if (
      !Array.isArray(rawCitations) ||
      rawCitations.length === 0 ||
      rawCitations.length > 20
    ) {
      issues.push({
        section,
        text: text.slice(0, 2000),
        reason:
          "El resultado debe incluir entre una y veinte referencias a celdas.",
      });
      return null;
    }
    const citations: Array<{ competitorId: string; dimension: string }> = [];
    const seen = new Set<string>();
    for (const rawCitation of rawCitations) {
      const parsed = ClaudeInsightCitationSchema.safeParse(rawCitation);
      if (!parsed.success) {
        issues.push({
          section,
          text: text.slice(0, 2000),
          reason: "Una referencia no tiene el formato esperado.",
        });
        return null;
      }
      const competitor = resolveCompetitorIdentity(
        parsed.data.competitorId,
        input.identities.competitors,
      );
      const dimension = resolveDimensionIdentity(
        parsed.data.dimensionId,
        input.identities.dimensions,
      );
      if (!competitor || !dimension) {
        issues.push({
          section,
          text: text.slice(0, 2000),
          reason: "Una referencia apunta a un competidor o aspecto desconocido.",
        });
        return null;
      }
      const key = `${competitor.competitorId}\n${normalizeDimensionKey(dimension.name)}`;
      if (!canonicalCellKeys.has(key)) {
        issues.push({
          section,
          text: text.slice(0, 2000),
          reason: "La celda citada no existe en la matriz guardada.",
        });
        return null;
      }
      const citedCell = cellsByKey.get(key);
      if (citedCell?.status === "evidencia_no_verificada") {
        issues.push({
          section,
          text: text.slice(0, 2000),
          reason: "Una celda con evidencia no verificada no puede respaldar un hallazgo.",
        });
        return null;
      }
      if (
        citedCell?.status === "no_encontrado" &&
        !isQualifiedNotFoundStatement(text)
      ) {
        issues.push({
          section,
          text: text.slice(0, 2000),
          reason:
            "Una celda No encontrado solo respalda que el dato no aparece en las páginas revisadas.",
        });
        return null;
      }
      if (!seen.has(key)) {
        citations.push({
          competitorId: competitor.competitorId,
          dimension: dimension.name,
        });
        seen.add(key);
      }
    }
    return citations;
  };

  const canonicalizeItem = (
    rawItem: unknown,
    section: "finding" | "gap" | "opportunity",
  ) => {
    const parsed = ClaudeInsightItemSchema.safeParse(rawItem);
    if (!parsed.success) {
      issues.push({
        section,
        text: rawItemText(rawItem),
        reason: parsed.error.issues.map((issue) => issue.message).join("; ").slice(0, 500),
      });
      return null;
    }
    const citations = acceptedCitations(
      parsed.data.citations,
      parsed.data.text,
      section,
    );
    return citations
      ? { text: parsed.data.text, citations }
      : null;
  };

  const raw = input.raw ?? {};
  const answerabilityCandidate = raw.answerability;
  const answerabilityObject =
    answerabilityCandidate && typeof answerabilityCandidate === "object"
      ? (answerabilityCandidate as Record<string, unknown>)
      : null;
  let answerability: ValidatedInsights["insights"]["answerability"] = {
    status: "insufficient",
    explanation: /^english$/i.test(input.language ?? "")
      ? "The answer could not be verified. Review the matrix cells and flagged references."
      : "No fue posible verificar la respuesta. Revisa las celdas de la matriz y las referencias marcadas.",
    citations: [],
  };
  let accepted = 0;
  if (answerabilityObject) {
    const status = answerabilityObject.status;
    const explanation =
      typeof answerabilityObject.explanation === "string"
        ? answerabilityObject.explanation.trim().slice(0, 2000)
        : "";
    if (
      (status !== "sufficient" && status !== "insufficient") ||
      !explanation
    ) {
      issues.push({
        section: "answerability",
        text: rawItemText(answerabilityCandidate),
        reason: "La respuesta a la pregunta no tiene un estado o texto válido.",
      });
    } else {
      const citations = acceptedCitations(
        answerabilityObject.citations,
        explanation,
        "answerability",
      );
      if (citations) {
        answerability = { status, explanation, citations };
        accepted += 1;
      }
    }
  } else {
    issues.push({
      section: "answerability",
      text: "",
      reason: "Falta la respuesta a la pregunta de investigación.",
    });
  }

  if (input.parseError) {
    issues.push({
      section: "response",
      text: "",
      reason: input.parseError,
    });
  }

  const readItems = (
    field: "findings" | "gaps" | "opportunities",
    section: "finding" | "gap" | "opportunity",
  ) => {
    const rawItems = raw[field];
    if (!Array.isArray(rawItems)) {
      issues.push({
        section,
        text: "",
        reason: `Falta la sección ${field}.`,
      });
      return [];
    }
    const items = rawItems.slice(0, 20).flatMap((rawItem) => {
      const item = canonicalizeItem(rawItem, section);
      if (item) {
        accepted += 1;
        return [item];
      }
      return [];
    });
    for (const rawItem of rawItems.slice(20)) {
      issues.push({
        section,
        text: rawItemText(rawItem),
        reason: "Se excedió el máximo de veinte elementos por sección.",
      });
    }
    return items;
  };

  const insights = {
    answerability,
    findings: readItems("findings", "finding"),
    gaps: readItems("gaps", "gap"),
    opportunities: readItems("opportunities", "opportunity"),
  };
  return {
    insights,
    validation: {
      accepted,
      rejected: issues.length,
      issues,
    },
  };
}

const DISALLOWED_PATHS: Array<{
  reason: "login" | "account" | "legal" | "employment";
  pattern: RegExp;
}> = [
  {
    reason: "login",
    pattern: /^(?:login|log-in|signin|sign-in|sign-up|signup|register|auth|oauth)(?:$|[-_])/i,
  },
  {
    reason: "account",
    pattern: /^(?:account|my-account|profile|user-account|mi-cuenta|cuenta)(?:$|[-_])/i,
  },
  {
    reason: "legal",
    pattern: /^(?:legal(?:es)?|terms?|privacy|cookies?|policy|policies|disclaimer|aviso-(?:legal|de-privacidad)|terminos?(?:-y-condiciones)?|privacidad|pol[ií]tica-de-privacidad)(?:$|[-_])/i,
  },
  {
    reason: "employment",
    pattern: /^(?:careers?|jobs?|employment|work-with-us|empleos?|vacantes?|trabaja-con-nosotros)(?:$|[-_])/i,
  },
];

export function disallowedPageReason(page: PageCandidate): string | null {
  let url: URL;
  try {
    url = new URL(page.url);
  } catch {
    return "invalid_url";
  }
  const segments = url.pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      try {
        return decodeURIComponent(segment).toLowerCase();
      } catch {
        return segment.toLowerCase();
      }
    });
  for (const segment of segments) {
    const match = DISALLOWED_PATHS.find(({ pattern }) => pattern.test(segment));
    if (match) {
      return match.reason;
    }
  }

  const metadata = `${page.title ?? ""} ${page.description ?? ""}`.toLowerCase();
  if (/\b(?:privacy policy|terms (?:of service|and conditions)|cookie policy|pol[ií]tica de privacidad|t[eé]rminos y condiciones)\b/i.test(metadata)) {
    return "legal";
  }
  if (/\b(?:careers|job openings|join our team|empleos|vacantes|trabaja con nosotros)\b/i.test(metadata)) {
    return "employment";
  }
  if (/\b(?:sign in|log in|my account|iniciar sesi[oó]n|mi cuenta)\b/i.test(metadata)) {
    return "login";
  }
  return null;
}

export function filterEligiblePages<T extends PageCandidate>(
  pages: T[],
): { accepted: T[]; rejected: Array<{ page: T; reason: string }> } {
  const accepted: T[] = [];
  const rejected: Array<{ page: T; reason: string }> = [];
  for (const page of pages) {
    const reason = disallowedPageReason(page);
    if (reason) {
      rejected.push({ page, reason });
    } else {
      accepted.push(page);
    }
  }
  return { accepted, rejected };
}

const COOKIE_WALL_PATTERNS = [
  /\baccept all cookies\b/i,
  /\baccept cookies\b/i,
  /\bmanage cookie preferences\b/i,
  /\byou must accept cookies\b/i,
  /\baceptar todas las cookies\b/i,
  /\baceptar cookies\b/i,
  /\bgerenciar prefer[eê]ncias de cookies\b/i,
  /\baceitar todos os cookies\b/i,
  /\baceitar cookies\b/i,
];

export function inspectPageQuality(markdown: string): {
  characterCount: number;
  shortContent: boolean;
  cookieWall: boolean;
} {
  const characterCount = Array.from(markdown).length;
  const cookieSignals = COOKIE_WALL_PATTERNS.filter((pattern) =>
    pattern.test(markdown),
  ).length;
  const cookieWall =
    cookieSignals > 0 &&
    (characterCount < 3000 || /(?:accept|aceitar).{0,40}cookies/i.test(markdown));
  return {
    characterCount,
    shortContent: characterCount < 500,
    cookieWall,
  };
}

function extractBalancedObject(
  text: string,
  startIndex: number,
): { value: unknown; endIndex: number } | null {
  if (text[startIndex] !== "{") {
    return null;
  }
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = startIndex; index < text.length; index += 1) {
    const character = text[index];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === "\"") {
        inString = false;
      }
      continue;
    }
    if (character === "\"") {
      inString = true;
    } else if (character === "{") {
      depth += 1;
    } else if (character === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          return {
            value: JSON.parse(text.slice(startIndex, index + 1)) as unknown,
            endIndex: index + 1,
          };
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function extractCompleteArrayItems(text: string, field: string): unknown[] {
  const fieldPattern = new RegExp(`"${field}"\\s*:\\s*\\[`);
  const fieldMatch = fieldPattern.exec(text);
  if (!fieldMatch) {
    return [];
  }
  let index = fieldMatch.index + fieldMatch[0].length;
  const items: unknown[] = [];
  while (index < text.length) {
    while (/\s|,/.test(text[index] ?? "")) {
      index += 1;
    }
    if (text[index] === "]") {
      break;
    }
    const item = extractBalancedObject(text, index);
    if (!item) {
      break;
    }
    items.push(item.value);
    index = item.endIndex;
  }
  return items;
}

export function parseJsonWithPartialArrays(
  text: string,
  arrayFields: string[],
  objectFields: string[] = [],
): { value: Record<string, unknown> | null; parseError: string | null } {
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return { value: null, parseError: "La respuesta JSON no es un objeto." };
    }
    return { value: value as Record<string, unknown>, parseError: null };
  } catch (error) {
    const recovered: Record<string, unknown> = {};
    for (const field of arrayFields) {
      const items = extractCompleteArrayItems(text, field);
      if (items.length > 0) {
        recovered[field] = items;
      }
    }
    for (const field of objectFields) {
      const fieldPattern = new RegExp(`"${field}"\\s*:\\s*\\{`);
      const match = fieldPattern.exec(text);
      if (match) {
        const start = match.index + match[0].lastIndexOf("{");
        const item = extractBalancedObject(text, start);
        if (item) {
          recovered[field] = item.value;
        }
      }
    }
    const reason =
      error instanceof Error ? error.message : "Error de parseo desconocido.";
    return {
      value: Object.keys(recovered).length > 0 ? recovered : null,
      parseError: `JSON incompleto o inválido: ${reason}`.slice(0, 500),
    };
  }
}

export function resolveExportDimension(
  reference: string,
  dimensions: string[],
): string {
  const identity = resolveDimensionIdentity(
    reference,
    dimensions.map((name) => ({ id: dimensionIdentifier(name), name })),
  );
  return identity?.name ?? reference;
}

export function resolveMatrixCitation<
  T extends { competitorId: string; dimension: string },
>(
  citation: { competitorId: string; dimension: string },
  cells: T[],
): T | undefined {
  const dimension = resolveExportDimension(
    citation.dimension,
    cells
      .filter((cell) => cell.competitorId === citation.competitorId)
      .map((cell) => cell.dimension),
  );
  return cells.find(
    (cell) =>
      cell.competitorId === citation.competitorId &&
      normalizeDimensionKey(cell.dimension) === normalizeDimensionKey(dimension),
  );
}
