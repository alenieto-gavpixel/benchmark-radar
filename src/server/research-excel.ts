import ExcelJS from "exceljs";
import {
  matrixSourceUrl,
  type ResearchExportData,
} from "@/lib/research-export";
import { normalizeDimensionKey, type MatrixCellSchema } from "@/lib/schemas";
import type { AppLocale } from "@/lib/language";
import { translate } from "@/i18n/messages";
import type { z } from "zod";

type MatrixCell = z.infer<typeof MatrixCellSchema>;
type Citation = { competitorId: string; dimension: string };
type InsightItem = {
  text: string;
  citations: Citation[];
  includesPartialEvidence: boolean;
};

function statusLabels(locale: AppLocale): Record<MatrixCell["status"], string> {
  return {
    encontrado: translate(locale, "found"),
    parcial: translate(locale, "partial"),
    no_encontrado: translate(locale, "notFound"),
    evidencia_no_verificada: translate(locale, "unverifiedEvidence"),
  };
}

function formatBogotaDateTime(value: string, locale: AppLocale): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return translate(locale, "dateUnavailable");
  }
  const parts = new Intl.DateTimeFormat(locale === "es" ? "es-CO" : "en-GB", {
    timeZone: "America/Bogota",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("day")}/${part("month")}/${part("year")} ${part("hour")}:${part("minute")}`;
}

function readDateRange(cells: MatrixCell[], locale: AppLocale): string {
  const timestamps = cells
    .flatMap((cell) => cell.reviewedPages.map((page) => page.fetchedAt))
    .map((value) => Date.parse(value))
    .filter((timestamp) => Number.isFinite(timestamp));
  const uniqueTimestamps = [...new Set(timestamps)].sort((a, b) => a - b);
  if (uniqueTimestamps.length === 0) {
    return translate(locale, "noPagesRead");
  }
  const first = formatBogotaDateTime(
    new Date(uniqueTimestamps[0]).toISOString(),
    locale,
  );
  if (uniqueTimestamps.length === 1) {
    return first;
  }
  const last = formatBogotaDateTime(
    new Date(uniqueTimestamps[uniqueTimestamps.length - 1]).toISOString(),
    locale,
  );
  return `${first} – ${last}`;
}

function pageUrls(cell: MatrixCell): string {
  return cell.reviewedPages.map((page) => page.url).join("\n");
}

function canonicalDimension(name: string, dimensions: string[]): string {
  return (
    dimensions.find(
      (dimension) =>
        normalizeDimensionKey(dimension) === normalizeDimensionKey(name),
    ) ?? name
  );
}

function displayDimension(name: string, dimensions: string[]): string {
  const canonical = canonicalDimension(name, dimensions);
  return canonical.length > 0
    ? `${canonical[0].toLocaleUpperCase("es-CO")}${canonical.slice(1)}`
    : canonical;
}

function sourceUrlsForCitation(
  citation: Citation,
  data: ResearchExportData,
): string[] {
  const cell = data.cells.find(
    (item) =>
      item.competitorId === citation.competitorId &&
      normalizeDimensionKey(item.dimension) ===
        normalizeDimensionKey(citation.dimension),
  );
  if (!cell) {
    return [];
  }
  return cell.sourceUrl
    ? [cell.sourceUrl]
    : cell.reviewedPages.map((page) => page.url);
}

function citationDetails(
  citations: Citation[],
  data: ResearchExportData,
): { competitors: string; dimensions: string; sources: string } {
  const competitors = new Set<string>();
  const dimensions = new Map<string, string>();
  const sources = new Set<string>();
  for (const citation of citations) {
    const competitor = data.competitors.find(
      (item) => item.id === citation.competitorId,
    );
    if (competitor) {
      competitors.add(competitor.name);
    }
    const dimension = displayDimension(citation.dimension, data.brief.dimensions);
    dimensions.set(normalizeDimensionKey(dimension), dimension);
    sourceUrlsForCitation(citation, data).forEach((url) => sources.add(url));
  }
  return {
    competitors: [...competitors].join("\n"),
    dimensions: [...dimensions.values()].join("\n"),
    sources: [...sources].join("\n"),
  };
}

function formattedCitations(
  citations: Citation[],
  data: ResearchExportData,
  locale: AppLocale,
): string {
  return citations
    .map((citation) => {
      const competitor = data.competitors.find(
        (item) => item.id === citation.competitorId,
      );
      const dimension = displayDimension(
        citation.dimension,
        data.brief.dimensions,
      );
      const sources = sourceUrlsForCitation(citation, data);
      return `${competitor?.name ?? translate(locale, "competitorFallback")} — ${dimension}\n${
        sources.length > 0
          ? sources.join("\n")
          : translate(locale, "noReviewedPages")
      }`;
    })
    .join("\n\n");
}

function addTableSheet(
  workbook: ExcelJS.Workbook,
  name: string,
  headers: string[],
  rows: Array<Array<string | number>>,
): ExcelJS.Worksheet {
  const worksheet = workbook.addWorksheet(name);
  worksheet.columns = headers.map((header, index) => {
    const maxLength = Math.max(
      header.length,
      ...rows.map((row) => String(row[index] ?? "").split("\n").reduce(
        (max, line) => Math.max(max, line.length),
        0,
      )),
    );
    return { width: Math.min(Math.max(maxLength + 2, 14), 60) };
  });
  worksheet.addRow(headers);
  for (const row of rows) {
    worksheet.addRow(row);
  }
  worksheet.views = [{ state: "frozen", ySplit: 1 }];

  worksheet.eachRow({ includeEmpty: true }, (row) => {
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.alignment = { vertical: "top", wrapText: true };
    });
  });
  const header = worksheet.getRow(1);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF166534" },
  };
  return worksheet;
}

function insightRows(
  items: InsightItem[],
  data: ResearchExportData,
  locale: AppLocale,
): Array<Array<string | number>> {
  return items.map((item, index) => {
    const details = citationDetails(item.citations, data);
    return [
      index + 1,
      item.text,
      item.includesPartialEvidence
        ? translate(locale, "answerYes")
        : translate(locale, "answerNo"),
      details.competitors,
      details.dimensions,
      details.sources,
    ];
  });
}

function hasPublishedPrice(text: string): boolean {
  const currency =
    /[$€£¥₹]|\b(?:COP|USD|EUR|GBP|MXN|ARS|CLP|PEN|BRL|CAD|AUD|JPY|CHF|pesos?|d[oó]lares?|euros?|libras)\b/i;
  const amount =
    /\b(?:desde|a partir de|precio|tarifa|costo|coste|fee|m[ií]nimo|cuota)\b[^.\n]{0,40}\d|\b\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?\b|\b\d+[.,]\d{2}\b/i;
  return currency.test(text) || amount.test(text);
}

function indicatesNoPublishedPrices(value: string): boolean {
  return /\b(?:sin\s+(?:precios?|montos?)(?:\s+publicados?)?|no\s+(?:hay|existen)\s+(?:montos?|precios?)(?:\s+publicados?)?|no\s+se\s+(?:publican|publica|han\s+publicado)\s+(?:los\s+)?(?:precios?|montos?)|(?:precios?|montos?)\s+no\s+(?:se\s+)?publicados?|no\s+published\s+prices?|prices?\s+not\s+published|no\s+prices?\s+(?:are\s+)?published)\b/i.test(
    value,
  );
}

function comparativeCellContent(
  cell: MatrixCell,
  dimension: string,
  locale: AppLocale,
): string {
  if (cell.status === "no_encontrado") {
    return translate(locale, "notFound");
  }

  const storedText = `${cell.value} ${cell.evidence ?? ""}`;
  const isPriceDimension =
    normalizeDimensionKey(dimension) ===
    normalizeDimensionKey("Precios y planes");
  const value =
    isPriceDimension &&
    !indicatesNoPublishedPrices(cell.value) &&
    !hasPublishedPrice(storedText)
      ? `${translate(locale, "noPricesPublished")} — ${cell.value}`
      : cell.value;
  return value;
}

function applyStatusFill(
  cell: ExcelJS.Cell,
  status: MatrixCell["status"],
): void {
  const colors: Record<MatrixCell["status"], string> = {
    encontrado: "FFE2F0D9",
    parcial: "FFFFF2CC",
    no_encontrado: "FFE7E6E6",
    evidencia_no_verificada: "FFF4CCCC",
  };
  cell.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: colors[status] },
  };
}

function dimensionCell(
  competitorId: string,
  dimension: string,
  data: ResearchExportData,
): MatrixCell | undefined {
  return data.cells.find(
    (cell) =>
      cell.competitorId === competitorId &&
      normalizeDimensionKey(cell.dimension) ===
        normalizeDimensionKey(dimension),
  );
}

function coverageLabel(
  found: number,
  partial: number,
  total: number,
  locale: AppLocale,
): string {
  const partialLabel = translate(
    locale,
    partial === 1 ? "singularPartialLabel" : "pluralPartialLabel",
  );
  return partial > 0
    ? translate(locale, "coverageWithPartial", {
        found,
        total,
        partial,
        partialLabel,
      })
    : translate(locale, "coverageWithoutPartial", { found, total });
}

function competitorSources(
  competitorId: string,
  data: ResearchExportData,
): string {
  const dimensionsByUrl = new Map<string, string[]>();
  for (const dimension of data.brief.dimensions) {
    const cell = dimensionCell(competitorId, dimension, data);
    if (
      !cell?.sourceUrl ||
      (cell.status !== "encontrado" && cell.status !== "parcial")
    ) {
      continue;
    }
    const dimensions = dimensionsByUrl.get(cell.sourceUrl) ?? [];
    dimensions.push(displayDimension(dimension, data.brief.dimensions));
    dimensionsByUrl.set(cell.sourceUrl, dimensions);
  }
  return [...dimensionsByUrl.entries()]
    .map(([url, dimensions]) => `${url} (${dimensions.join(", ")})`)
    .join("\n");
}

function addSummarySheet(
  workbook: ExcelJS.Workbook,
  data: ResearchExportData,
  locale: AppLocale,
) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const statuses = statusLabels(locale);
  const worksheet = workbook.addWorksheet(t("summarySheet"));
  worksheet.columns = [
    { width: 30 },
    { width: 72 },
    { width: 28 },
    { width: 18 },
  ];
  worksheet.mergeCells("A1:D1");
  worksheet.getCell("A1").value = t("howToReadFile");
  worksheet.getCell("A1").font = { bold: true, color: { argb: "FFFFFFFF" }, size: 14 };
  worksheet.getCell("A1").fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF166534" },
  };
  const readingGuide = [
    t("guideFound"),
    t("guidePartial"),
    t("guideNotFound"),
    t("guideUnverified"),
    t("guideCoverage"),
  ];
  readingGuide.forEach((text, index) => {
    const rowNumber = index + 2;
    worksheet.mergeCells(`A${rowNumber}:D${rowNumber}`);
    worksheet.getCell(`A${rowNumber}`).value = `• ${text}`;
  });

  worksheet.mergeCells("A8:D8");
  worksheet.getCell("A8").value = t("answerToResearchQuestion");
  worksheet.getCell("A8").font = { bold: true, color: { argb: "FFFFFFFF" }, size: 14 };
  worksheet.getCell("A8").fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF166534" },
  };
  worksheet.mergeCells("A9:D11");
  worksheet.getCell("A9").value = data.insights.answerability.explanation;
  worksheet.getCell("A9").font = { bold: true, size: 13 };
  worksheet.getCell("A9").fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: {
      argb:
        data.insights.answerability.status === "sufficient"
          ? "FFE2F0D9"
          : "FFFFF2CC",
    },
  };
  worksheet.getCell("A12").value = t("responseStatus");
  worksheet.getCell("B12").value =
    data.insights.answerability.status === "sufficient"
      ? t("sufficientEvidenceLabel")
      : t("insufficientEvidenceLabel");
  worksheet.getCell("C12").value = t("usesPartialEvidence");
  worksheet.getCell("D12").value = data.insights.answerability
    .includesPartialEvidence
    ? t("answerYes")
    : t("answerNo");
  worksheet.getCell("A13").value = t("citedCells");
  worksheet.mergeCells("B13:D15");
  worksheet.getCell("B13").value = formattedCitations(
    data.insights.answerability.citations,
    data,
    locale,
  );
  worksheet.getCell("A17").value = t("projectData");
  worksheet.mergeCells("A17:B17");
  worksheet.getCell("A17").font = { bold: true, color: { argb: "FFFFFFFF" } };
  worksheet.getCell("A17").fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF166534" },
  };
  worksheet.getRow(18).values = [t("dataColumn"), t("valueColumn")];
  const metadataRows = [
    [t("projectNameLabel"), data.projectName],
    [t("researchQuestionLabel"), data.brief.researchQuestion],
    [t("competitorsLabel"), data.competitors.map((item) => item.name).join("\n")],
    [t("readDateLabel"), readDateRange(data.cells, locale)],
    [
      t("generationDateLabel"),
      formatBogotaDateTime(data.insights.generatedAt, locale),
    ],
  ];
  metadataRows.forEach((row) => worksheet.addRow(row));
  worksheet.getCell("A25").value = t("statusCount");
  worksheet.mergeCells("A25:B25");
  worksheet.getCell("A25").font = { bold: true, color: { argb: "FFFFFFFF" } };
  worksheet.getCell("A25").fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF166534" },
  };
  worksheet.getRow(26).values = [t("markdownStatus"), t("quantity")];
  const statusOrder: MatrixCell["status"][] = [
    "encontrado",
    "parcial",
    "no_encontrado",
    "evidencia_no_verificada",
  ];
  statusOrder.forEach((status, index) => {
    const row = worksheet.getRow(27 + index);
    row.values = [
      statuses[status],
      data.cells.filter((cell) => cell.status === status).length,
    ];
    applyStatusFill(row.getCell(1), status);
  });
  worksheet.eachRow({ includeEmpty: true }, (row) => {
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.alignment = { vertical: "top", wrapText: true };
    });
  });
  for (const rowNumber of [18, 26]) {
    const row = worksheet.getRow(rowNumber);
    row.font = { bold: true, color: { argb: "FFFFFFFF" } };
    row.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF166534" },
    };
  }
}

function addComparativeSheet(
  workbook: ExcelJS.Workbook,
  data: ResearchExportData,
  locale: AppLocale,
): void {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const worksheet = workbook.addWorksheet(t("comparativeSheet"));
  const dimensions = data.brief.dimensions;
  const headers = [
    t("competitorName"),
    ...dimensions.map((dimension) => displayDimension(dimension, dimensions)),
    t("coverage"),
    t("sources"),
  ];
  const legend = worksheet.addRow([
    t("legend"),
    t("found"),
    t("partial"),
    t("notFound"),
    t("unverifiedEvidence"),
  ]);
  const legendStatuses: MatrixCell["status"][] = [
    "encontrado",
    "parcial",
    "no_encontrado",
    "evidencia_no_verificada",
  ];
  legendStatuses.forEach((status, index) =>
    applyStatusFill(legend.getCell(index + 2), status),
  );
  worksheet.addRow(headers);
  const tableRows = data.competitors.map((competitor) => {
    const cells = dimensions.map((dimension) =>
      dimensionCell(competitor.id, dimension, data),
    );
    const found = cells.filter((cell) => cell?.status === "encontrado").length;
    const partial = cells.filter((cell) => cell?.status === "parcial").length;
    return [
      competitor.name,
      ...cells.map((cell, index) =>
        cell ? comparativeCellContent(cell, dimensions[index], locale) : "",
      ),
      coverageLabel(found, partial, dimensions.length, locale),
      competitorSources(competitor.id, data),
    ];
  });
  tableRows.forEach((row) => worksheet.addRow(row));

  const headerRow = worksheet.getRow(2);
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF166534" },
  };
  worksheet.columns = headers.map((header, index) => ({
    width:
      index === 0
        ? 24
        : index === headers.length - 1
          ? 64
          : index === headers.length - 2
            ? 24
          : Math.min(Math.max(header.length + 2, 20), 36),
  }));
  worksheet.eachRow({ includeEmpty: true }, (row) => {
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.alignment = { vertical: "top", wrapText: true };
    });
  });
  data.competitors.forEach((competitor, competitorIndex) => {
    dimensions.forEach((dimension, dimensionIndex) => {
      const cellData = dimensionCell(competitor.id, dimension, data);
      if (!cellData) {
        return;
      }
      const cell = worksheet.getCell(competitorIndex + 3, dimensionIndex + 2);
      applyStatusFill(cell, cellData.status);
      cell.value = comparativeCellContent(cellData, dimension, locale);
    });
  });
  worksheet.views = [{ state: "frozen", xSplit: 1, ySplit: 2 }];
}

function addInsightSheet(
  workbook: ExcelJS.Workbook,
  name: string,
  items: InsightItem[],
  data: ResearchExportData,
  locale: AppLocale,
): void {
  addTableSheet(
    workbook,
    name,
    [
      "#",
      translate(locale, "insightText"),
      translate(locale, "usesPartialQuestion"),
      translate(locale, "competitorsLabel"),
      translate(locale, "markdownDimension"),
      translate(locale, "sources"),
    ],
    insightRows(items, data, locale),
  );
}

function orderedMatrixCells(data: ResearchExportData): MatrixCell[] {
  const ordered: MatrixCell[] = [];
  const included = new Set<string>();
  for (const competitor of data.competitors) {
    for (const dimension of data.brief.dimensions) {
      const cell = dimensionCell(competitor.id, dimension, data);
      if (cell) {
        ordered.push(cell);
        included.add(
          `${cell.competitorId}\n${normalizeDimensionKey(cell.dimension)}`,
        );
      }
    }
  }
  for (const cell of data.cells) {
    const key = `${cell.competitorId}\n${normalizeDimensionKey(cell.dimension)}`;
    if (!included.has(key)) {
      ordered.push(cell);
    }
  }
  return ordered;
}

function addDetailSheet(
  workbook: ExcelJS.Workbook,
  data: ResearchExportData,
  locale: AppLocale,
): void {
  const statuses = statusLabels(locale);
  const worksheet = addTableSheet(
    workbook,
    translate(locale, "detailSheet"),
    [
      translate(locale, "competitorName"),
      translate(locale, "markdownDimension"),
      translate(locale, "markdownStatus"),
      translate(locale, "markdownValue"),
      translate(locale, "markdownEvidence"),
      translate(locale, "csvSourceUrl"),
    ],
    orderedMatrixCells(data).map((cell) => [
      data.competitors.find((item) => item.id === cell.competitorId)?.name ??
        translate(locale, "competitorFallback"),
      displayDimension(cell.dimension, data.brief.dimensions),
      statuses[cell.status],
      cell.value,
      cell.evidence ?? "",
      matrixSourceUrl(cell),
    ]),
  );
  orderedMatrixCells(data).forEach((cell, index) =>
    applyStatusFill(worksheet.getCell(index + 2, 3), cell.status),
  );
}

function addValidationSheet(
  workbook: ExcelJS.Workbook,
  data: ResearchExportData,
  locale: AppLocale,
): void {
  const statuses = statusLabels(locale);
  addTableSheet(
    workbook,
    translate(locale, "validationSheet"),
    [
      translate(locale, "competitorName"),
      translate(locale, "markdownDimension"),
      translate(locale, "markdownStatus"),
      translate(locale, "reviewedPages"),
      translate(locale, "suggestedAction"),
    ],
    data.manualReview.map((cell) => [
      data.competitors.find((item) => item.id === cell.competitorId)?.name ??
        translate(locale, "competitorFallback"),
      displayDimension(cell.dimension, data.brief.dimensions),
      statuses[cell.status],
      pageUrls(cell),
      cell.status === "no_encontrado"
        ? translate(locale, "searchAnotherPageOrSales")
        : translate(locale, "reviewCitation"),
    ]),
  );
}

export async function buildResearchWorkbook(
  data: ResearchExportData,
  locale: AppLocale = "es",
): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = translate(locale, "workbookCreator");
  workbook.created = new Date(data.insights.generatedAt);
  workbook.modified = new Date(data.insights.generatedAt);

  addSummarySheet(workbook, data, locale);
  addComparativeSheet(workbook, data, locale);
  addInsightSheet(
    workbook,
    translate(locale, "findingsTitle"),
    data.insights.findings,
    data,
    locale,
  );
  addInsightSheet(
    workbook,
    translate(locale, "gapsTitle"),
    data.insights.gaps,
    data,
    locale,
  );
  addInsightSheet(
    workbook,
    translate(locale, "opportunitiesTitle"),
    data.insights.opportunities,
    data,
    locale,
  );
  addValidationSheet(workbook, data, locale);
  addDetailSheet(workbook, data, locale);

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}
