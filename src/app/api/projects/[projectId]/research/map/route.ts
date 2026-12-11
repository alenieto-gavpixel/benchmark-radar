import Firecrawl from "@mendable/firecrawl-js";
import {
  MapResearchResponseSchema,
  type Competitor,
} from "@/lib/schemas";
import {
  getBrief,
  getCompetitors,
  getCachedPages,
  getIntakeSession,
  getProject,
  getPageReviews,
  savePageReviews,
  setCompetitorCanonicalWebsite,
} from "@/server/db";
import { ClaudeConfigurationError, proposeResearchPages } from "@/server/claude";
import {
  isSameDomain,
  normalizeMapUrl,
  normalizePublicWebUrl,
  resolvePublicWebsite,
} from "@/server/urls";
import { filterEligiblePages } from "@/lib/research-validation";
import { getRequestRole } from "@/lib/auth";
import { guestUsageErrorResponse, reserveGuestAiCall } from "@/server/guest-usage";

type RouteContext = { params: Promise<{ projectId: string }> };

function publicError(error: unknown, secret: string | undefined): string {
  const message = error instanceof Error ? error.message : "Error inesperado.";
  return (secret ? message.replaceAll(secret, "[redacted]") : message).slice(0, 300);
}

function approvedBrief(projectId: string) {
  const session = getIntakeSession(projectId);
  const brief = getBrief(projectId);
  return session?.status === "approved" ? brief : null;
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
      { error: "Aprueba el brief antes de mapear competidores." },
      { status: 409 },
    );
  }

  const competitors = getCompetitors(projectId);
  if (competitors.length < 3 || competitors.length > 4) {
    return Response.json(
      { error: "Guarda entre 3 y 4 competidores antes de mapear sus sitios." },
      { status: 409 },
    );
  }

  const firecrawlApiKey = process.env.FIRECRAWL_API_KEY;
  if (!firecrawlApiKey) {
    return Response.json(
      { error: "Configura FIRECRAWL_API_KEY para mapear los sitios." },
      { status: 503 },
    );
  }
  if (!process.env.ANTHROPIC_API_KEY || !process.env.ANTHROPIC_MODEL) {
    return Response.json(
      { error: "Configura ANTHROPIC_API_KEY y ANTHROPIC_MODEL para proponer páginas." },
      { status: 503 },
    );
  }

  const firecrawl = new Firecrawl({ apiKey: firecrawlApiKey });
  const mapped = await Promise.all(
    competitors.map(async (competitor: Competitor) => {
      const website = normalizePublicWebUrl(competitor.website);
      let canonicalWebsite = website;
      try {
        canonicalWebsite = await resolvePublicWebsite(website.toString());
        setCompetitorCanonicalWebsite(competitor.id, canonicalWebsite.toString());
        const result = await firecrawl.map(canonicalWebsite.toString(), {
          limit: 150,
          includeSubdomains: true,
          sitemap: "include",
        });
        const pages = new Map<
          string,
          { url: string; title?: string; description?: string }
        >();
        let rejectedByDomain = 0;
        let rejectedAsInvalid = 0;
        for (const link of result.links) {
          try {
            const url = normalizeMapUrl(link.url, canonicalWebsite);
            if (isSameDomain(url, website, canonicalWebsite)) {
              const normalizedUrl = url.toString();
              if (!pages.has(normalizedUrl)) {
                pages.set(normalizedUrl, {
                  url: normalizedUrl,
                  ...(link.title ? { title: link.title.slice(0, 200) } : {}),
                  ...(link.description
                    ? { description: link.description.slice(0, 300) }
                    : {}),
                });
              }
            } else {
              rejectedByDomain += 1;
            }
          } catch {
            rejectedAsInvalid += 1;
          }
          if (pages.size === 150) {
            break;
          }
        }

        const quality = filterEligiblePages([...pages.values()]);
        if (quality.rejected.length > 0) {
          console.info("[firecrawl:map-quality]", {
            competitorId: competitor.id,
            rejected_count: quality.rejected.length,
            validation_failures: quality.rejected.map(
              ({ page, reason }) => `${page.url}: ${reason}`,
            ),
          });
        }
        pages.clear();
        for (const page of quality.accepted) {
          pages.set(page.url, page);
        }

        if (pages.size === 0) {
          const qualityError = quality.rejected.length > 0
            ? `Se descartaron ${quality.rejected.length} URLs de acceso, cuenta, legales o empleo; no quedan páginas aptas.`
            : null;
          const baseDomains = [
            ...new Set(
              [website.hostname, canonicalWebsite.hostname].map((host) =>
                host.replace(/^www\./i, ""),
              ),
            ),
          ];
          const domainLabel = baseDomains.join(" y ");
          const error = qualityError ??
            (result.links.length === 0
            ? "Firecrawl no devolvió URLs para este sitio."
            : rejectedAsInvalid === 0
              ? `Firecrawl devolvió ${result.links.length} URLs, pero ninguna pertenece a ${domainLabel} o sus subdominios; se descartaron por dominio.`
              : `Firecrawl devolvió ${result.links.length} URLs, pero ninguna pasó el filtro HTTP(S) de ${domainLabel} o sus subdominios (${rejectedByDomain} fuera del dominio y ${rejectedAsInvalid} inválidas).`);
          return {
            competitor,
            canonicalWebsite,
            pages: [],
            urls: [],
            mapUrlCount: result.links.length,
            acceptedUrlCount: 0,
            domainRejectedCount: rejectedByDomain,
            invalidRejectedCount: rejectedAsInvalid,
            qualityRejectedCount: quality.rejected.length,
            mapFailed: false,
            error,
          };
        }
        return {
          competitor,
          canonicalWebsite,
          website,
          pages: [...pages.values()],
          urls: [...pages.keys()],
          mapUrlCount: result.links.length,
          acceptedUrlCount: pages.size,
          domainRejectedCount: rejectedByDomain,
          invalidRejectedCount: rejectedAsInvalid,
          qualityRejectedCount: quality.rejected.length,
          mapFailed: false,
          error: null,
        };
      } catch (error) {
        return {
          competitor,
          canonicalWebsite,
          pages: [],
          urls: [],
          mapUrlCount: 0,
          acceptedUrlCount: 0,
          domainRejectedCount: 0,
          invalidRejectedCount: 0,
          qualityRejectedCount: 0,
          mapFailed: true,
          error: publicError(error, firecrawlApiKey),
        };
      }
    }),
  );
  console.info("[firecrawl:map]", {
    competitors: mapped.map((item) => ({
      competitorId: item.competitor.id,
      stop_reason: null,
      input_tokens: null,
      output_tokens: null,
      received_count: item.mapUrlCount,
      accepted_count: item.acceptedUrlCount,
      error: item.error,
      validation_failures: item.error ? [item.error] : [],
    })),
  });

  const readyForClaude = mapped.filter((item) => item.urls.length > 0);
  function logDiagnostics(proposals: Awaited<ReturnType<typeof proposeResearchPages>>, aiFailed = false) {
    const proposedById = new Map(proposals.map((proposal) => [proposal.competitorId, proposal]));
    console.info("[research:page-diagnostics]", {
      competitors: mapped.map((item) => {
        const proposal = proposedById.get(item.competitor.id);
        return {
          competitorId: item.competitor.id,
          map_received: item.mapUrlCount,
          map_failed: item.mapFailed,
          rejected_domain: item.domainRejectedCount,
          rejected_invalid: item.invalidRejectedCount,
          rejected_quality: item.qualityRejectedCount,
          ai_received: proposal?.receivedCount ?? null,
          ai_valid: proposal?.pages.length ?? null,
          ai_failed: aiFailed && item.urls.length > 0,
        };
      }),
    });
  }
  function saveResults(proposals: Awaited<ReturnType<typeof proposeResearchPages>>) {
    const previous = new Map(getPageReviews(projectId).map((review) => [review.competitorId, review]));
    const cached = getCachedPages(projectId);
    const proposedById = new Map(proposals.map((proposal) => [proposal.competitorId, proposal]));
    const reviews = mapped.map((item) => {
      const old = previous.get(item.competitor.id);
      const proposal = proposedById.get(item.competitor.id);
      const pages = new Map(
        (old?.pages ?? cached.filter((page) => page.competitorId === item.competitor.id)
          .map((page) => ({ url: page.url, dimensions: page.dimensions, selected: false, source: "Guardada" as const })))
          .map((page) => [page.url, page]),
      );
      for (const page of proposal?.pages ?? []) {
        if (!pages.has(page.url) || (!old && pages.get(page.url)?.source === "Guardada")) {
          pages.set(page.url, { ...page, selected: true, source: "Claude" });
        }
      }
      const error = item.error ?? (proposal?.issues.join(" ") || null);
      return {
        competitorId: item.competitor.id,
        pages: [...pages.values()],
        mapUrlCount: item.mapUrlCount,
        acceptedUrlCount: item.acceptedUrlCount,
        error,
      };
    });
    logDiagnostics(proposals);
    savePageReviews(reviews);
    return reviews;
  }
  if (readyForClaude.length === 0) {
    let pageReviews;
    try {
      pageReviews = saveResults([]);
    } catch (error) {
      console.error("[research:page-review] save failed", error);
      return Response.json({ error: "No se pudo guardar la selección de páginas. Inténtalo de nuevo." }, { status: 500 });
    }
    return Response.json(
      MapResearchResponseSchema.parse({
        competitors: mapped.map((item) => ({
          competitorId: item.competitor.id,
          canonicalWebsite: item.canonicalWebsite.toString(),
          mapUrlCount: item.mapUrlCount,
          acceptedUrlCount: item.acceptedUrlCount,
          pages: [],
          error: item.error,
        })),
        pageReviews,
      }),
    );
  }

  let proposals;
  try {
    proposals = await proposeResearchPages(
      brief,
      readyForClaude.map(({ competitor, canonicalWebsite, pages }) => ({
        competitorId: competitor.id,
        name: competitor.name,
        website: canonicalWebsite.toString(),
        pages,
      })),
      role === "invitado" ? reserveGuestAiCall : undefined,
    );
  } catch (error) {
    logDiagnostics([], true);
    const usageResponse = guestUsageErrorResponse(error);
    if (usageResponse) return usageResponse;
    if (error instanceof ClaudeConfigurationError) {
      console.error("[claude:page-proposals] unavailable", {
        stop_reason: null,
        input_tokens: null,
        output_tokens: null,
        parse_error: error.message,
        validation_failures: [error.message],
      });
      return Response.json({ error: error.message }, { status: 503 });
    }

    const message = publicError(error, process.env.ANTHROPIC_API_KEY);
    console.error("[claude:page-proposals] request failed", {
      stop_reason: null,
      input_tokens: null,
      output_tokens: null,
      parse_error: message,
      validation_failures: [message],
    });
    return Response.json(
      { error: "No se pudieron proponer páginas. Revisa la configuración e inténtalo de nuevo." },
      { status: 502 },
    );
  }
  const proposalsByCompetitor = new Map(
    proposals.map((proposal) => [proposal.competitorId, proposal]),
  );
  let pageReviews;
  try {
    pageReviews = saveResults(proposals);
  } catch (error) {
    console.error("[research:page-review] save failed", error);
    return Response.json({ error: "No se pudo guardar la selección de páginas. Inténtalo de nuevo." }, { status: 500 });
  }
  return Response.json(
    MapResearchResponseSchema.parse({
      competitors: mapped.map((item) => ({
        competitorId: item.competitor.id,
        canonicalWebsite: item.canonicalWebsite.toString(),
        mapUrlCount: item.mapUrlCount,
        acceptedUrlCount: item.acceptedUrlCount,
        pages: proposalsByCompetitor.get(item.competitor.id)?.pages ?? [],
        error: item.error ?? (proposalsByCompetitor.get(item.competitor.id)?.issues.join(" ") || null),
      })),
      pageReviews,
    }),
  );
}
