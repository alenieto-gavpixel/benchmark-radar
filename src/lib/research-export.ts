import type { Brief } from "@/lib/schemas";
import type { z } from "zod";
import {
  MatrixCellSchema,
  ProjectInsightsResponseSchema,
} from "@/lib/schemas";

type MatrixCell = z.infer<typeof MatrixCellSchema>;
type ProjectInsights = NonNullable<
  z.infer<typeof ProjectInsightsResponseSchema>["insights"]
>;

export type ResearchExportData = {
  projectName: string;
  brief: Brief;
  competitors: Array<{ id: string; name: string }>;
  cells: MatrixCell[];
  insights: ProjectInsights;
  manualReview: MatrixCell[];
};

const statusLabels: Record<MatrixCell["status"], string> = {
  encontrado: "Encontrado",
  parcial: "Parcial",
  no_encontrado: "No encontrado",
  evidencia_no_verificada: "Evidencia no verificada",
};

function safeMarkdownCell(value: string): string {
  return value.replace(/\r?\n/g, "<br>").replace(/\|/g, "\\|");
}

function pagesForLinks(cell: MatrixCell, includeAll: boolean) {
  if (!includeAll && cell.sourceUrl && cell.status !== "no_encontrado") {
    return cell.reviewedPages.filter((page) => page.url === cell.sourceUrl);
  }
  return cell.reviewedPages;
}

export function matrixSourceUrl(cell: MatrixCell): string {
  return (
    cell.sourceUrl ??
    cell.reviewedPages.map((page) => page.url).join("\n")
  );
}

function markdownCellLinks(cell: MatrixCell, includeAll: boolean): string {
  const pages = pagesForLinks(cell, includeAll);
  return pages.length > 0
    ? pages
        .map(
          (page) => `[${page.url}](<${page.url}>)`,
        )
        .join("<br>")
    : "Sin páginas revisadas";
}

function csvField(value: string): string {
  const safeValue = /^[\t\r ]*[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${safeValue.replace(/"/g, '""')}"`;
}

function formatCitation(
  citation: { competitorId: string; dimension: string },
  data: ResearchExportData,
): { label: string; cell: MatrixCell | undefined } {
  const competitor = data.competitors.find(
    (item) => item.id === citation.competitorId,
  );
  const cell = data.cells.find(
    (item) =>
      item.competitorId === citation.competitorId &&
      item.dimension === citation.dimension,
  );
  return {
    label: `${competitor?.name ?? "Competidor"} — ${citation.dimension}${
      cell ? ` (${statusLabels[cell.status]})` : ""
    }`,
    cell,
  };
}

function insightMarkdown(
  heading: string,
  items: Array<{
    text: string;
    citations: Array<{ competitorId: string; dimension: string }>;
    includesPartialEvidence: boolean;
  }>,
  data: ResearchExportData,
): string[] {
  const lines = [`## ${heading}`, ""];
  if (items.length === 0) {
    lines.push("_Sin elementos respaldados por la matriz._", "");
    return lines;
  }

  for (const item of items) {
    lines.push(`- ${item.text}`);
    if (item.includesPartialEvidence) {
      lines.push("  - **Nota:** Este punto se basa en una o más celdas Parcial.");
    }
    lines.push(
      `  - **Celdas citadas:** ${item.citations
        .map((citation) => {
          const formatted = formatCitation(citation, data);
          const links = formatted.cell
            ? markdownCellLinks(formatted.cell, false)
            : "";
          return links
            ? `${formatted.label}: ${links}`
            : formatted.label;
        })
        .join("; ")}`,
      "",
    );
  }
  return lines;
}

export function buildMarkdownExport(data: ResearchExportData): string {
  const lines = [
    `# Radar de competencia: ${data.projectName}`,
    "",
    `**Pregunta de investigación:** ${data.brief.researchQuestion}`,
    `**Insights generados:** ${new Date(data.insights.generatedAt).toISOString()}`,
    "",
    "## Matriz",
    "",
    "| Competidor | Dimensión | Estado | Valor | Evidencia | Fuente(s) revisadas | Leído | Motivo |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
  ];

  for (const cell of data.cells) {
    const competitor = data.competitors.find(
      (item) => item.id === cell.competitorId,
    );
    const evidence = cell.evidence
      ? `“${safeMarkdownCell(cell.evidence)}”`
      : "";
    lines.push(
      `| ${safeMarkdownCell(competitor?.name ?? "Competidor")} | ${safeMarkdownCell(cell.dimension)} | ${statusLabels[cell.status]} | ${safeMarkdownCell(cell.value)} | ${evidence} | ${markdownCellLinks(cell, true)} | ${new Date(cell.fetchedAt).toISOString()} | ${safeMarkdownCell(cell.validationReason ?? "")} |`,
    );
  }

  lines.push(
    "",
    "## Respuesta a la pregunta",
    "",
    `**Estado:** ${data.insights.answerability.status === "sufficient" ? "Evidencia suficiente" : "Evidencia insuficiente"}`,
    "",
    data.insights.answerability.explanation,
  );
  if (data.insights.answerability.includesPartialEvidence) {
    lines.push("", "**Nota:** La respuesta se basa en una o más celdas Parcial.");
  }
  lines.push(
    "",
    `**Celdas citadas:** ${data.insights.answerability.citations
      .map((citation) => {
        const formatted = formatCitation(citation, data);
        const links = formatted.cell
          ? markdownCellLinks(formatted.cell, false)
          : "";
        return links ? `${formatted.label}: ${links}` : formatted.label;
      })
      .join("; ")}`,
    "",
    ...insightMarkdown("Hallazgos", data.insights.findings, data),
    ...insightMarkdown("Brechas", data.insights.gaps, data),
    ...insightMarkdown("Oportunidades", data.insights.opportunities, data),
    "## Validación manual",
    "",
  );

  if (data.manualReview.length === 0) {
    lines.push("No hay celdas pendientes de validación manual.", "");
  } else {
    for (const cell of data.manualReview) {
      const competitor = data.competitors.find(
        (item) => item.id === cell.competitorId,
      );
      lines.push(
        `- **${competitor?.name ?? "Competidor"} — ${cell.dimension}:** ${statusLabels[cell.status]}. ${safeMarkdownCell(cell.validationReason ?? "")} ${markdownCellLinks(cell, true)}`,
      );
    }
    lines.push("");
  }

  return `${lines.join("\n")}\n`;
}

export function buildCsvExport(data: ResearchExportData): string {
  const rows: string[][] = [
    [
      "Competidor",
      "Dimensión",
      "Estado",
      "Valor",
      "Evidencia",
      "URL fuente",
    ],
  ];

  for (const cell of data.cells) {
    const competitor = data.competitors.find(
      (item) => item.id === cell.competitorId,
    );
    rows.push([
      competitor?.name ?? "Competidor",
      cell.dimension,
      statusLabels[cell.status],
      cell.value,
      cell.evidence ?? "",
      matrixSourceUrl(cell),
    ]);
  }

  return `\uFEFF${rows.map((row) => row.map(csvField).join(",")).join("\r\n")}\r\n`;
}

export function buildResearchExportFilename(
  projectName: string,
  extension: "md" | "csv" | "xlsx",
  date = new Date(),
): string {
  let baseName = projectName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[.\s-]+|[.\s-]+$/g, "");

  if (!baseName || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(baseName)) {
    baseName = "Proyecto";
  }

  const datePart = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");

  return `${baseName}_${datePart}.${extension}`;
}
