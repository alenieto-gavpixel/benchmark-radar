import Firecrawl from "@mendable/firecrawl-js";
import {
  ScrapeResearchRequestSchema,
  ScrapeResearchResponseSchema,
  type Competitor,
} from "@/lib/schemas";
import {
  disallowedPageReason,
  inspectPageQuality,
  normalizeDimensionKey,
} from "@/lib/research-validation";
import {
  getBrief,
  getCachedPage,
  getCompetitors,
  getIntakeSession,
  getProject,
  saveCachedPage,
} from "@/server/db";
import { isSameDomain, normalizePublicWebUrl } from "@/server/urls";
import { getRequestRole } from "@/lib/auth";
import { guestUsageErrorResponse, reserveGuestPageReads } from "@/server/guest-usage";

type RouteContext = { params: Promise<{ projectId: string }> };

function publicError(error: unknown, secret: string | undefined): string {
  const message = error instanceof Error ? error.message : "Error inesperado.";
  return (secret ? message.replaceAll(secret, "[redacted]") : message).slice(0, 300);
}

function getProperty(value: unknown, key: string): unknown {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

function isRateLimitError(error: unknown): boolean {
  const response = getProperty(error, "response");
  const status =
    getProperty(error, "status") ??
    getProperty(error, "statusCode") ??
    getProperty(response, "status");
  const message = error instanceof Error ? error.message : String(error);
  return (
    status === 429 ||
    /rate[\s_-]*limit|too many requests/i.test(message)
  );
}

function retryAfterMs(error: unknown): number | null {
  const headers = getProperty(getProperty(error, "response"), "headers");
  const headerValue =
    getProperty(headers, "retry-after") ??
    getProperty(headers, "Retry-After");
  if (typeof headerValue === "number" && Number.isFinite(headerValue)) {
    return Math.max(0, headerValue * 1000);
  }
  if (typeof headerValue === "string") {
    const seconds = Number(headerValue);
    if (Number.isFinite(seconds)) {
      return Math.max(0, seconds * 1000);
    }
    const date = Date.parse(headerValue);
    if (Number.isFinite(date)) {
      return Math.max(0, date - Date.now());
    }
  }

  const message = error instanceof Error ? error.message : String(error);
  const match = message.match(
    /retry[-\s]+after\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(ms|s|sec(?:onds?)?|m|min(?:utes?)?)?/i,
  );
  if (!match) {
    return null;
  }

  const amount = Number(match[1]);
  const unit = match[2]?.toLowerCase();
  const multiplier = unit === "ms"
    ? 1
    : unit?.startsWith("m")
      ? 60_000
      : 1000;
  return amount * multiplier;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function createFirecrawlRequestPacer(intervalMs: number): () => Promise<void> {
  let lastRequestAt = 0;
  return async () => {
    const waitMs = intervalMs - (Date.now() - lastRequestAt);
    if (waitMs > 0) {
      await delay(waitMs);
    }
    lastRequestAt = Date.now();
  };
}

async function scrapeWithRateLimitRetry<T>(
  scrape: () => Promise<T>,
  waitForRequest: () => Promise<void>,
): Promise<T> {
  const maxRetries = 3;
  const backoffBaseMs = 2000;

  for (let retry = 0; ; retry += 1) {
    await waitForRequest();
    try {
      return await scrape();
    } catch (error) {
      if (!isRateLimitError(error) || retry >= maxRetries) {
        throw error;
      }

      const exponentialDelay = backoffBaseMs * 2 ** retry;
      const providerDelay = retryAfterMs(error);
      await delay(
        Math.max(
          exponentialDelay,
          (providerDelay ?? 0) + retry * backoffBaseMs,
        ),
      );
    }
  }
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

  const brief = getBrief(projectId);
  if (getIntakeSession(projectId)?.status !== "approved" || !brief) {
    return Response.json(
      { error: "Aprueba el brief antes de leer páginas." },
      { status: 409 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "El cuerpo de la solicitud no es JSON válido." }, { status: 400 });
  }

  const parsed = ScrapeResearchRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "La selección de páginas no es válida." },
      { status: 400 },
    );
  }

  const competitors = getCompetitors(projectId);
  if (competitors.length < 3 || competitors.length > 4) {
    return Response.json(
      { error: "El proyecto debe tener entre 3 y 4 competidores." },
      { status: 409 },
    );
  }

  const competitorsById = new Map(
    competitors.map((competitor: Competitor) => [competitor.id, competitor]),
  );
  const dimensionsByName = new Map(
    brief.dimensions.map((dimension) => [normalizeDimensionKey(dimension), dimension]),
  );
  const normalizedPages: Array<{
    competitorId: string;
    url: string;
    dimensions: string[];
    blockedReason: string | null;
  }> = [];
  const seenPages = new Set<string>();

  for (const page of parsed.data.pages) {
    const competitor = competitorsById.get(page.competitorId);
    if (!competitor) {
      return Response.json(
        { error: "La selección incluye un competidor que no pertenece a este proyecto." },
        { status: 400 },
      );
    }

    let url: URL;
    let website: URL;
    let canonicalWebsite: URL;
    try {
      url = normalizePublicWebUrl(page.url);
      website = normalizePublicWebUrl(competitor.website);
      canonicalWebsite = competitor.canonicalWebsite
        ? normalizePublicWebUrl(competitor.canonicalWebsite)
        : website;
    } catch (error) {
      return Response.json(
        {
          error: error instanceof Error ? error.message : "La URL de una página no es válida.",
        },
        { status: 400 },
      );
    }

    if (!isSameDomain(url, website, canonicalWebsite)) {
      return Response.json(
        { error: "Todas las páginas deben pertenecer al mismo dominio del competidor." },
        { status: 400 },
      );
    }

    const normalizedUrl = url.toString();
    const pageKey = `${page.competitorId}\n${normalizedUrl}`;
    if (seenPages.has(pageKey)) {
      return Response.json(
        { error: "No se puede seleccionar dos veces la misma página." },
        { status: 400 },
      );
    }
    seenPages.add(pageKey);

    const dimensions = new Set<string>();
    for (const dimension of page.dimensions) {
      const canonical = dimensionsByName.get(normalizeDimensionKey(dimension));
      if (!canonical) {
        return Response.json(
          { error: "Una página tiene una dimensión que no existe en el brief." },
          { status: 400 },
        );
      }
      if (dimensions.has(canonical)) {
        return Response.json(
          { error: "Una página no puede repetir dimensiones." },
          { status: 400 },
        );
      }
      dimensions.add(canonical);
    }

    normalizedPages.push({
      competitorId: page.competitorId,
      url: normalizedUrl,
      dimensions: [...dimensions],
      blockedReason: disallowedPageReason({ url: normalizedUrl }),
    });
  }

  const apiKey = process.env.FIRECRAWL_API_KEY;
  const firecrawl = apiKey ? new Firecrawl({ apiKey }) : null;
  const waitForFirecrawlRequest = createFirecrawlRequestPacer(6500);
  const results = [];

  for (const page of normalizedPages) {
    let characterCount = 0;
    let fetchedAt: string | null = null;
    if (page.blockedReason) {
      const error = "Esta página pertenece a una sección de acceso, cuenta, legales o empleo.";
      console.warn("[firecrawl:scrape-quality]", {
        competitorId: page.competitorId,
        url: page.url,
        stop_reason: null,
        input_tokens: null,
        output_tokens: null,
        validation_failures: [page.blockedReason],
      });
      results.push({
        competitorId: page.competitorId,
        url: page.url,
        status: "ERROR" as const,
        cached: false,
        characterCount: 0,
        shortContent: false,
        cookieWall: false,
        fetchedAt: null,
        error,
      });
      continue;
    }
    try {
      const cachedPage = getCachedPage(page.competitorId, page.url);
      if (cachedPage && !parsed.data.refresh) {
        saveCachedPage({ ...cachedPage, dimensions: page.dimensions });
        const quality = inspectPageQuality(cachedPage.markdown);
        characterCount = quality.characterCount;
        results.push({
          competitorId: page.competitorId,
          url: page.url,
          status: "OK" as const,
          cached: true,
          characterCount,
          shortContent: quality.shortContent,
          cookieWall: quality.cookieWall,
          fetchedAt: cachedPage.fetchedAt,
          error: null,
        });
        console.info("[firecrawl:scrape]", {
          competitorId: page.competitorId,
          url: page.url,
          cached: true,
          status: "OK",
          character_count: characterCount,
          short_content: quality.shortContent,
          cookie_wall: quality.cookieWall,
          stop_reason: null,
          input_tokens: null,
          output_tokens: null,
          validation_failures: [],
        });
        continue;
      }

      if (!firecrawl || !apiKey) {
        throw new Error("Configura FIRECRAWL_API_KEY para leer esta página.");
      }

      if (role === "invitado") {
        reserveGuestPageReads(1);
      }
      const document = await scrapeWithRateLimitRetry(
        () => firecrawl.scrape(page.url, { formats: ["markdown"] }),
        waitForFirecrawlRequest,
      );
      if (typeof document.markdown !== "string") {
        throw new Error("Firecrawl no devolvió contenido markdown para esta página.");
      }

      fetchedAt = new Date().toISOString();
      const quality = inspectPageQuality(document.markdown);
      characterCount = quality.characterCount;
      saveCachedPage({
        competitorId: page.competitorId,
        url: page.url,
        markdown: document.markdown,
        fetchedAt,
        dimensions: page.dimensions,
      });
      results.push({
        competitorId: page.competitorId,
        url: page.url,
        status: "OK" as const,
        cached: false,
        characterCount,
        shortContent: quality.shortContent,
        cookieWall: quality.cookieWall,
        fetchedAt,
        error: null,
      });
      console.info("[firecrawl:scrape]", {
        competitorId: page.competitorId,
        url: page.url,
        cached: false,
        status: "OK",
        character_count: characterCount,
        short_content: quality.shortContent,
        cookie_wall: quality.cookieWall,
        stop_reason: null,
        input_tokens: null,
        output_tokens: null,
        validation_failures: [],
      });
    } catch (error) {
      const usageResponse = guestUsageErrorResponse(error);
      if (usageResponse) return usageResponse;
      const message = publicError(error, apiKey);
      console.error("[firecrawl:scrape]", {
        competitorId: page.competitorId,
        url: page.url,
        cached: false,
        status: "ERROR",
        character_count: characterCount,
        stop_reason: null,
        input_tokens: null,
        output_tokens: null,
        error: message,
        validation_failures: [message],
      });
      results.push({
        competitorId: page.competitorId,
        url: page.url,
        status: "ERROR" as const,
        cached: false,
        characterCount,
        shortContent: characterCount < 500,
        cookieWall: false,
        fetchedAt,
        error: message,
      });
    }
  }

  return Response.json(
    ScrapeResearchResponseSchema.parse({ results }),
  );
}
