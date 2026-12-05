import Firecrawl from "@mendable/firecrawl-js";
import {
  MapResearchResponseSchema,
  type Competitor,
} from "@/lib/schemas";
import {
  getBrief,
  getCompetitors,
  getIntakeSession,
  getProject,
  setCompetitorCanonicalWebsite,
} from "@/server/db";
import { ClaudeConfigurationError, proposeResearchPages } from "@/server/claude";
import {
  isSameDomain,
  normalizeMapUrl,
  normalizePublicWebUrl,
  resolvePublicWebsite,
} from "@/server/urls";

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
  _request: Request,
  { params }: RouteContext,
): Promise<Response> {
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

        if (pages.size === 0) {
          const baseDomains = [
            ...new Set(
              [website.hostname, canonicalWebsite.hostname].map((host) =>
                host.replace(/^www\./i, ""),
              ),
            ),
          ];
          const domainLabel = baseDomains.join(" y ");
          const error = result.links.length === 0
            ? "Firecrawl no devolvió URLs para este sitio."
            : rejectedAsInvalid === 0
              ? `Firecrawl devolvió ${result.links.length} URLs, pero ninguna pertenece a ${domainLabel} o sus subdominios; se descartaron por dominio.`
              : `Firecrawl devolvió ${result.links.length} URLs, pero ninguna pasó el filtro HTTP(S) de ${domainLabel} o sus subdominios (${rejectedByDomain} fuera del dominio y ${rejectedAsInvalid} inválidas).`;
          return {
            competitor,
            canonicalWebsite,
            pages: [],
            urls: [],
            mapUrlCount: result.links.length,
            acceptedUrlCount: 0,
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
          error: publicError(error, firecrawlApiKey),
        };
      }
    }),
  );

  const readyForClaude = mapped.filter((item) => item.urls.length > 0);
  if (readyForClaude.length === 0) {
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
      }),
    );
  }

  try {
    const proposals = await proposeResearchPages(
      brief,
      readyForClaude.map(({ competitor, canonicalWebsite, pages }) => ({
        competitorId: competitor.id,
        name: competitor.name,
        website: canonicalWebsite.toString(),
        pages,
      })),
    );
    const proposalsByCompetitor = new Map(
      proposals.map((proposal) => [proposal.competitorId, proposal.pages]),
    );

    return Response.json(
      MapResearchResponseSchema.parse({
        competitors: mapped.map((item) => ({
          competitorId: item.competitor.id,
          canonicalWebsite: item.canonicalWebsite.toString(),
          mapUrlCount: item.mapUrlCount,
          acceptedUrlCount: item.acceptedUrlCount,
          pages: proposalsByCompetitor.get(item.competitor.id) ?? [],
          error: item.error,
        })),
      }),
    );
  } catch (error) {
    if (error instanceof ClaudeConfigurationError) {
      return Response.json({ error: error.message }, { status: 503 });
    }

    console.error(
      "No se pudieron proponer páginas con Claude.",
      publicError(error, process.env.ANTHROPIC_API_KEY),
    );
    return Response.json(
      { error: "No se pudieron proponer páginas. Revisa la configuración e inténtalo de nuevo." },
      { status: 502 },
    );
  }
}
