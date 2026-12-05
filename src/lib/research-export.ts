import type { Brief } from "@/lib/schemas";
import type { z } from "zod";
import {
  MatrixCellSchema,
  ProjectInsightsResponseSchema,
} from "@/lib/schemas";
import type { AppLocale } from "@/lib/language";
import { translate, type MessageKey } from "@/i18n/messages";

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

function statusLabels(locale: AppLocale): Record<MatrixCell["status"], string> {
  return {
    encontrado: translate(locale, "found"),
    parcial: translate(locale, "partial"),
    no_encontrado: translate(locale, "notFound"),
    evidencia_no_verificada: translate(locale, "unverifiedEvidence"),
  };
}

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

function markdownCellLinks(
  cell: MatrixCell,
  includeAll: boolean,
  locale: AppLocale,
): string {
  const pages = pagesForLinks(cell, includeAll);
  return pages.length > 0
    ? pages
        .map(
          (page) => `[${page.url}](<${page.url}>)`,
        )
        .join("<br>")
    : translate(locale, "noReviewedPages");
}

function csvField(value: string): string {
  const safeValue = /^[\t\r ]*[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${safeValue.replace(/"/g, '""')}"`;
}

function formatCitation(
  citation: { competitorId: string; dimension: string },
  data: ResearchExportData,
  locale: AppLocale,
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
    label: `${competitor?.name ?? translate(locale, "competitorFallback")} — ${citation.dimension}${
      cell ? ` (${statusLabels(locale)[cell.status]})` : ""
    }`,
    cell,
  };
}

function insightMarkdown(
  heading: MessageKey,
  items: Array<{
    text: string;
    citations: Array<{ competitorId: string; dimension: string }>;
    includesPartialEvidence: boolean;
  }>,
  data: ResearchExportData,
  locale: AppLocale,
): string[] {
  const lines = [`## ${translate(locale, heading)}`, ""];
  if (items.length === 0) {
    lines.push(`_${translate(locale, "markdownNoSupportedItems")}_`, "");
    return lines;
  }

  for (const item of items) {
    lines.push(`- ${item.text}`);
    if (item.includesPartialEvidence) {
      lines.push(
        `  - **${translate(locale, "markdownNote")}:** ${translate(locale, "markdownPartialNote")}`,
      );
    }
    lines.push(
      `  - **${translate(locale, "markdownCitedCells")}:** ${item.citations
        .map((citation) => {
          const formatted = formatCitation(citation, data, locale);
          const links = formatted.cell
            ? markdownCellLinks(formatted.cell, false, locale)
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

export function buildMarkdownExport(
  data: ResearchExportData,
  locale: AppLocale = "es",
): string {
  const statuses = statusLabels(locale);
  const lines = [
    `# ${translate(locale, "markdownTitle", { name: data.projectName })}`,
    "",
    `**${translate(locale, "markdownResearchQuestion")}:** ${data.brief.researchQuestion}`,
    `**${translate(locale, "markdownInsightsGenerated")}:** ${new Date(data.insights.generatedAt).toISOString()}`,
    "",
    `## ${translate(locale, "markdownMatrix")}`,
    "",
    `| ${translate(locale, "markdownCompetitor")} | ${translate(locale, "markdownDimension")} | ${translate(locale, "markdownStatus")} | ${translate(locale, "markdownValue")} | ${translate(locale, "markdownEvidence")} | ${translate(locale, "markdownReviewedSources")} | ${translate(locale, "markdownReadAt")} | ${translate(locale, "markdownReason")} |`,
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
      `| ${safeMarkdownCell(competitor?.name ?? translate(locale, "competitorFallback"))} | ${safeMarkdownCell(cell.dimension)} | ${statuses[cell.status]} | ${safeMarkdownCell(cell.value)} | ${evidence} | ${markdownCellLinks(cell, true, locale)} | ${new Date(cell.fetchedAt).toISOString()} | ${safeMarkdownCell(cell.validationReason ?? "")} |`,
    );
  }

  lines.push(
    "",
    `## ${translate(locale, "markdownAnswer")}`,
    "",
    `**${translate(locale, "markdownStatus")}:** ${data.insights.answerability.status === "sufficient" ? translate(locale, "markdownSufficient") : translate(locale, "markdownInsufficient")}`,
    "",
    data.insights.answerability.explanation,
  );
  if (data.insights.answerability.includesPartialEvidence) {
    lines.push(
      "",
      `**${translate(locale, "markdownNote")}:** ${translate(locale, "markdownPartialNote")}`,
    );
  }
  lines.push(
    "",
    `**${translate(locale, "markdownCitedCells")}:** ${data.insights.answerability.citations
      .map((citation) => {
        const formatted = formatCitation(citation, data, locale);
        const links = formatted.cell
          ? markdownCellLinks(formatted.cell, false, locale)
          : "";
        return links ? `${formatted.label}: ${links}` : formatted.label;
      })
      .join("; ")}`,
    "",
    ...insightMarkdown("findingsTitle", data.insights.findings, data, locale),
    ...insightMarkdown("gapsTitle", data.insights.gaps, data, locale),
    ...insightMarkdown("opportunitiesTitle", data.insights.opportunities, data, locale),
    `## ${translate(locale, "markdownManualReview")}`,
    "",
  );

  if (data.manualReview.length === 0) {
    lines.push(`${translate(locale, "markdownNoManualReview")}`, "");
  } else {
    for (const cell of data.manualReview) {
      const competitor = data.competitors.find(
        (item) => item.id === cell.competitorId,
      );
      lines.push(
        `- **${competitor?.name ?? translate(locale, "competitorFallback")} — ${cell.dimension}:** ${statuses[cell.status]}. ${safeMarkdownCell(cell.validationReason ?? "")} ${markdownCellLinks(cell, true, locale)}`,
      );
    }
    lines.push("");
  }

  return `${lines.join("\n")}\n`;
}

export function buildCsvExport(
  data: ResearchExportData,
  locale: AppLocale = "es",
): string {
  const statuses = statusLabels(locale);
  const rows: string[][] = [
    [
      translate(locale, "csvCompetitor"),
      translate(locale, "csvDimension"),
      translate(locale, "csvStatus"),
      translate(locale, "csvValue"),
      translate(locale, "csvEvidence"),
      translate(locale, "csvSourceUrl"),
    ],
  ];

  for (const cell of data.cells) {
    const competitor = data.competitors.find(
      (item) => item.id === cell.competitorId,
    );
    rows.push([
      competitor?.name ?? translate(locale, "competitorFallback"),
      cell.dimension,
      statuses[cell.status],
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
  locale: AppLocale = "es",
): string {
  let baseName = projectName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[.\s-]+|[.\s-]+$/g, "");

  if (!baseName || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(baseName)) {
    baseName = translate(locale, "filenameProjectFallback");
  }

  const datePart = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");

  return `${baseName}_${datePart}.${extension}`;
}
