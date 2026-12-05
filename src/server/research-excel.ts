import ExcelJS from "exceljs";
import {
  matrixSourceUrl,
  type ResearchExportData,
} from "@/lib/research-export";
import { normalizeDimensionKey, type MatrixCellSchema } from "@/lib/schemas";
import type { z } from "zod";

type MatrixCell = z.infer<typeof MatrixCellSchema>;
type Citation = { competitorId: string; dimension: string };
type InsightItem = {
  text: string;
  citations: Citation[];
  includesPartialEvidence: boolean;
};

const statusLabels: Record<MatrixCell["status"], string> = {
  encontrado: "Encontrado",
  parcial: "Parcial",
  no_encontrado: "No encontrado",
  evidencia_no_verificada: "Evidencia no verificada",
};

function formatBogotaDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "Fecha no disponible";
  }
  const parts = new Intl.DateTimeFormat("es-CO", {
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

function readDateRange(cells: MatrixCell[]): string {
  const timestamps = cells
    .flatMap((cell) => cell.reviewedPages.map((page) => page.fetchedAt))
    .map((value) => Date.parse(value))
    .filter((timestamp) => Number.isFinite(timestamp));
  const uniqueTimestamps = [...new Set(timestamps)].sort((a, b) => a - b);
  if (uniqueTimestamps.length === 0) {
    return "Sin páginas leídas";
  }
  const first = formatBogotaDateTime(new Date(uniqueTimestamps[0]).toISOString());
  if (uniqueTimestamps.length === 1) {
    return first;
  }
  const last = formatBogotaDateTime(
    new Date(uniqueTimestamps[uniqueTimestamps.length - 1]).toISOString(),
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
      return `${competitor?.name ?? "Competidor"} — ${dimension}\n${
        sources.length > 0 ? sources.join("\n") : "Sin páginas revisadas"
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
): Array<Array<string | number>> {
  return items.map((item, index) => {
    const details = citationDetails(item.citations, data);
    return [
      index + 1,
      item.text,
      item.includesPartialEvidence ? "Sí" : "No",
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
  return /\b(?:sin\s+(?:precios?|montos?)(?:\s+publicados?)?|no\s+(?:hay|existen)\s+(?:montos?|precios?)(?:\s+publicados?)?|no\s+se\s+(?:publican|publica|han\s+publicado)\s+(?:los\s+)?(?:precios?|montos?)|(?:precios?|montos?)\s+no\s+(?:se\s+)?publicados?)\b/i.test(
    value,
  );
}

function comparativeCellContent(
  cell: MatrixCell,
  dimension: string,
): string {
  if (cell.status === "no_encontrado") {
    return statusLabels.no_encontrado;
  }

  const storedText = `${cell.value} ${cell.evidence ?? ""}`;
  const isPriceDimension =
    normalizeDimensionKey(dimension) ===
    normalizeDimensionKey("Precios y planes");
  const value =
    isPriceDimension &&
    !indicatesNoPublishedPrices(cell.value) &&
    !hasPublishedPrice(storedText)
      ? `Sin precios publicados — ${cell.value}`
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

function coverageLabel(found: number, partial: number, total: number): string {
  const partialLabel = partial === 1 ? "parcial" : "parciales";
  return partial > 0
    ? `${found} de ${total} (+${partial} ${partialLabel})`
    : `${found} de ${total}`;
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

function addSummarySheet(workbook: ExcelJS.Workbook, data: ResearchExportData) {
  const worksheet = workbook.addWorksheet("Resumen");
  worksheet.columns = [
    { width: 30 },
    { width: 72 },
    { width: 28 },
    { width: 18 },
  ];
  worksheet.mergeCells("A1:D1");
  worksheet.getCell("A1").value = "Cómo leer este archivo";
  worksheet.getCell("A1").font = { bold: true, color: { argb: "FFFFFFFF" }, size: 14 };
  worksheet.getCell("A1").fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF166534" },
  };
  const readingGuide = [
    "Encontrado: la página del competidor dice el dato de forma clara y completa; incluye la cita textual y el enlace.",
    "Parcial: la página menciona el tema, pero sin el detalle completo (por ejemplo, dice que hay estados de pago, pero no cuáles).",
    "No encontrado: el dato no aparece en las páginas revisadas. No significa que el competidor no lo tenga, solo que no lo publica en esas páginas.",
    "Evidencia no verificada: la cita no se pudo comprobar en la página; revisar antes de usar.",
    "Cobertura: cuántas de las dimensiones del brief tienen información encontrada para cada competidor, y cuántas solo parcial.",
  ];
  readingGuide.forEach((text, index) => {
    const rowNumber = index + 2;
    worksheet.mergeCells(`A${rowNumber}:D${rowNumber}`);
    worksheet.getCell(`A${rowNumber}`).value = `• ${text}`;
  });

  worksheet.mergeCells("A8:D8");
  worksheet.getCell("A8").value = "Respuesta a la pregunta de investigación";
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
  worksheet.getCell("A12").value = "Estado de respuesta";
  worksheet.getCell("B12").value =
    data.insights.answerability.status === "sufficient"
      ? "Evidencia suficiente"
      : "Evidencia insuficiente";
  worksheet.getCell("C12").value = "Usa evidencia parcial";
  worksheet.getCell("D12").value = data.insights.answerability
    .includesPartialEvidence
    ? "Sí"
    : "No";
  worksheet.getCell("A13").value = "Celdas citadas";
  worksheet.mergeCells("B13:D15");
  worksheet.getCell("B13").value = formattedCitations(
    data.insights.answerability.citations,
    data,
  );
  worksheet.getCell("A17").value = "Datos del proyecto";
  worksheet.mergeCells("A17:B17");
  worksheet.getCell("A17").font = { bold: true, color: { argb: "FFFFFFFF" } };
  worksheet.getCell("A17").fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF166534" },
  };
  worksheet.getRow(18).values = ["Dato", "Valor"];
  const metadataRows = [
    ["Nombre del proyecto", data.projectName],
    ["Pregunta de investigación", data.brief.researchQuestion],
    ["Competidores", data.competitors.map((item) => item.name).join("\n")],
    ["Fecha de lectura", readDateRange(data.cells)],
    ["Fecha de generación", formatBogotaDateTime(data.insights.generatedAt)],
  ];
  metadataRows.forEach((row) => worksheet.addRow(row));
  worksheet.getCell("A25").value = "Conteo por estado";
  worksheet.mergeCells("A25:B25");
  worksheet.getCell("A25").font = { bold: true, color: { argb: "FFFFFFFF" } };
  worksheet.getCell("A25").fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF166534" },
  };
  worksheet.getRow(26).values = ["Estado", "Cantidad"];
  const statusOrder: MatrixCell["status"][] = [
    "encontrado",
    "parcial",
    "no_encontrado",
    "evidencia_no_verificada",
  ];
  statusOrder.forEach((status, index) => {
    const row = worksheet.getRow(27 + index);
    row.values = [
      statusLabels[status],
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
): void {
  const worksheet = workbook.addWorksheet("Comparativo");
  const dimensions = data.brief.dimensions;
  const headers = [
    "Competidor",
    ...dimensions.map((dimension) => displayDimension(dimension, dimensions)),
    "Cobertura",
    "Fuentes",
  ];
  const legend = worksheet.addRow([
    "Leyenda",
    "Encontrado",
    "Parcial",
    "No encontrado",
    "Evidencia no verificada",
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
        cell ? comparativeCellContent(cell, dimensions[index]) : "",
      ),
      coverageLabel(found, partial, dimensions.length),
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
      cell.value = comparativeCellContent(cellData, dimension);
    });
  });
  worksheet.views = [{ state: "frozen", xSplit: 1, ySplit: 2 }];
}

function addInsightSheet(
  workbook: ExcelJS.Workbook,
  name: string,
  items: InsightItem[],
  data: ResearchExportData,
): void {
  addTableSheet(
    workbook,
    name,
    [
      "#",
      "Texto",
      "¿Usa evidencia parcial?",
      "Competidores",
      "Dimensiones",
      "Fuentes",
    ],
    insightRows(items, data),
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
): void {
  const worksheet = addTableSheet(
    workbook,
    "Detalle",
    ["Competidor", "Dimensión", "Estado", "Valor", "Evidencia", "URL fuente"],
    orderedMatrixCells(data).map((cell) => [
      data.competitors.find((item) => item.id === cell.competitorId)?.name ??
        "Competidor",
      displayDimension(cell.dimension, data.brief.dimensions),
      statusLabels[cell.status],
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
): void {
  addTableSheet(
    workbook,
    "Por validar",
    ["Competidor", "Dimensión", "Estado", "Páginas revisadas", "Acción sugerida"],
    data.manualReview.map((cell) => [
      data.competitors.find((item) => item.id === cell.competitorId)?.name ??
        "Competidor",
      displayDimension(cell.dimension, data.brief.dimensions),
      statusLabels[cell.status],
      pageUrls(cell),
      cell.status === "no_encontrado"
        ? "Buscar en otra página del sitio o validar con Comercial"
        : "Revisar la cita en la fuente",
    ]),
  );
}

export async function buildResearchWorkbook(
  data: ResearchExportData,
): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Radar de competencia";
  workbook.created = new Date(data.insights.generatedAt);
  workbook.modified = new Date(data.insights.generatedAt);

  addSummarySheet(workbook, data);
  addComparativeSheet(workbook, data);
  addInsightSheet(workbook, "Hallazgos", data.insights.findings, data);
  addInsightSheet(workbook, "Brechas", data.insights.gaps, data);
  addInsightSheet(workbook, "Oportunidades", data.insights.opportunities, data);
  addValidationSheet(workbook, data);
  addDetailSheet(workbook, data);

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}
