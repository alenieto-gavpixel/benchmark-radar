import { z } from "zod";
import { getRequestRole } from "@/lib/auth";
import { PageReviewCandidateSchema } from "@/lib/schemas";
import { normalizeDimensionKey } from "@/lib/research-validation";
import {
  getBrief,
  getCompetitors,
  getIntakeSession,
  getPageReviews,
  getProject,
  savePageReviews,
} from "@/server/db";
import { isSameDomain, normalizePublicWebUrl } from "@/server/urls";

const RequestSchema = z.object({
  competitorId: z.string().uuid(),
  pages: z.array(PageReviewCandidateSchema).max(200),
});

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ projectId: string }> },
): Promise<Response> {
  if (!getRequestRole(request)) return Response.json({ error: "Inicia sesión para continuar." }, { status: 401 });
  const { projectId } = await params;
  if (!getProject(projectId)) return Response.json({ error: "No se encontró el proyecto." }, { status: 404 });
  const brief = getBrief(projectId);
  if (!brief || getIntakeSession(projectId)?.status !== "approved") {
    return Response.json({ error: "Aprueba el brief antes de revisar páginas." }, { status: 409 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "El cuerpo de la solicitud no es JSON válido." }, { status: 400 });
  }
  const parsed = RequestSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "La selección de páginas no es válida." }, { status: 400 });
  const competitor = getCompetitors(projectId).find((item) => item.id === parsed.data.competitorId);
  if (!competitor) return Response.json({ error: "El competidor no pertenece a este proyecto." }, { status: 400 });
  const website = normalizePublicWebUrl(competitor.website);
  const canonicalWebsite = competitor.canonicalWebsite ? normalizePublicWebUrl(competitor.canonicalWebsite) : website;
  const dimensions = new Set(brief.dimensions.map(normalizeDimensionKey));
  const seen = new Set<string>();
  for (const page of parsed.data.pages) {
    let url: URL;
    try {
      url = normalizePublicWebUrl(page.url);
    } catch {
      return Response.json({ error: "La URL de una página no es válida." }, { status: 400 });
    }
    if (!isSameDomain(url, website, canonicalWebsite) || seen.has(url.toString())) {
      return Response.json({ error: "Las páginas deben pertenecer al sitio y no estar repetidas." }, { status: 400 });
    }
    if (page.dimensions.some((dimension) => !dimensions.has(normalizeDimensionKey(dimension)))) {
      return Response.json({ error: "Una página tiene una dimensión que no existe en el brief." }, { status: 400 });
    }
    seen.add(url.toString());
  }
  const previous = getPageReviews(projectId).find((item) => item.competitorId === competitor.id);
  savePageReviews([{
    competitorId: competitor.id,
    pages: parsed.data.pages,
    mapUrlCount: previous?.mapUrlCount ?? null,
    acceptedUrlCount: previous?.acceptedUrlCount ?? null,
    error: previous?.error ?? null,
  }]);
  return Response.json({ saved: true });
}
