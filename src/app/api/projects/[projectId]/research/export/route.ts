import { getInsights, getProject } from "@/server/db";
import { buildResearchWorkbook } from "@/server/research-excel";
import {
  buildResearchDataset,
  includesPartialEvidence,
} from "@/server/research-dataset";
import type { ResearchExportData } from "@/lib/research-export";
import { AppLocaleSchema } from "@/lib/language";

type RouteContext = { params: Promise<{ projectId: string }> };

export async function GET(
  request: Request,
  { params }: RouteContext,
): Promise<Response> {
  const { projectId } = await params;
  const requestedLocale =
    new URL(request.url).searchParams.get("locale") ?? "es";
  const parsedLocale = AppLocaleSchema.safeParse(requestedLocale);
  if (!parsedLocale.success) {
    return Response.json({ error: "El idioma de exportación no es válido." }, { status: 400 });
  }
  const locale = parsedLocale.data;
  const project = getProject(projectId);
  if (!project) {
    return Response.json({ error: "No se encontró el proyecto." }, { status: 404 });
  }

  const dataset = buildResearchDataset(projectId);
  if (!dataset) {
    return Response.json(
      { error: "Aprueba el brief antes de exportar." },
      { status: 409 },
    );
  }

  const saved = getInsights(projectId);
  if (!saved || saved.inputHash !== dataset.inputHash) {
    return Response.json(
      { error: "Genera insights actuales antes de exportar." },
      { status: 409 },
    );
  }

  const insights: NonNullable<
    ResearchExportData["insights"]
  > = {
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
  };
  const exportData: ResearchExportData = {
    projectName: project.name,
    brief: dataset.brief,
    competitors: dataset.competitors.map(({ id, name }) => ({ id, name })),
    cells: dataset.matrixCells,
    insights,
    manualReview: dataset.matrixCells.filter(
      (cell) =>
        cell.status === "no_encontrado" ||
        cell.status === "evidencia_no_verificada",
    ),
  };

  try {
    const workbook = await buildResearchWorkbook(exportData, locale);
    const body = new ArrayBuffer(workbook.byteLength);
    new Uint8Array(body).set(workbook);
    return new Response(body, {
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("No se pudo generar el archivo Excel.", error);
    return Response.json(
      { error: "No se pudo generar el archivo Excel." },
      { status: 500 },
    );
  }
}
