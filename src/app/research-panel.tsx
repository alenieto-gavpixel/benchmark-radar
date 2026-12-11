"use client";

import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { useI18n } from "@/i18n/provider";
import { translate, translateServerMessage } from "@/i18n/messages";
import { prepareCompetitorsForMap } from "@/lib/competitor-draft";
import {
  getResearchLanguage,
  researchLanguageDisplayName,
  type AppLocale,
} from "@/lib/language";
import {
  ApiErrorSchema,
  AuthUsageResponseSchema,
  CompetitorSuggestionsResponseSchema,
  CompetitorsResponseSchema,
  MapResearchResponseSchema,
  MatrixCellSchema,
  MatrixResponseSchema,
  ProjectInsightsResponseSchema,
  ScrapeResearchResponseSchema,
  type Brief,
  type CachedPageSchema,
  type CompetitorInput,
  type MapCompetitorResultSchema,
  type PageReviewSchema,
  type ScrapePageResultSchema,
  type SuggestedCompetitorSchema,
} from "@/lib/schemas";
import {
  buildCsvExport,
  buildMarkdownExport,
  buildResearchExportFilename,
} from "@/lib/research-export";
import {
  disallowedPageReason,
  normalizeDimensionKey,
} from "@/lib/research-validation";

type CachedPage = z.infer<typeof CachedPageSchema>;
type MapCompetitorResult = z.infer<typeof MapCompetitorResultSchema>;
type ScrapePageResult = z.infer<typeof ScrapePageResultSchema>;
type MatrixCell = z.infer<typeof MatrixCellSchema>;
type ProjectInsightsResponse = z.infer<typeof ProjectInsightsResponseSchema>;
type SuggestedCompetitor = z.infer<typeof SuggestedCompetitorSchema>;
type PageReview = z.infer<typeof PageReviewSchema>;
type DiscardedSuggestion = z.infer<typeof CompetitorSuggestionsResponseSchema>["discardedDetails"][number];
const discardReasonKeys: Record<DiscardedSuggestion["reason"], import("@/i18n/messages").MessageKey> = {
  invalid_name: "discardInvalidName",
  invalid_website: "discardInvalidWebsite",
  invalid_source: "discardInvalidSource",
  source_not_found: "discardSourceNotFound",
  duplicate: "discardDuplicate",
  limit: "discardLimit",
  website_dns: "discardWebsiteDns",
  website_timeout: "discardWebsiteTimeout",
  website_unsafe: "discardWebsiteUnsafe",
  website_not_found: "discardWebsiteNotFound",
  website_server_error: "discardWebsiteServerError",
  website_redirect: "discardWebsiteRedirect",
  website_unreachable: "discardWebsiteUnreachable",
};
type ScrapePageRequest = {
  competitorId: string;
  url: string;
  dimensions: string[];
};
type Candidate = {
  url: string;
  dimensions: string[];
  selected: boolean;
  source: "Claude" | "Manual" | "Guardada";
};
type ReviewCompetitor = {
  competitorId: string;
  name: string;
  website: string;
  canonicalWebsite: string;
  mapUrlCount: number | null;
  acceptedUrlCount: number | null;
  pages: Candidate[];
  error: string | null;
};

async function apiRequest<TSchema extends z.ZodType>(
  url: string,
  schema: TSchema,
  init?: RequestInit,
  locale: AppLocale = "es",
): Promise<z.infer<TSchema>> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } finally {
    if (init?.method === "POST" && (/\/research\/(map|scrape|extract|insights)$/.test(url) || /\/competitors\/suggest$/.test(url))) {
      window.dispatchEvent(new Event("guest-usage-changed"));
    }
  }
  let payload: unknown;

  try {
    payload = await response.json();
  } catch {
    throw new Error(translate(locale, "invalidServerResponse"));
  }

  if (!response.ok) {
    const parsedError = ApiErrorSchema.safeParse(payload);
    throw new Error(
      parsedError.success
        ? translateServerMessage(locale, parsedError.data.error)
        : translate(locale, "requestFailed"),
    );
  }

  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    throw new Error(translate(locale, "invalidServerResponse"));
  }
  return parsed.data;
}

function isSameDomain(candidate: URL, website: URL): boolean {
  const comparable = (hostname: string) => hostname.toLowerCase().replace(/^www\./, "");
  const candidateHost = comparable(candidate.hostname);
  const websiteHost = comparable(website.hostname);
  return candidateHost === websiteHost || candidateHost.endsWith(`.${websiteHost}`);
}

function errorText(cause: unknown, fallback: string): string {
  return cause instanceof Error ? cause.message : fallback;
}

function sameCompetitor(a: { name: string; website: string }, b: { name: string; website: string }): boolean {
  if (a.name.trim() && a.name.trim().toLocaleLowerCase() === b.name.trim().toLocaleLowerCase()) return true;
  try {
    const host = (value: string) => new URL(value).hostname.toLowerCase().replace(/^www\./, "");
    return host(a.website) === host(b.website);
  } catch {
    return false;
  }
}

function seededReview(
  competitors: Array<{
    id: string;
    name: string;
    website: string;
    canonicalWebsite: string | null;
  }>,
  cachedPages: CachedPage[],
  brief: Brief,
  savedReviews: PageReview[] = [],
): ReviewCompetitor[] {
  return competitors.map((competitor) => {
    const saved = savedReviews.find((review) => review.competitorId === competitor.id);
    return {
    competitorId: competitor.id,
    name: competitor.name,
    website: competitor.website,
    canonicalWebsite: competitor.canonicalWebsite ?? competitor.website,
    mapUrlCount: saved?.mapUrlCount ?? null,
    acceptedUrlCount: saved?.acceptedUrlCount ?? null,
    pages: (saved?.pages ?? cachedPages
      .filter((page) => page.competitorId === competitor.id)
      .map((page) => ({
        url: page.url,
        dimensions: page.dimensions,
        selected: false,
        source: "Guardada" as const,
      }))).map((page) => {
        const dimensions = page.dimensions.filter((dimension) => brief.dimensions.includes(dimension));
        return { ...page, dimensions, selected: page.selected && dimensions.length > 0 };
      }),
    error: saved?.error ?? null,
    };
  });
}

function isMainPage(page: string, entry: ReviewCompetitor): boolean {
  const key = (value: string) => {
    const url = new URL(value);
    return `${url.hostname.toLowerCase().replace(/^www\./, "")}:${url.port}${url.pathname.replace(/\/+$/, "")}${url.search}`;
  };
  try {
    return key(page) === key(entry.website) || key(page) === key(entry.canonicalWebsite);
  } catch {
    return false;
  }
}

function pageTitle(url: string, locale: AppLocale): string {
  const segment = new URL(url).pathname.split("/").filter(Boolean).pop() ?? "";
  const labels: Record<string, [string, string]> = {
    pricing: ["Precios", "Pricing"], prices: ["Precios", "Pricing"], precios: ["Precios", "Pricing"],
    plans: ["Planes", "Plans"], planes: ["Planes", "Plans"],
    features: ["Funcionalidades", "Features"], funcionalidades: ["Funcionalidades", "Features"],
    product: ["Producto", "Product"], producto: ["Producto", "Product"],
  };
  if (labels[segment.toLowerCase()]) return labels[segment.toLowerCase()][locale === "es" ? 0 : 1];
  let decoded = segment;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    decoded = segment;
  }
  const title = decoded.replace(/[-_]+/g, " ").trim();
  return title ? title[0].toLocaleUpperCase(locale) + title.slice(1) : new URL(url).hostname;
}

function CandidateCard({
  entry,
  brief,
  cachedPages,
  disabled,
  onToggle,
  onRemove,
  onAddDimension,
}: {
  entry: ReviewCompetitor;
  brief: Brief;
  cachedPages: CachedPage[];
  disabled: boolean;
  onToggle: (url: string) => Promise<boolean>;
  onRemove: (url: string) => Promise<boolean>;
  onAddDimension: (url: string, dimension: string) => Promise<boolean>;
}) {
  const { locale, t } = useI18n();
  const [dimensionByUrl, setDimensionByUrl] = useState<Record<string, string>>({});
  const [manualUrl, setManualUrl] = useState("");
  const [manualDimension, setManualDimension] = useState(brief.dimensions[0] ?? "");
  const [formError, setFormError] = useState("");

  async function addManualPage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError("");

    let url: URL;
    let website: URL;
    let canonicalWebsite: URL;
    try {
      url = new URL(manualUrl);
      website = new URL(entry.website);
      canonicalWebsite = new URL(entry.canonicalWebsite);
    } catch {
      setFormError(t("invalidFullUrl"));
      return;
    }

    url.hash = "";
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username.length > 0 ||
      url.password.length > 0 ||
      (!isSameDomain(url, website) && !isSameDomain(url, canonicalWebsite))
    ) {
      setFormError(t("manualUrlDomainError"));
      return;
    }
    if (disallowedPageReason({ url: url.toString() })) {
      setFormError(t("disallowedPageUrl"));
      return;
    }
    if (entry.pages.some((page) => page.url === url.toString())) {
      setFormError(t("pageAlreadySelected"));
      return;
    }

    if (await onAddDimension(url.toString(), manualDimension)) setManualUrl("");
  }

  return (
    <section className="rounded-2xl border border-zinc-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h4 className="font-semibold text-zinc-950">{entry.name}</h4>
          <p className="mt-1 break-all text-xs text-zinc-500">{new URL(entry.website).hostname}</p>
        </div>
      </div>

      {entry.error && (
        <p role="alert" className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {t("proposalError", {
            error: translateServerMessage(locale, entry.error),
          })}
        </p>
      )}
      {entry.mapUrlCount !== null && (
        <p className="mt-3 text-xs text-zinc-600">
          {t("mapStats", {
            received: entry.mapUrlCount,
            accepted: entry.acceptedUrlCount ?? "0",
          })}
        </p>
      )}
      {entry.mapUrlCount === null && (
        <p className="mt-3 text-xs text-zinc-600">{t("noSavedPageProposals")}</p>
      )}

      <ul className="mt-4 space-y-3">
        {entry.pages.map((page) => {
          const cachedPage = cachedPages.find(
            (cached) =>
              cached.competitorId === entry.competitorId && cached.url === page.url,
          );
          const missingDimensions = page.dimensions.length === 0;
          const mainPage = isMainPage(page.url, entry);
          return (
            <li
              key={page.url}
              className="rounded-xl border border-zinc-200 p-3"
            >
              <div className="flex items-start gap-3">
                <input
                  type="checkbox"
                  checked={page.selected}
                  disabled={disabled || missingDimensions}
                  aria-label={t("pageSelectionAria", { url: page.url })}
                  onChange={() => void onToggle(page.url)}
                  className="mt-1 size-4 accent-emerald-800"
                />
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-semibold text-zinc-900">
                    {mainPage ? t("mainPage") : pageTitle(page.url, locale)}
                  </p>
                  <a href={page.url} target="_blank" rel="noreferrer" className="mt-1 block break-all text-xs text-zinc-600 underline">
                    {mainPage ? t("openPage") : page.url}
                  </a>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-zinc-100 px-2.5 py-1 text-xs text-zinc-700">
                      {mainPage
                        ? t("sourceCompetitor")
                        : page.source === "Claude"
                        ? t("sourceAiProposal")
                        : page.source === "Manual"
                          ? t("sourceManual")
                          : t("sourceSaved")}
                    </span>
                    {cachedPage && (
                      <span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs text-blue-800">
                        {t("savedPageMeta", {
                          count: cachedPage.characterCount.toLocaleString(),
                          date: new Intl.DateTimeFormat(
                            locale === "es" ? "es-CO" : "en-US",
                            { timeZone: "America/Bogota" },
                          ).format(new Date(cachedPage.fetchedAt)),
                        })}
                      </span>
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {page.dimensions.map((dimension) => (
                      <span
                        key={dimension}
                        className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs text-emerald-900"
                      >
                        {dimension}
                      </span>
                    ))}
                    {missingDimensions && (
                      <>
                        <label className="sr-only" htmlFor={`dimension-${entry.competitorId}-${page.url}`}>
                          {t("assignDimension")}
                        </label>
                        <select
                          id={`dimension-${entry.competitorId}-${page.url}`}
                          value={dimensionByUrl[page.url] ?? brief.dimensions[0] ?? ""}
                          onChange={(event) =>
                            setDimensionByUrl((current) => ({
                              ...current,
                              [page.url]: event.target.value,
                            }))
                          }
                          className="rounded-lg border border-zinc-300 px-2 py-1 text-xs"
                        >
                          {brief.dimensions.map((dimension) => (
                            <option key={dimension} value={dimension}>
                              {dimension}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() =>
                            void onAddDimension(
                              page.url,
                              dimensionByUrl[page.url] ?? brief.dimensions[0],
                            )
                          }
                          className="text-xs font-semibold text-emerald-800 underline disabled:opacity-50"
                        >
                          {t("assign")}
                        </button>
                      </>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => void onRemove(page.url)}
                  className="shrink-0 text-xs font-semibold text-red-700 underline disabled:opacity-50"
                >
                  {t("remove")}
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      <form onSubmit={addManualPage} className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto_auto]">
        <label className="text-xs font-medium text-zinc-700">
          {t("addSameDomainUrl")}
          <input
            type="url"
            required
            value={manualUrl}
            onChange={(event) => setManualUrl(event.target.value)}
            placeholder="https://ejemplo.com/precios"
            className="mt-1 w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm"
          />
        </label>
        <label className="text-xs font-medium text-zinc-700">
          {t("dimension")}
          <select
            value={manualDimension}
            onChange={(event) => setManualDimension(event.target.value)}
            className="mt-1 block w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm"
          >
            {brief.dimensions.map((dimension) => (
              <option key={dimension} value={dimension}>
                {dimension}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          disabled={disabled}
          className="self-end rounded-lg border border-zinc-300 px-3 py-2 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
        >
          {t("add")}
        </button>
        {formError && (
          <p role="alert" className="text-xs text-red-700 sm:col-span-3">
            {formError}
          </p>
        )}
      </form>
    </section>
  );
}

function InsightReferences({
  citations,
  matrixCells,
  competitors,
}: {
  citations: Array<{ competitorId: string; dimension: string }>;
  matrixCells: MatrixCell[];
  competitors: CompetitorInput[];
}) {
  const { t } = useI18n();
  const statusLabels: Record<MatrixCell["status"], string> = {
    encontrado: t("found"),
    parcial: t("partial"),
    no_encontrado: t("notFound"),
    evidencia_no_verificada: t("unverifiedEvidence"),
  };

  return (
    <ul className="mt-2 space-y-1 text-xs text-zinc-700">
      {citations.map((citation) => {
        const cell = matrixCells.find(
          (item) =>
            item.competitorId === citation.competitorId &&
            normalizeDimensionKey(item.dimension) ===
              normalizeDimensionKey(citation.dimension),
        );
        const competitor = competitors.find(
          (item) => item.id === citation.competitorId,
        );
        const urls = cell
          ? cell.sourceUrl && cell.status !== "no_encontrado"
            ? [cell.sourceUrl]
            : cell.reviewedPages.map((page) => page.url)
          : [];

        return (
          <li key={`${citation.competitorId}-${citation.dimension}`}>
            <span>
              {competitor?.name ?? t("competitorFallback")} — {citation.dimension}
              {cell ? ` · ${statusLabels[cell.status]}` : ""}
            </span>
            {urls.map((url) => (
              <a
                key={url}
                href={url}
                target="_blank"
                rel="noreferrer"
                className="ml-2 break-all text-emerald-800 underline"
              >
                {t("sourceLink")}
              </a>
            ))}
          </li>
        );
      })}
    </ul>
  );
}

export default function ResearchPanel({
  projectId,
  projectName,
  brief,
  authUsage,
}: {
  projectId: string;
  projectName: string;
  brief: Brief;
  authUsage: z.infer<typeof AuthUsageResponseSchema> | null;
}) {
  const { locale, t } = useI18n();
  const localeRef = useRef(locale);
  useEffect(() => {
    localeRef.current = locale;
  }, [locale]);
  const [competitors, setCompetitors] = useState<CompetitorInput[]>([]);
  const [interviewPrefill, setInterviewPrefill] = useState<{ truncated: boolean } | null>(null);
  const [interviewCompetitors, setInterviewCompetitors] = useState<Array<{ name: string; website: string }>>([]);
  const [showSuggestConfirmation, setShowSuggestConfirmation] = useState(false);
  const [suggestingCompetitors, setSuggestingCompetitors] = useState(false);
  const [competitorSuggestions, setCompetitorSuggestions] = useState<SuggestedCompetitor[] | null>(null);
  const [suggestionsPending, setSuggestionsPending] = useState(false);
  const [discardedSuggestions, setDiscardedSuggestions] = useState<DiscardedSuggestion[]>([]);
  const [cachedPages, setCachedPages] = useState<CachedPage[]>([]);
  const [review, setReview] = useState<ReviewCompetitor[]>([]);
  const [scrapeResults, setScrapeResults] = useState<ScrapePageResult[]>([]);
  const [retryPages, setRetryPages] = useState<ScrapePageRequest[]>([]);
  const [matrixCells, setMatrixCells] = useState<MatrixCell[]>([]);
  const [insightsState, setInsightsState] =
    useState<ProjectInsightsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [insightsLoading, setInsightsLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [savingReview, setSavingReview] = useState(false);
  const savingReviewRef = useRef(false);
  const [extracting, setExtracting] = useState(false);
  const [generatingInsights, setGeneratingInsights] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [error, setError] = useState("");
  const [matrixError, setMatrixError] = useState("");
  const [insightsError, setInsightsError] = useState("");

  useEffect(() => {
    let active = true;
    void apiRequest(
      `/api/projects/${projectId}/competitors`,
      CompetitorsResponseSchema,
      undefined,
      localeRef.current,
    )
      .then((response) => {
        if (active) {
          const suggestions = response.interviewSuggestions;
          setInterviewCompetitors(response.interviewCompetitors ?? suggestions?.competitors ?? []);
          if (response.competitors.length === 0 && suggestions && suggestions.competitors.length > 0) {
            setCompetitors(suggestions.competitors);
            setInterviewPrefill({ truncated: suggestions.truncated });
          } else {
            setCompetitors(response.competitors);
            setInterviewPrefill(null);
          }
          setCachedPages(response.cachedPages);
          setReview(seededReview(response.competitors, response.cachedPages, brief, response.pageReviews));
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(
            errorText(cause, translate(localeRef.current, "loadCompetitorsError")),
          );
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [projectId, brief]);

  useEffect(() => {
    let active = true;
    void apiRequest(
      `/api/projects/${projectId}/research/extract`,
      MatrixResponseSchema,
      undefined,
      localeRef.current,
    )
      .then((response) => {
        if (active) {
          setMatrixCells(response.cells);
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setMatrixError(
            errorText(cause, translate(localeRef.current, "loadMatrixError")),
          );
        }
      });

    return () => {
      active = false;
    };
  }, [projectId]);

  useEffect(() => {
    let active = true;
    void apiRequest(
      `/api/projects/${projectId}/research/insights`,
      ProjectInsightsResponseSchema,
      undefined,
      localeRef.current,
    )
      .then((response) => {
        if (active) {
          setInsightsState(response);
          setInsightsError("");
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setInsightsError(
            errorText(cause, translate(localeRef.current, "loadInsightsError")),
          );
        }
      })
      .finally(() => {
        if (active) {
          setInsightsLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [projectId, brief]);

  function updateCompetitor(index: number, field: "name" | "website", value: string) {
    setCompetitors((current) =>
      current.map((competitor, itemIndex) =>
        itemIndex === index ? { ...competitor, [field]: value } : competitor,
      ),
    );
    setReview([]);
    setScrapeResults([]);
    setRetryPages([]);
  }

  function applySavedCompetitors(response: z.infer<typeof CompetitorsResponseSchema>) {
    setCompetitors(response.competitors);
    setCachedPages(response.cachedPages);
    setReview(seededReview(response.competitors, response.cachedPages, brief, response.pageReviews));
  }

  async function saveCompetitorList(): Promise<z.infer<typeof CompetitorsResponseSchema>> {
    if (competitors.length > 4) {
      throw new Error(t("maxFourCompetitors"));
    }
    if (suggestionsPending && competitors.length < 3) {
      throw new Error(t("selectThreeOrFour"));
    }
    const response = await apiRequest(
      `/api/projects/${projectId}/competitors`,
      CompetitorsResponseSchema,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          competitors,
          ...(interviewPrefill ? { onlyIfUninitialized: true } : {}),
          ...(suggestionsPending ? { confirmedSuggestions: true } : {}),
        }),
      },
      locale,
    );
    applySavedCompetitors(response);
    setInterviewPrefill(null);
    setSuggestionsPending(false);
    await reloadProjectInsights();
    return response;
  }

  async function reloadProjectInsights() {
    try {
      const response = await apiRequest(
        `/api/projects/${projectId}/research/insights`,
        ProjectInsightsResponseSchema,
        undefined,
        locale,
      );
      setInsightsState(response);
      setInsightsError("");
    } catch (cause) {
      setInsightsError(
        errorText(cause, t("loadInsightsError")),
      );
    }
  }

  async function saveCompetitorChanges() {
    setBusy(true);
    setError("");
    setScrapeResults([]);
    setRetryPages([]);
    try {
      await saveCompetitorList();
    } catch (cause) {
      setError(errorText(cause, t("saveCompetitorsError")));
    } finally {
      setBusy(false);
    }
  }

  async function requestCompetitorSuggestions() {
    if (suggestionsUnavailable) return;
    setShowSuggestConfirmation(false);
    setBusy(true);
    setSuggestingCompetitors(true);
    setError("");
    try {
      const result = await apiRequest(
        `/api/projects/${projectId}/competitors/suggest`,
        CompetitorSuggestionsResponseSchema,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirmed: true, expectedMaxSearches: 5, expectedAiCalls: 1 }),
        },
        locale,
      );
      setCompetitorSuggestions(result.suggestions);
      setDiscardedSuggestions(result.discardedDetails);
      setSuggestionsPending(true);
    } catch (cause) {
      setError(errorText(cause, t("suggestionError")));
    } finally {
      setBusy(false);
      setSuggestingCompetitors(false);
    }
  }

  function toggleSuggestedCompetitor(suggestion: SuggestedCompetitor) {
    setCompetitors((current) => {
      const selected = current.some((item) => sameCompetitor(item, suggestion));
      if (selected) return current.filter((item) => !sameCompetitor(item, suggestion));
      if (current.length >= 4) return current;
      return [...current, { name: suggestion.name, website: suggestion.website }];
    });
    setSuggestionsPending(true);
    setReview([]);
    setScrapeResults([]);
    setRetryPages([]);
  }

  async function mapAndProposePages() {
    setBusy(true);
    setError("");
    setScrapeResults([]);
    setRetryPages([]);
    try {
      const saved = await prepareCompetitorsForMap({
        count: competitors.length,
        interviewPrefillPending: Boolean(interviewPrefill),
        saveFirstMessage: t("saveInterviewCompetitorsFirst"),
        countMessage: t("needThreeCompetitors"),
        save: saveCompetitorList,
      });
      const response = await apiRequest(
        `/api/projects/${projectId}/research/map`,
        MapResearchResponseSchema,
        { method: "POST" },
        locale,
      );
      const mappedById = new Map(
        response.competitors.map((item: MapCompetitorResult) => [item.competitorId, item]),
      );
      if (response.pageReviews) {
        setReview(seededReview(saved.competitors, saved.cachedPages, brief, response.pageReviews).map((entry) => ({
          ...entry,
          canonicalWebsite: mappedById.get(entry.competitorId)?.canonicalWebsite ?? entry.canonicalWebsite,
        })));
        return;
      }
      setReview(
        saved.competitors.map((competitor) => {
          const mapped = mappedById.get(competitor.id);
          const savedPages = saved.cachedPages
            .filter((page) => page.competitorId === competitor.id)
            .map((page) => ({
              url: page.url,
              dimensions: page.dimensions,
              selected: false,
              source: "Guardada" as const,
            }));
          const proposedPages = (mapped?.pages ?? []).map((page) => ({
            ...page,
            selected: true,
            source: "Claude" as const,
          }));
          const pageByUrl = new Map<string, Candidate>();
          for (const page of savedPages) {
            pageByUrl.set(page.url, page);
          }
          for (const page of proposedPages) {
            pageByUrl.set(page.url, page);
          }
          return {
            competitorId: competitor.id,
            name: competitor.name,
            website: competitor.website,
            canonicalWebsite:
              mapped?.canonicalWebsite ??
              competitor.canonicalWebsite ??
              competitor.website,
            mapUrlCount: mapped?.mapUrlCount ?? null,
            acceptedUrlCount: mapped?.acceptedUrlCount ?? null,
            pages: [...pageByUrl.values()],
            error: mapped?.error ?? null,
          };
        }),
      );
    } catch (cause) {
      setError(errorText(cause, t("mapCompetitorsError")));
    } finally {
      setBusy(false);
    }
  }

  async function saveReviewChange(
    competitorId: string,
    change: (pages: Candidate[]) => Candidate[],
  ): Promise<boolean> {
    if (savingReviewRef.current) return false;
    const previous = review.find((entry) => entry.competitorId === competitorId);
    if (!previous) {
      setError(t("savePageReviewError"));
      return false;
    }
    const pages = change(previous.pages);
    savingReviewRef.current = true;
    setSavingReview(true);
    setError("");
    setReview((current) => current.map((entry) => entry.competitorId === competitorId ? { ...entry, pages } : entry));
    try {
      await apiRequest(
        `/api/projects/${projectId}/research/page-review`,
        z.object({ saved: z.literal(true) }),
        { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ competitorId, pages }) },
        locale,
      );
      return true;
    } catch (cause) {
      setReview((current) => current.map((entry) => entry.competitorId === competitorId ? previous : entry));
      setError(errorText(cause, t("savePageReviewError")));
      return false;
    } finally {
      savingReviewRef.current = false;
      setSavingReview(false);
    }
  }

  function togglePage(competitorId: string, url: string): Promise<boolean> {
    return saveReviewChange(competitorId, (pages) =>
      pages.map((page) => page.url === url ? { ...page, selected: !page.selected } : page),
    );
  }

  async function removePage(competitorId: string, url: string): Promise<boolean> {
    const saved = await saveReviewChange(competitorId, (pages) => pages.filter((page) => page.url !== url));
    if (saved) setRetryPages((current) => current.filter((page) => page.competitorId !== competitorId || page.url !== url));
    return saved;
  }

  function addPage(competitorId: string, url: string, dimension: string): Promise<boolean> {
    return saveReviewChange(competitorId, (pages) => {
      if (pages.some((page) => page.url === url)) {
        return pages.map((page) => page.url === url
          ? { ...page, dimensions: [...new Set([...page.dimensions, dimension])], selected: true }
          : page);
      }
      return [...pages, { url, dimensions: [dimension], selected: true, source: "Manual" }];
    });
  }

  const selectedPages = review.flatMap((entry) =>
    entry.pages
      .filter((page) => page.selected)
      .map((page) => ({
        competitorId: entry.competitorId,
        url: page.url,
        dimensions: page.dimensions,
      })),
  );
  const selectedCachedPages = selectedPages.filter((page) =>
    cachedPages.some(
      (cached) =>
        cached.competitorId === page.competitorId && cached.url === page.url,
    ),
  ).length;
  const competitorsWithPages = competitors.filter(
    (competitor) =>
      competitor.id &&
      cachedPages.some((page) => page.competitorId === competitor.id),
  ).length;
  const expectedCallCount =
    competitors.length >= 3 && competitors.length <= 4
      ? competitors.length
      : 0;
  const extractionReady =
    expectedCallCount > 0 && competitorsWithPages === competitors.length;
  const insightsMatrixReady =
    expectedCallCount > 0 &&
    competitors.every(
      (competitor) =>
        Boolean(competitor.id) &&
        brief.dimensions.every((dimension) =>
          matrixCells.some(
            (cell) =>
              cell.competitorId === competitor.id &&
              normalizeDimensionKey(cell.dimension) ===
                normalizeDimensionKey(dimension),
          ),
        ),
    );
  const currentInsights = insightsState?.insights ?? null;
  const competitorsMissingPages = competitors.filter(
    (competitor) =>
      !competitor.id ||
      !cachedPages.some((page) => page.competitorId === competitor.id),
  );
  const isBusy = busy || extracting || savingReview;
  const guestUsage = authUsage?.role === "invitado" ? authUsage.usage : null;
  const usageUnavailable = !authUsage || (authUsage.role === "invitado" && !guestUsage);
  const suggestionsUnavailable = usageUnavailable || (guestUsage !== null && guestUsage.aiRemaining === 0);
  const matrixStatusCounts = {
    encontrado: matrixCells.filter((cell) => cell.status === "encontrado").length,
    parcial: matrixCells.filter((cell) => cell.status === "parcial").length,
    no_encontrado: matrixCells.filter((cell) => cell.status === "no_encontrado").length,
    evidencia_no_verificada: matrixCells.filter(
      (cell) => cell.status === "evidencia_no_verificada",
    ).length,
  };
  const matrixAcceptedCount =
    matrixStatusCounts.encontrado +
    matrixStatusCounts.parcial +
    matrixStatusCounts.no_encontrado;
  const unassociatedMatrixCells = matrixCells.filter(
    (cell) =>
      !brief.dimensions.some(
        (dimension) =>
          normalizeDimensionKey(dimension) === normalizeDimensionKey(cell.dimension),
      ),
  );
  const researchLanguage = getResearchLanguage(brief);

  async function scrapePages(
    pages: ScrapePageRequest[],
    refresh: boolean,
    mergeResults: boolean,
  ) {
    if (pages.length === 0) {
      setError(t("selectAtLeastOnePage"));
      return;
    }

    setBusy(true);
    setError("");
    try {
      const response = await apiRequest(
        `/api/projects/${projectId}/research/scrape`,
        ScrapeResearchResponseSchema,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pages, refresh }),
        },
        locale,
      );
      setScrapeResults((current) => {
        if (!mergeResults) {
          return response.results;
        }
        const updates = new Map(
          response.results.map((result) => [
            `${result.competitorId}\n${result.url}`,
            result,
          ]),
        );
        const merged = current.map(
          (result) =>
            updates.get(`${result.competitorId}\n${result.url}`) ?? result,
        );
        const existing = new Set(
          merged.map((result) => `${result.competitorId}\n${result.url}`),
        );
        return [
          ...merged,
          ...response.results.filter(
            (result) =>
              !existing.has(`${result.competitorId}\n${result.url}`),
          ),
        ];
      });
      setRetryPages(
        pages.filter((page) =>
          response.results.some(
            (result) =>
              result.competitorId === page.competitorId &&
              result.url === page.url &&
              result.status === "ERROR",
          ),
        ),
      );
      const saved = await apiRequest(
        `/api/projects/${projectId}/competitors`,
        CompetitorsResponseSchema,
        undefined,
        locale,
      );
      setCachedPages(saved.cachedPages);
    } catch (cause) {
      setError(errorText(cause, t("readPagesError")));
    } finally {
      setBusy(false);
    }
  }

  async function scrapeSelected(refresh: boolean) {
    await scrapePages(selectedPages, refresh, false);
  }

  async function retryFailedPages() {
    await scrapePages(retryPages, false, true);
  }

  async function generateInsights() {
    if (matrixCells.length === 0) {
      setInsightsError(t("extractBeforeInsights"));
      return;
    }

    setGeneratingInsights(true);
    setInsightsError("");
    try {
      const response = await apiRequest(
        `/api/projects/${projectId}/research/insights`,
        ProjectInsightsResponseSchema,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirmed: true, expectedCalls: 2 }),
        },
        locale,
      );
      setInsightsState(response);
    } catch (cause) {
      setInsightsError(
        errorText(cause, t("generateInsightsError")),
      );
    } finally {
      setGeneratingInsights(false);
    }
  }

  function downloadResearchExport(format: "markdown" | "csv") {
    const insights = insightsState?.insights;
    if (!insights) {
      setInsightsError(t("confirmInsightsBeforeExport"));
      return;
    }

    const exportData = {
      projectName,
      brief,
      competitors: competitors.flatMap((competitor) =>
        competitor.id ? [{ id: competitor.id, name: competitor.name }] : [],
      ),
      cells: matrixCells,
      insights,
      manualReview: insightsState.manualReview,
    };
    const isCsv = format === "csv";
    const contents = isCsv
      ? buildCsvExport(exportData, locale)
      : buildMarkdownExport(exportData, locale);
    const blob = new Blob([contents], {
      type: isCsv ? "text/csv;charset=utf-8" : "text/markdown;charset=utf-8",
    });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = buildResearchExportFilename(
      projectName,
      isCsv ? "csv" : "md",
      new Date(),
      locale,
    );
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }

  async function downloadExcelExport() {
    if (!insightsState?.insights) {
      setInsightsError(t("confirmInsightsBeforeExport"));
      return;
    }

    setInsightsError("");
    setExportingExcel(true);
    try {
      const response = await fetch(
        `/api/projects/${projectId}/research/export?locale=${locale}`,
        { cache: "no-store" },
      );
      if (!response.ok) {
        const payload: unknown = await response.json().catch(() => null);
        const parsedError = ApiErrorSchema.safeParse(payload);
        throw new Error(
          parsedError.success
            ? translateServerMessage(locale, parsedError.data.error)
            : t("generateExcelError"),
        );
      }

      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = buildResearchExportFilename(
        projectName,
        "xlsx",
        new Date(),
        locale,
      );
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (cause) {
      setInsightsError(
        errorText(cause, t("generateExcelError")),
      );
    } finally {
      setExportingExcel(false);
    }
  }

  async function extractMatrix(competitorId?: string) {
    const targetCompetitor = competitorId
      ? competitors.find((competitor) => competitor.id === competitorId)
      : undefined;
    const targetHasPages =
      targetCompetitor?.id &&
      cachedPages.some((page) => page.competitorId === targetCompetitor.id);
    if (
      (competitorId && (!targetCompetitor || !targetHasPages)) ||
      (!competitorId && !extractionReady)
    ) {
      setMatrixError(
        competitorId
          ? t("needPageForCompetitor")
          : t("needPageForEveryCompetitor"),
      );
      return;
    }

    setExtracting(true);
    setMatrixError("");
    try {
      const response = await apiRequest(
        `/api/projects/${projectId}/research/extract`,
        MatrixResponseSchema,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            confirmed: true,
            expectedCalls: competitorId ? 1 : expectedCallCount,
            ...(competitorId ? { competitorId } : {}),
          }),
        },
        locale,
      );
      setMatrixCells(response.cells);
      await reloadProjectInsights();
    } catch (cause) {
      setMatrixError(
        errorText(cause, t("extractMatrixError")),
      );
    } finally {
      setExtracting(false);
    }
  }

  function addCompetitor() {
    if (competitors.length >= 4) {
      return;
    }
    setCompetitors((current) => [...current, { name: "", website: "" }]);
    setReview([]);
    setScrapeResults([]);
    setRetryPages([]);
  }

  function removeCompetitor(index: number) {
    setCompetitors((current) => current.filter((_, itemIndex) => itemIndex !== index));
    setReview([]);
    setScrapeResults([]);
    setRetryPages([]);
  }

  return (
    <section className="mt-8 border-t border-zinc-200 pt-8">
      <div>
        <p className="text-sm font-semibold uppercase tracking-[0.18em] text-emerald-800">
          {t("competitorPagesTitle")}
        </p>
        <h3 className="mt-2 text-2xl font-semibold text-zinc-950">
          {t("reviewSourcesTitle")}
        </h3>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-zinc-600">
          {t("competitorPagesDescription")}
        </p>
      </div>
      {researchLanguage !== locale && (
        <p
          role="status"
          className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950"
        >
          {t("languageMismatch", {
            interfaceLanguage:
              locale === "es" ? t("interfaceSpanish") : t("interfaceEnglish"),
            researchLanguage: researchLanguageDisplayName(
              researchLanguage,
              locale,
            ),
          })}
        </p>
      )}

      {error && (
        <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </p>
      )}

      {loading ? (
        <p className="mt-5 text-sm text-zinc-600">{t("loadingCompetitors")}</p>
      ) : (
        <>
          {interviewPrefill && (
            <div role="status" className="mt-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
              <p>{t("interviewCompetitorsLoaded")}</p>
              {interviewPrefill.truncated && <p className="mt-1">{t("interviewCompetitorsTruncated")}</p>}
            </div>
          )}
          {interviewCompetitors.length === 0 && (
            <p className="mt-5 text-sm text-zinc-600">{t("noInterviewCompetitors")}</p>
          )}
          <div className="mt-5 space-y-3">
            {competitors.map((competitor, index) => (
              <div
                key={competitor.id ?? `new-${index}`}
                className="grid gap-3 rounded-xl border border-zinc-200 bg-zinc-50 p-4 sm:grid-cols-[1fr_2fr_auto]"
              >
                <label className="text-xs font-medium text-zinc-700">
                  {t("competitorName")}
                  {interviewCompetitors.some((item) => sameCompetitor(item, competitor)) && (
                    <span className="ml-2 rounded bg-emerald-100 px-2 py-0.5 text-emerald-900">{t("yourCompetitor")}</span>
                  )}
                  <input
                    required
                    value={competitor.name}
                    onChange={(event) => updateCompetitor(index, "name", event.target.value)}
                    className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm"
                  />
                </label>
                <label className="text-xs font-medium text-zinc-700">
                  {t("websiteUrl")}
                  <input
                    type="url"
                    required
                    value={competitor.website}
                    placeholder="https://ejemplo.com"
                    aria-invalid={Boolean(interviewPrefill && !competitor.website.trim())}
                    aria-describedby={interviewPrefill && !competitor.website.trim() ? `competitor-url-error-${index}` : undefined}
                    onChange={(event) => updateCompetitor(index, "website", event.target.value)}
                    className={`mt-1 w-full rounded-lg border bg-white px-3 py-2 text-sm ${interviewPrefill && !competitor.website.trim() ? "border-red-600" : "border-zinc-300"}`}
                  />
                  {interviewPrefill && !competitor.website.trim() && (
                    <span id={`competitor-url-error-${index}`} className="mt-1 block text-red-700">
                      {t("completeCompetitorUrl")}
                    </span>
                  )}
                </label>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => removeCompetitor(index)}
                  className="self-end rounded-lg px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                >
                  {t("delete")}
                </button>
              </div>
            ))}
          </div>

          {interviewCompetitors.some((item) => !competitors.some((selected) => sameCompetitor(item, selected))) && (
            <div className="mt-4 space-y-2">
              <p className="text-sm font-semibold">{t("additionalInterviewCompetitors")}</p>
              {interviewCompetitors.filter((item) => !competitors.some((selected) => sameCompetitor(item, selected))).map((item, index) => (
                <label key={`${item.name}-${item.website}-${index}`} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={false} disabled={isBusy || competitors.length >= 4}
                    onChange={() => {
                      setCompetitors((current) => current.length < 4 ? [...current, item] : current);
                      setSuggestionsPending(true);
                      setReview([]);
                      setScrapeResults([]);
                      setRetryPages([]);
                    }} />
                  <span>{item.name} · {t("yourCompetitor")}{item.website ? ` · ${item.website}` : ""}</span>
                </label>
              ))}
            </div>
          )}
          <div className="mt-5">
            <button type="button" disabled={isBusy || suggestionsUnavailable} onClick={() => setShowSuggestConfirmation(true)}
              className="rounded-xl border border-emerald-800 px-4 py-2.5 text-sm font-semibold text-emerald-900 disabled:opacity-50">
              {t("suggestCompetitors")}
            </button>
            {usageUnavailable && <p role="status" className="mt-2 text-sm text-zinc-600">{t("usageUnavailable")}</p>}
            {guestUsage?.aiRemaining === 0 && <p role="status" className="mt-2 text-sm text-amber-900">{t("guestAiRenewsTomorrow")}</p>}
            {suggestingCompetitors && <p role="status" className="mt-2 text-sm">{t("suggestingCompetitors")}</p>}
            {showSuggestConfirmation && (
              <div role="group" className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
                <p>{guestUsage
                  ? guestUsage.aiRemaining === 0
                    ? t("guestAiRenewsTomorrow")
                    : t("guestSuggestCost", { remaining: guestUsage.aiRemaining })
                  : authUsage?.role === "dueña" ? t("ownerSuggestCost") : t("usageUnavailable")}</p>
                <div className="mt-3 flex gap-3">
                  <button type="button" disabled={isBusy || suggestionsUnavailable} onClick={() => void requestCompetitorSuggestions()}
                    className="rounded-lg bg-emerald-800 px-3 py-2 font-semibold text-white disabled:opacity-50">
                    {t("confirmSuggestCompetitors")}
                  </button>
                  <button type="button" onClick={() => setShowSuggestConfirmation(false)} className="px-3 py-2">
                    {t("cancelSuggestion")}
                  </button>
                </div>
              </div>
            )}
          </div>
          {competitorSuggestions !== null && (
            <div className="mt-5 space-y-3">
              <p className="text-sm font-semibold">{t("suggestedCompetitors")}</p>
              {competitorSuggestions.length < 3 && <p role="status" className="text-sm text-zinc-600">{t("suggestionNoResults")}</p>}
              {discardedSuggestions.length > 0 && (
                <div role="status" className="text-sm text-zinc-600">
                  <p>{t("suggestionDiscarded", { count: discardedSuggestions.length })}</p>
                  <ul className="mt-1 list-disc pl-5">
                    {discardedSuggestions.map((item, index) => (
                      <li key={`${item.name}-${index}`}>{item.name || t("suggestionUnnamed")}: {t(discardReasonKeys[item.reason])}</li>
                    ))}
                  </ul>
                </div>
              )}
              {competitorSuggestions.map((suggestion) => {
                const selected = competitors.some((item) => sameCompetitor(item, suggestion));
                return (
                  <div key={suggestion.website} className="rounded-xl border border-zinc-200 p-4 text-sm">
                    <label className="flex items-start gap-2 font-semibold">
                      <input type="checkbox" checked={selected} disabled={isBusy || (!selected && competitors.length >= 4)}
                        onChange={() => toggleSuggestedCompetitor(suggestion)} />
                      {suggestion.name}
                    </label>
                    <p className="mt-1">{suggestion.reason}</p>
                    <p className="mt-1 text-zinc-600">
                      {suggestion.type === "directo" ? t("competitorTypeDirect") : t("competitorTypeIndirect")}
                    </p>
                    <a href={suggestion.website} target="_blank" rel="noreferrer" className="mr-3 break-all text-emerald-800 underline">{suggestion.website}</a>
                    <a href={suggestion.sourceUrl} target="_blank" rel="noreferrer" className="text-emerald-800 underline">{t("suggestedSource")}</a>
                  </div>
                );
              })}
              {suggestionsPending && <p className="text-sm text-zinc-600">{t("selectThreeOrFour")}</p>}
            </div>
          )}

          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={addCompetitor}
              disabled={isBusy || competitors.length >= 4}
              className="rounded-xl border border-zinc-300 px-4 py-2.5 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
            >
              {t("addCompetitor")}
            </button>
            <button
              type="button"
              onClick={() => void saveCompetitorChanges()}
              disabled={isBusy || (suggestionsPending && (competitors.length < 3 || competitors.length > 4))}
              className="rounded-xl border border-emerald-800 px-4 py-2.5 text-sm font-semibold text-emerald-900 hover:bg-emerald-50 disabled:opacity-50"
            >
              {suggestionsPending ? t("confirmCompetitors") : t("saveCompetitors")}
            </button>
            <button
              type="button"
              onClick={() => void mapAndProposePages()}
              disabled={isBusy || Boolean(interviewPrefill) || suggestionsPending || competitors.length < 3 || competitors.length > 4}
              className="rounded-xl bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"
            >
              {isBusy
                ? t("processing")
                : t("mapAndPropose")}
            </button>
          </div>

          <p className="mt-3 text-sm text-zinc-600">
            {guestUsage
              ? t("guestMapCost", { remaining: guestUsage.aiRemaining })
              : authUsage?.role === "dueña" ? t("ownerMapCost") : t("externalCostNotice")}
          </p>
          {competitors.length < 3 && (
            <p className="mt-3 text-xs text-zinc-500">
              {t("minimumCompetitors")}
            </p>
          )}
          {competitors.length > 4 && (
            <p className="mt-3 text-xs text-zinc-500">
              {t("maximumCompetitors")}
            </p>
          )}

          {review.length > 0 && (
            <div className="mt-8 space-y-4">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                <p className="font-semibold text-emerald-950">
                  {t("reviewSelection", {
                    count: selectedPages.length,
                    pages:
                      selectedPages.length === 1
                        ? t("selectedPageSingular")
                        : t("selectedPagePlural"),
                  })}
                </p>
                <p className="mt-1 text-sm text-emerald-900">
                  {t("cachedPagesWillReuse")}
                  {selectedCachedPages > 0 &&
                    ` ${t("cachedCount", { count: selectedCachedPages })}`}
                </p>
                <p className="mt-1 text-sm text-emerald-900">
                  {t("pagesToReadBeforeConfirm", { count: selectedPages.length - selectedCachedPages })}
                </p>
                <p className="mt-1 text-sm text-emerald-900">
                  {guestUsage
                    ? t("guestReadCost", {
                      count: selectedPages.length - selectedCachedPages,
                      remaining: guestUsage.pagesRemaining,
                    })
                    : authUsage?.role === "dueña" ? t("ownerReadCost") : t("externalCostNotice")}
                </p>
                {guestUsage && selectedCachedPages > 0 && (
                  <p className="mt-1 text-sm text-emerald-900">
                    {t("guestRefreshCost", { count: selectedPages.length })}
                  </p>
                )}
              </div>

              {review.map((entry) => (
                <CandidateCard
                  key={entry.competitorId}
                  entry={entry}
                  brief={brief}
                  cachedPages={cachedPages}
                  disabled={isBusy}
                  onToggle={(url) => togglePage(entry.competitorId, url)}
                  onRemove={(url) => removePage(entry.competitorId, url)}
                  onAddDimension={(url, dimension) => addPage(entry.competitorId, url, dimension)}
                />
              ))}

              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => void scrapeSelected(false)}
                  disabled={
                    isBusy ||
                    selectedPages.length === 0 ||
                    competitors.length < 3 ||
                    competitors.length > 4
                  }
                  className="rounded-xl bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"
                >
                  {extracting
                    ? t("extractingMatrix", { count: expectedCallCount })
                    : busy
                      ? t("readingPages", { count: selectedPages.length })
                      : t("confirmAndReadPages", { count: selectedPages.length })}
                </button>
                {selectedCachedPages > 0 && (
                  <button
                    type="button"
                    onClick={() => void scrapeSelected(true)}
                    disabled={
                      isBusy ||
                      selectedPages.length === 0 ||
                      competitors.length < 3 ||
                      competitors.length > 4
                    }
                    className="rounded-xl border border-amber-700 px-4 py-2.5 text-sm font-semibold text-amber-900 hover:bg-amber-50 disabled:opacity-50"
                  >
                    {t("refreshSelection", { count: selectedPages.length })}
                  </button>
                )}
                {retryPages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void retryFailedPages()}
                    disabled={isBusy}
                    className="rounded-xl border border-red-700 px-4 py-2.5 text-sm font-semibold text-red-900 hover:bg-red-50 disabled:opacity-50"
                  >
                    {isBusy
                      ? t("retryingPages", { count: retryPages.length })
                      : t("retryFailedPages", { count: retryPages.length })}
                  </button>
                )}
              </div>
              {guestUsage && retryPages.length > 0 && (
                <p className="text-sm text-zinc-600">
                  {t("guestRetryCost", { count: retryPages.length, remaining: guestUsage.pagesRemaining })}
                </p>
              )}
            </div>
          )}

          {scrapeResults.length > 0 && (
            <div className="mt-8" aria-live="polite">
              <h4 className="font-semibold text-zinc-950">{t("pageResult")}</h4>
              <ul className="mt-3 space-y-2">
                {scrapeResults.map((result) => (
                  <li
                    key={`${result.competitorId}-${result.url}`}
                    className="rounded-xl border border-zinc-200 bg-white p-4"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={
                          result.status === "OK"
                            ? "rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-900"
                            : "rounded-full bg-red-100 px-2.5 py-1 text-xs font-bold text-red-900"
                        }
                      >
                        {result.status === "OK" ? t("scrapeOk") : t("scrapeError")}
                      </span>
                      {result.cached && (
                        <span className="text-xs text-zinc-600">{t("fromCache")}</span>
                      )}
                      <span className="text-sm text-zinc-700">
                        {result.characterCount.toLocaleString()} {t("characters")}
                      </span>
                    </div>
                    <a
                      href={result.url}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-2 block break-all text-sm text-emerald-800 underline"
                    >
                      {result.url}
                    </a>
                    {result.shortContent && (
                      <p role="alert" className="mt-2 text-sm font-medium text-amber-800">
                        {t("shortPageAlert")}
                      </p>
                    )}
                    {result.cookieWall && (
                      <p role="alert" className="mt-2 text-sm font-medium text-amber-800">
                        {t("cookieWallAlert")}
                      </p>
                    )}
                    {result.error && (
                      <p className="mt-2 text-sm text-red-800">
                        {translateServerMessage(locale, result.error)}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <section className="mt-10 border-t border-zinc-200 pt-8">
            <p className="text-sm font-semibold uppercase tracking-[0.18em] text-emerald-800">
              {t("extractionAndMatrix")}
            </p>
            <h4 className="mt-2 text-xl font-semibold text-zinc-950">
              {t("evidenceByCompetitor")}
            </h4>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-zinc-600">
              {t("extractionDescription")}
            </p>
            <p className="mt-3 text-sm font-medium text-zinc-800">
              {expectedCallCount > 0 &&
                (guestUsage
                  ? t("guestExtractionCost", { count: expectedCallCount, remaining: guestUsage.aiRemaining })
                  : authUsage?.role === "dueña" ? t("ownerExtractionCost") : t("externalCostNotice"))}
            </p>
            {!extractionReady && competitorsMissingPages.length > 0 && (
              <p className="mt-2 text-sm text-amber-800">
                {t("savePagesForEach", {
                  names: competitorsMissingPages
                    .map((item) => item.name || t("unnamed"))
                    .join(", "),
                })}
              </p>
            )}
            {matrixError && (
              <p role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
                {matrixError}
              </p>
            )}
            {expectedCallCount > 0 && (
              <button
                type="button"
                onClick={() => void extractMatrix()}
                disabled={!extractionReady || isBusy}
                className="mt-4 rounded-xl bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"
              >
                {extracting
                  ? t("extracting", { count: expectedCallCount })
                  : matrixCells.length > 0
                    ? t("reextractMatrix", { count: expectedCallCount })
                    : t("confirmExtraction", { count: expectedCallCount })}
              </button>
            )}

            {expectedCallCount > 0 && (
              <div className="mt-5 rounded-xl border border-zinc-200 p-4">
                <h5 className="font-semibold text-zinc-900">
                  {t("extractCompetitorTitle")}
                </h5>
                <p className="mt-1 text-sm text-zinc-600">
                  {guestUsage
                    ? t("guestSingleExtractionCost", { remaining: guestUsage.aiRemaining })
                    : authUsage?.role === "dueña" ? t("ownerSingleExtractionCost") : t("externalCostNotice")}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {competitors.map((competitor) => {
                    const hasPages =
                      Boolean(competitor.id) &&
                      cachedPages.some(
                        (page) => page.competitorId === competitor.id,
                      );
                    const hasCells = matrixCells.some(
                      (cell) => cell.competitorId === competitor.id,
                    );
                    return (
                      <button
                        key={competitor.id ?? competitor.name}
                        type="button"
                        onClick={() => {
                          if (competitor.id) {
                            void extractMatrix(competitor.id);
                          }
                        }}
                        disabled={!hasPages || isBusy}
                        className="rounded-xl border border-emerald-800 px-3 py-2 text-sm font-semibold text-emerald-900 hover:bg-emerald-50 disabled:opacity-50"
                      >
                        {extracting
                          ? t("extracting", { count: 1 })
                          : `${hasCells ? t("reextractOnly") : t("extractOnly")} ${t(
                              "onlyCompetitor",
                              {
                                name: competitor.name || t("competitorFallback"),
                              },
                            )}`}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {matrixCells.length > 0 && (
              <>
                <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950">
                  {t("matrixStatusSummary", {
                    found: matrixStatusCounts.encontrado,
                    partial: matrixStatusCounts.parcial,
                    notFound: matrixStatusCounts.no_encontrado,
                    unverified: matrixStatusCounts.evidencia_no_verificada,
                  })}
                </div>
                <p className="mt-2 text-sm text-zinc-700">
                  {t("validationCountSummary", {
                    accepted: matrixAcceptedCount,
                    rejected: matrixStatusCounts.evidencia_no_verificada,
                  })}
                </p>
                <div className="mt-4 overflow-x-auto rounded-xl border border-zinc-200">
                  <table className="min-w-full border-collapse text-left text-sm">
                    <thead className="bg-zinc-100 text-zinc-800">
                      <tr>
                        <th className="sticky left-0 min-w-40 border-b border-zinc-200 bg-zinc-100 p-3">
                          {t("competitorName")}
                        </th>
                        {brief.dimensions.map((dimension) => (
                          <th
                            key={dimension}
                            className="min-w-64 border-b border-zinc-200 p-3 align-top"
                          >
                            {dimension}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {competitors.map((competitor) => (
                        <tr key={competitor.id ?? competitor.name}>
                          <th className="sticky left-0 border-b border-zinc-200 bg-white p-3 align-top font-semibold text-zinc-900">
                            {competitor.name}
                          </th>
                          {brief.dimensions.map((dimension) => {
                            const cell = matrixCells.find(
                              (item) =>
                                item.competitorId === competitor.id &&
                                normalizeDimensionKey(item.dimension) ===
                                  normalizeDimensionKey(dimension),
                            );
                            if (!cell) {
                              return (
                                <td
                                  key={`${competitor.id}-${dimension}`}
                                  className="border-b border-zinc-200 p-3 align-top text-zinc-500"
                                >
                                  {t("noResult")}
                                </td>
                              );
                            }

                            const pagesToLink =
                              cell.status === "no_encontrado" || !cell.sourceUrl
                                ? cell.reviewedPages
                                : cell.reviewedPages.filter(
                                    (page) => page.url === cell.sourceUrl,
                                  );
                            const statusLabel = {
                              encontrado: t("found"),
                              parcial: t("partial"),
                              no_encontrado: t("notFound"),
                              evidencia_no_verificada: t("unverifiedEvidence"),
                            }[cell.status];

                            return (
                              <td
                                key={`${competitor.id}-${dimension}`}
                                className="border-b border-zinc-200 p-3 align-top"
                              >
                                <span className="font-semibold text-zinc-900">
                                  {statusLabel}
                                </span>
                                {cell.value && cell.status !== "no_encontrado" && (
                                  <p className="mt-1 whitespace-pre-wrap text-zinc-800">
                                    {cell.value}
                                  </p>
                                )}
                                {cell.evidence && (
                                  <blockquote className="mt-2 border-l-2 border-zinc-300 pl-2 text-zinc-600">
                                    {cell.status === "evidencia_no_verificada"
                                      ? t("unverifiedQuote")
                                      : ""}
                                    “{cell.evidence}”
                                  </blockquote>
                                )}
                                {cell.validationReason && (
                                  <p className="mt-2 text-xs text-red-800">
                                    {t("reason", { reason: cell.validationReason })}
                                  </p>
                                )}
                                <div className="mt-2 space-y-1">
                                  {pagesToLink.map((page) => (
                                    <p key={page.url}>
                                      <a
                                        href={page.url}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="break-all text-xs text-emerald-800 underline"
                                      >
                                        {page.url}
                                      </a>
                                      <span className="ml-1 text-xs text-zinc-500">
                                        {t("readOn", {
                                          date: new Intl.DateTimeFormat(
                                            locale === "es" ? "es-CO" : "en-US",
                                            { timeZone: "America/Bogota" },
                                          ).format(new Date(page.fetchedAt)),
                                        })}
                                      </span>
                                    </p>
                                  ))}
                                </div>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {unassociatedMatrixCells.length > 0 && (
                  <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
                    <h5 className="font-semibold text-amber-950">
                      {t("unrecognizedDimension")}
                    </h5>
                    <ul className="mt-2 space-y-3">
                      {unassociatedMatrixCells.map((cell) => (
                        <li
                          key={`${cell.competitorId}-${cell.dimension}`}
                          className="text-sm text-amber-950"
                        >
                          <p>
                            {competitors.find(
                              (item) => item.id === cell.competitorId,
                            )?.name ?? t("competitorFallback")} · {cell.dimension}
                          </p>
                          <p className="mt-1">{cell.value}</p>
                          {cell.validationReason && (
                            <p className="mt-1 text-xs">
                              {t("reason", { reason: cell.validationReason })}
                            </p>
                          )}
                          {cell.reviewedPages.map((page) => (
                            <a
                              key={page.url}
                              href={page.url}
                              target="_blank"
                              rel="noreferrer"
                              className="mt-1 block break-all text-xs text-emerald-900 underline"
                            >
                              {page.url}
                            </a>
                          ))}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </section>

          <section className="mt-10 border-t border-zinc-200 pt-8">
            <p className="text-sm font-semibold uppercase tracking-[0.18em] text-emerald-800">
              {t("insightsAndExport")}
            </p>
            <h4 className="mt-2 text-xl font-semibold text-zinc-950">
              {t("answerFromMatrix")}
            </h4>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-zinc-600">
              {t("insightsDescription")}
            </p>
            <p className="mt-2 text-sm text-zinc-600">
              {guestUsage
                ? t("guestInsightsCost", { remaining: guestUsage.aiRemaining })
                : authUsage?.role === "dueña" ? t("ownerInsightsCost") : t("externalCostNotice")}
            </p>
            {insightsError && (
              <p
                role="alert"
                className="mt-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              >
                {insightsError}
              </p>
            )}
            {insightsState?.stale && (
              <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
                {t("staleInsights")}
              </p>
            )}
            {insightsState?.validation && (
              <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
                <p className="font-semibold">
                  {t("insightValidationSummary", {
                    accepted: insightsState.validation.accepted,
                    rejected: insightsState.validation.rejected,
                  })}
                </p>
                {insightsState.validation.issues.length > 0 && (
                  <ul className="mt-2 list-disc space-y-1 pl-5">
                    {insightsState.validation.issues.map((issue, index) => (
                      <li key={`${issue.section}-${index}`}>
                        {issue.reason}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => void generateInsights()}
                disabled={
                  insightsLoading ||
                  generatingInsights ||
                  !insightsMatrixReady
                }
                className="rounded-xl bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"
              >
                {insightsLoading
                  ? t("loadingInsights")
                  : generatingInsights
                    ? t("generating")
                    : currentInsights
                      ? t("regenerateInsights")
                      : t("confirmGenerateInsights")}
              </button>
              {currentInsights && !loading && matrixCells.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => downloadResearchExport("markdown")}
                    disabled={generatingInsights}
                    className="rounded-xl border border-zinc-300 px-4 py-2.5 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
                  >
                    {t("exportMarkdown")}
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadResearchExport("csv")}
                    disabled={generatingInsights}
                    className="rounded-xl border border-zinc-300 px-4 py-2.5 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
                  >
                    {t("exportCsvUtf8")}
                  </button>
                  <button
                    type="button"
                    onClick={() => void downloadExcelExport()}
                    disabled={generatingInsights || exportingExcel}
                    className="rounded-xl border border-zinc-300 px-4 py-2.5 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
                  >
                    {exportingExcel ? t("generatingExcel") : t("exportExcel")}
                  </button>
                </>
              )}
            </div>
            {!insightsLoading && !insightsMatrixReady && (
              <p className="mt-2 text-sm text-amber-800">
                {t("needAllMatrixCells")}
              </p>
            )}

            {currentInsights && (
              <div className="mt-6 space-y-5">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                  <h5 className="font-semibold text-emerald-950">
                    {currentInsights.answerability.status === "sufficient"
                      ? t("sufficientEvidence")
                      : t("insufficientEvidence")}
                  </h5>
                  <p className="mt-2 text-sm leading-6 text-emerald-950">
                    {currentInsights.answerability.explanation}
                  </p>
                  {currentInsights.answerability.includesPartialEvidence && (
                    <p className="mt-2 text-sm font-medium text-amber-900">
                      {t("basedOnPartialCells")}
                    </p>
                  )}
                  <InsightReferences
                    citations={currentInsights.answerability.citations}
                    matrixCells={matrixCells}
                    competitors={competitors}
                  />
                </div>

                {(
                  [
                    ["findingsTitle", currentInsights.findings],
                    ["gapsTitle", currentInsights.gaps],
                    ["opportunitiesTitle", currentInsights.opportunities],
                  ] as const
                ).map(([heading, items]) => (
                  <div key={heading}>
                    <h5 className="font-semibold text-zinc-950">{t(heading)}</h5>
                    {items.length === 0 ? (
                      <p className="mt-2 text-sm text-zinc-600">
                        {t("noSupportedItems")}
                      </p>
                    ) : (
                      <ul className="mt-2 space-y-3">
                        {items.map((item, index) => (
                          <li
                            key={`${heading}-${index}`}
                            className="rounded-xl border border-zinc-200 bg-white p-4"
                          >
                            <p className="text-sm leading-6 text-zinc-900">
                              {item.text}
                            </p>
                            {item.includesPartialEvidence && (
                              <p className="mt-2 text-sm font-medium text-amber-900">
                                {t("thisUsesPartial")}
                              </p>
                            )}
                            <InsightReferences
                              citations={item.citations}
                              matrixCells={matrixCells}
                              competitors={competitors}
                            />
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
                <p className="text-xs text-zinc-500">
                  {t("generatedOn", {
                    date: new Intl.DateTimeFormat(
                      locale === "es" ? "es-CO" : "en-US",
                      {
                        timeZone: "America/Bogota",
                        dateStyle: "short",
                        timeStyle: "short",
                      },
                    ).format(new Date(currentInsights.generatedAt)),
                  })}
                </p>
              </div>
            )}

            {insightsState && insightsState.manualReview.length > 0 && (
              <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-4">
                <h5 className="font-semibold text-amber-950">
                  {t("manualValidation", {
                    count: insightsState.manualReview.length,
                  })}
                </h5>
                <ul className="mt-3 space-y-3">
                  {insightsState.manualReview.map((cell) => {
                    const competitor = competitors.find(
                      (item) => item.id === cell.competitorId,
                    );
                    return (
                      <li
                        key={`${cell.competitorId}-${cell.dimension}`}
                        className="text-sm text-amber-950"
                      >
                        <p>
                          <strong>{competitor?.name ?? t("competitorFallback")}</strong> ·{" "}
                          {cell.dimension} ·{" "}
                          {cell.status === "encontrado"
                            ? t("found")
                            : cell.status === "parcial"
                              ? t("partial")
                              : cell.status === "no_encontrado"
                                ? t("notFound")
                                : t("unverifiedEvidence")}
                        </p>
                        {cell.validationReason && (
                          <p className="mt-1 text-xs">{cell.validationReason}</p>
                        )}
                        {cell.reviewedPages.map((page) => (
                          <a
                            key={page.url}
                            href={page.url}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-1 block break-all text-xs text-emerald-900 underline"
                          >
                            {page.url}
                          </a>
                        ))}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </section>
        </>
      )}
    </section>
  );
}
