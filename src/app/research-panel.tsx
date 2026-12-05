"use client";

import { useEffect, useState } from "react";
import { z } from "zod";
import {
  ApiErrorSchema,
  CompetitorsResponseSchema,
  MapResearchResponseSchema,
  MatrixCellSchema,
  MatrixResponseSchema,
  normalizeDimensionKey,
  ProjectInsightsResponseSchema,
  ScrapeResearchResponseSchema,
  type Brief,
  type CachedPageSchema,
  type CompetitorInput,
  type MapCompetitorResultSchema,
  type ScrapePageResultSchema,
} from "@/lib/schemas";
import {
  buildCsvExport,
  buildMarkdownExport,
  buildResearchExportFilename,
} from "@/lib/research-export";

type CachedPage = z.infer<typeof CachedPageSchema>;
type MapCompetitorResult = z.infer<typeof MapCompetitorResultSchema>;
type ScrapePageResult = z.infer<typeof ScrapePageResultSchema>;
type MatrixCell = z.infer<typeof MatrixCellSchema>;
type ProjectInsightsResponse = z.infer<typeof ProjectInsightsResponseSchema>;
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
): Promise<z.infer<TSchema>> {
  const response = await fetch(url, init);
  let payload: unknown;

  try {
    payload = await response.json();
  } catch {
    throw new Error("El servidor devolvió una respuesta inválida.");
  }

  if (!response.ok) {
    const parsedError = ApiErrorSchema.safeParse(payload);
    throw new Error(
      parsedError.success
        ? parsedError.data.error
        : "No se pudo completar la solicitud.",
    );
  }

  return schema.parse(payload);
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

function seededReview(
  competitors: Array<{
    id: string;
    name: string;
    website: string;
    canonicalWebsite: string | null;
  }>,
  cachedPages: CachedPage[],
  brief: Brief,
): ReviewCompetitor[] {
  return competitors.map((competitor) => ({
    competitorId: competitor.id,
    name: competitor.name,
    website: competitor.website,
    canonicalWebsite: competitor.canonicalWebsite ?? competitor.website,
    mapUrlCount: null,
    acceptedUrlCount: null,
    pages: cachedPages
      .filter((page) => page.competitorId === competitor.id)
      .map((page) => ({
        url: page.url,
        dimensions: page.dimensions.filter((dimension) =>
          brief.dimensions.includes(dimension),
        ),
        selected: false,
        source: "Guardada",
      })),
    error: null,
  }));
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
  onToggle: (url: string) => void;
  onRemove: (url: string) => void;
  onAddDimension: (url: string, dimension: string) => void;
}) {
  const [dimensionByUrl, setDimensionByUrl] = useState<Record<string, string>>({});
  const [manualUrl, setManualUrl] = useState("");
  const [manualDimension, setManualDimension] = useState(brief.dimensions[0] ?? "");
  const [formError, setFormError] = useState("");

  function addManualPage(event: React.FormEvent<HTMLFormElement>) {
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
      setFormError("Ingresa una URL completa y válida.");
      return;
    }

    url.hash = "";
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username.length > 0 ||
      url.password.length > 0 ||
      (!isSameDomain(url, website) && !isSameDomain(url, canonicalWebsite))
    ) {
      setFormError("La URL manual debe usar HTTP o HTTPS y pertenecer al mismo dominio.");
      return;
    }
    if (entry.pages.some((page) => page.url === url.toString())) {
      setFormError("Esa página ya está en la selección.");
      return;
    }

    onAddDimension(url.toString(), manualDimension);
    setManualUrl("");
  }

  return (
    <section className="rounded-2xl border border-zinc-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h4 className="font-semibold text-zinc-950">{entry.name}</h4>
          <p className="mt-1 break-all text-xs text-zinc-500">{entry.website}</p>
        </div>
      </div>

      {entry.error && (
        <p role="alert" className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          No se pudo proponer páginas: {entry.error}
        </p>
      )}
      {entry.mapUrlCount !== null && (
        <p className="mt-3 text-xs text-zinc-600">
          Map: {entry.mapUrlCount} URLs recibidas; {entry.acceptedUrlCount} URLs del dominio aceptadas.
        </p>
      )}

      <ul className="mt-4 space-y-3">
        {entry.pages.map((page) => {
          const cachedPage = cachedPages.find(
            (cached) =>
              cached.competitorId === entry.competitorId && cached.url === page.url,
          );
          const missingDimensions = page.dimensions.length === 0;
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
                  aria-label={`Seleccionar ${page.url}`}
                  onChange={() => onToggle(page.url)}
                  className="mt-1 size-4 accent-emerald-800"
                />
                <div className="min-w-0 flex-1">
                  <a
                    href={page.url}
                    target="_blank"
                    rel="noreferrer"
                    className="break-all text-sm font-medium text-emerald-800 underline"
                  >
                    {page.url}
                  </a>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-zinc-100 px-2.5 py-1 text-xs text-zinc-700">
                      {page.source}
                    </span>
                    {cachedPage && (
                      <span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs text-blue-800">
                        Guardada · {cachedPage.characterCount.toLocaleString()} caracteres ·{" "}
                        {new Date(cachedPage.fetchedAt).toLocaleDateString()}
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
                          Asignar dimensión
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
                            onAddDimension(
                              page.url,
                              dimensionByUrl[page.url] ?? brief.dimensions[0],
                            )
                          }
                          className="text-xs font-semibold text-emerald-800 underline disabled:opacity-50"
                        >
                          Asignar
                        </button>
                      </>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onRemove(page.url)}
                  className="shrink-0 text-xs font-semibold text-red-700 underline disabled:opacity-50"
                >
                  Quitar
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      <form onSubmit={addManualPage} className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto_auto]">
        <label className="text-xs font-medium text-zinc-700">
          Agregar URL del mismo dominio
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
          Dimensión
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
          Agregar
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
  const statusLabels: Record<MatrixCell["status"], string> = {
    encontrado: "Encontrado",
    parcial: "Parcial",
    no_encontrado: "No encontrado",
    evidencia_no_verificada: "Evidencia no verificada",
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
              {competitor?.name ?? "Competidor"} — {citation.dimension}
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
                Fuente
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
}: {
  projectId: string;
  projectName: string;
  brief: Brief;
}) {
  const [competitors, setCompetitors] = useState<CompetitorInput[]>([]);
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
    )
      .then((response) => {
        if (active) {
          setCompetitors(response.competitors);
          setCachedPages(response.cachedPages);
          setReview(seededReview(response.competitors, response.cachedPages, brief));
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(errorText(cause, "No se pudieron cargar los competidores."));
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
    )
      .then((response) => {
        if (active) {
          setMatrixCells(response.cells);
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setMatrixError(
            errorText(cause, "No se pudo cargar la matriz guardada."),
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
            errorText(cause, "No se pudieron cargar los insights guardados."),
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
    setReview(seededReview(response.competitors, response.cachedPages, brief));
  }

  async function saveCompetitorList(): Promise<z.infer<typeof CompetitorsResponseSchema>> {
    if (competitors.length > 4) {
      throw new Error("Puedes cargar como máximo 4 competidores.");
    }
    const response = await apiRequest(
      `/api/projects/${projectId}/competitors`,
      CompetitorsResponseSchema,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ competitors }),
      },
    );
    applySavedCompetitors(response);
    await reloadProjectInsights();
    return response;
  }

  async function reloadProjectInsights() {
    try {
      const response = await apiRequest(
        `/api/projects/${projectId}/research/insights`,
        ProjectInsightsResponseSchema,
      );
      setInsightsState(response);
      setInsightsError("");
    } catch (cause) {
      setInsightsError(
        errorText(cause, "No se pudieron cargar los insights guardados."),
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
      setError(errorText(cause, "No se pudieron guardar los competidores."));
    } finally {
      setBusy(false);
    }
  }

  async function mapAndProposePages() {
    setBusy(true);
    setError("");
    setScrapeResults([]);
    setRetryPages([]);
    try {
      if (competitors.length < 3 || competitors.length > 4) {
        throw new Error("Agrega entre 3 y 4 competidores antes de continuar.");
      }

      const saved = await saveCompetitorList();
      const response = await apiRequest(
        `/api/projects/${projectId}/research/map`,
        MapResearchResponseSchema,
        { method: "POST" },
      );
      const mappedById = new Map(
        response.competitors.map((item: MapCompetitorResult) => [item.competitorId, item]),
      );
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
      setError(errorText(cause, "No se pudieron mapear los sitios."));
    } finally {
      setBusy(false);
    }
  }

  function togglePage(competitorId: string, url: string) {
    setReview((current) =>
      current.map((entry) =>
        entry.competitorId !== competitorId
          ? entry
          : {
              ...entry,
              pages: entry.pages.map((page) =>
                page.url === url ? { ...page, selected: !page.selected } : page,
              ),
            },
      ),
    );
  }

  function removePage(competitorId: string, url: string) {
    setReview((current) =>
      current.map((entry) =>
        entry.competitorId !== competitorId
          ? entry
          : { ...entry, pages: entry.pages.filter((page) => page.url !== url) },
      ),
    );
    setRetryPages((current) =>
      current.filter(
        (page) => page.competitorId !== competitorId || page.url !== url,
      ),
    );
  }

  function addPage(competitorId: string, url: string, dimension: string) {
    setReview((current) =>
      current.map((entry) => {
        if (entry.competitorId !== competitorId) {
          return entry;
        }
        const existing = entry.pages.find((page) => page.url === url);
        if (existing) {
          return {
            ...entry,
            pages: entry.pages.map((page) =>
              page.url === url
                ? {
                    ...page,
                    dimensions: [...new Set([...page.dimensions, dimension])],
                    selected: true,
                  }
                : page,
            ),
          };
        }
        return {
          ...entry,
          pages: [
            ...entry.pages,
            { url, dimensions: [dimension], selected: true, source: "Manual" },
          ],
        };
      }),
    );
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
  const isBusy = busy || extracting;
  const matrixStatusCounts = {
    encontrado: matrixCells.filter((cell) => cell.status === "encontrado").length,
    parcial: matrixCells.filter((cell) => cell.status === "parcial").length,
    no_encontrado: matrixCells.filter((cell) => cell.status === "no_encontrado").length,
    evidencia_no_verificada: matrixCells.filter(
      (cell) => cell.status === "evidencia_no_verificada",
    ).length,
  };
  const unassociatedMatrixCells = matrixCells.filter(
    (cell) =>
      !brief.dimensions.some(
        (dimension) =>
          normalizeDimensionKey(dimension) === normalizeDimensionKey(cell.dimension),
      ),
  );

  async function scrapePages(
    pages: ScrapePageRequest[],
    refresh: boolean,
    mergeResults: boolean,
  ) {
    if (pages.length === 0) {
      setError("Selecciona al menos una página.");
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
      );
      setCachedPages(saved.cachedPages);
    } catch (cause) {
      setError(errorText(cause, "No se pudieron leer las páginas."));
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
      setInsightsError("Extrae la matriz antes de generar los insights.");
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
          body: JSON.stringify({ confirmed: true, expectedCalls: 1 }),
        },
      );
      setInsightsState(response);
    } catch (cause) {
      setInsightsError(
        errorText(cause, "No se pudieron generar los insights."),
      );
    } finally {
      setGeneratingInsights(false);
    }
  }

  function downloadResearchExport(format: "markdown" | "csv") {
    const insights = insightsState?.insights;
    if (!insights) {
      setInsightsError("Genera insights actuales antes de exportar.");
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
      ? buildCsvExport(exportData)
      : buildMarkdownExport(exportData);
    const blob = new Blob([contents], {
      type: isCsv ? "text/csv;charset=utf-8" : "text/markdown;charset=utf-8",
    });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = buildResearchExportFilename(
      projectName,
      isCsv ? "csv" : "md",
    );
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }

  async function downloadExcelExport() {
    if (!insightsState?.insights) {
      setInsightsError("Genera insights actuales antes de exportar.");
      return;
    }

    setInsightsError("");
    setExportingExcel(true);
    try {
      const response = await fetch(
        `/api/projects/${projectId}/research/export`,
        { cache: "no-store" },
      );
      if (!response.ok) {
        const payload: unknown = await response.json().catch(() => null);
        const parsedError = ApiErrorSchema.safeParse(payload);
        throw new Error(
          parsedError.success
            ? parsedError.data.error
            : "No se pudo generar el archivo Excel.",
        );
      }

      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = buildResearchExportFilename(projectName, "xlsx");
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (cause) {
      setInsightsError(
        errorText(cause, "No se pudo generar el archivo Excel."),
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
          ? "Guarda al menos una página leída para ese competidor antes de extraer."
          : "Guarda al menos una página leída para cada competidor antes de extraer.",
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
      );
      setMatrixCells(response.cells);
      await reloadProjectInsights();
    } catch (cause) {
      setMatrixError(
        errorText(cause, "No se pudo extraer la matriz."),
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
          Competidores y páginas públicas
        </p>
        <h3 className="mt-2 text-2xl font-semibold text-zinc-950">
          Revisa las fuentes antes de leerlas
        </h3>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-zinc-600">
          Guarda de 3 a 4 competidores. El map se limita a 150 URLs por dominio;
          Claude propondrá hasta 5 páginas por competidor según las dimensiones del brief.
          Puedes ajustar la selección antes del scrape.
        </p>
      </div>

      {error && (
        <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </p>
      )}

      {loading ? (
        <p className="mt-5 text-sm text-zinc-600">Cargando competidores...</p>
      ) : (
        <>
          <div className="mt-5 space-y-3">
            {competitors.map((competitor, index) => (
              <div
                key={competitor.id ?? `new-${index}`}
                className="grid gap-3 rounded-xl border border-zinc-200 bg-zinc-50 p-4 sm:grid-cols-[1fr_2fr_auto]"
              >
                <label className="text-xs font-medium text-zinc-700">
                  Nombre
                  <input
                    required
                    value={competitor.name}
                    onChange={(event) => updateCompetitor(index, "name", event.target.value)}
                    className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm"
                  />
                </label>
                <label className="text-xs font-medium text-zinc-700">
                  URL del sitio
                  <input
                    type="url"
                    required
                    value={competitor.website}
                    placeholder="https://ejemplo.com"
                    onChange={(event) => updateCompetitor(index, "website", event.target.value)}
                    className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm"
                  />
                </label>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => removeCompetitor(index)}
                  className="self-end rounded-lg px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                >
                  Eliminar
                </button>
              </div>
            ))}
          </div>

          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={addCompetitor}
              disabled={isBusy || competitors.length >= 4}
              className="rounded-xl border border-zinc-300 px-4 py-2.5 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
            >
              Agregar competidor
            </button>
            <button
              type="button"
              onClick={() => void saveCompetitorChanges()}
              disabled={isBusy}
              className="rounded-xl border border-emerald-800 px-4 py-2.5 text-sm font-semibold text-emerald-900 hover:bg-emerald-50 disabled:opacity-50"
            >
              Guardar competidores
            </button>
            <button
              type="button"
              onClick={() => void mapAndProposePages()}
              disabled={isBusy || competitors.length < 3 || competitors.length > 4}
              className="rounded-xl bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"
            >
              {isBusy ? "Procesando..." : "Mapear y proponer páginas"}
            </button>
          </div>

          {competitors.length < 3 && (
            <p className="mt-3 text-xs text-zinc-500">
              Agrega al menos 3 competidores para iniciar el mapeo.
            </p>
          )}
          {competitors.length > 4 && (
            <p className="mt-3 text-xs text-zinc-500">
              Elimina competidores hasta dejar un máximo de 4.
            </p>
          )}

          {review.length > 0 && (
            <div className="mt-8 space-y-4">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                <p className="font-semibold text-emerald-950">
                  Revisión: {selectedPages.length}{" "}
                  {selectedPages.length === 1 ? "página seleccionada" : "páginas seleccionadas"} en total
                </p>
                <p className="mt-1 text-sm text-emerald-900">
                  Las páginas guardadas se reutilizan sin llamar a Firecrawl, salvo que elijas refrescarlas.
                  {selectedCachedPages > 0 &&
                    ` ${selectedCachedPages} de la selección ya están guardadas.`}
                </p>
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
                    ? "Extrayendo matriz..."
                    : busy
                      ? "Leyendo páginas..."
                      : "Confirmar y leer páginas"}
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
                    Refrescar selección ({selectedPages.length})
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
                      ? "Reintentando páginas..."
                      : `Reintentar páginas fallidas (${retryPages.length})`}
                  </button>
                )}
              </div>
            </div>
          )}

          {scrapeResults.length > 0 && (
            <div className="mt-8" aria-live="polite">
              <h4 className="font-semibold text-zinc-950">Resultado por página</h4>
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
                        {result.status}
                      </span>
                      {result.cached && (
                        <span className="text-xs text-zinc-600">desde caché</span>
                      )}
                      <span className="text-sm text-zinc-700">
                        {result.characterCount.toLocaleString()} caracteres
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
                        Alerta: la página tiene menos de 500 caracteres.
                      </p>
                    )}
                    {result.error && (
                      <p className="mt-2 text-sm text-red-800">{result.error}</p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <section className="mt-10 border-t border-zinc-200 pt-8">
            <p className="text-sm font-semibold uppercase tracking-[0.18em] text-emerald-800">
              Extracción y matriz
            </p>
            <h4 className="mt-2 text-xl font-semibold text-zinc-950">
              Evidencia por competidor y dimensión
            </h4>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-zinc-600">
              Se hará una llamada inicial por competidor, usando únicamente sus
              páginas guardadas y las dimensiones del brief. Si Claude alcanza
              max_tokens, la extracción se divide en grupos; si faltan dimensiones,
              se reintentan una sola vez. La matriz guardada se carga sin volver a
              llamar a Claude.
            </p>
            <p className="mt-3 text-sm font-medium text-zinc-800">
              Cuando todos tengan páginas guardadas, se harán {expectedCallCount}{" "}
              {expectedCallCount === 1 ? "llamada inicial" : "llamadas iniciales"} a
              Claude. La división por límite de salida o los reintentos por
              dimensiones faltantes pueden añadir llamadas.
            </p>
            {!extractionReady && competitorsMissingPages.length > 0 && (
              <p className="mt-2 text-sm text-amber-800">
                Guarda al menos una página leída para cada competidor. Falta:{" "}
                {competitorsMissingPages.map((item) => item.name || "Sin nombre").join(", ")}.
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
                  ? "Extrayendo..."
                  : matrixCells.length > 0
                    ? `Re-extraer matriz (${expectedCallCount} iniciales; posibles llamadas adicionales)`
                    : `Confirmar extracción (${expectedCallCount} iniciales; posibles llamadas adicionales)`}
              </button>
            )}

            {expectedCallCount > 0 && (
              <div className="mt-5 rounded-xl border border-zinc-200 p-4">
                <h5 className="font-semibold text-zinc-900">
                  Extraer o re-extraer un competidor
                </h5>
                <p className="mt-1 text-sm text-zinc-600">
                  Cada acción hace 1 llamada inicial a Claude. Si se alcanza el
                  límite de salida o faltan dimensiones, puede hacer llamadas
                  adicionales. Solo se reemplazan las celdas de ese competidor.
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
                          ? "Extrayendo..."
                          : `${hasCells ? "Re-extraer" : "Extraer"} solo ${competitor.name || "competidor"} (1 inicial; posibles adicionales)`}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {matrixCells.length > 0 && (
              <>
                <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950">
                  Encontrado: {matrixStatusCounts.encontrado} · Parcial:{" "}
                  {matrixStatusCounts.parcial} · No encontrado:{" "}
                  {matrixStatusCounts.no_encontrado} · Evidencia no verificada:{" "}
                  {matrixStatusCounts.evidencia_no_verificada}
                </div>
                <div className="mt-4 overflow-x-auto rounded-xl border border-zinc-200">
                  <table className="min-w-full border-collapse text-left text-sm">
                    <thead className="bg-zinc-100 text-zinc-800">
                      <tr>
                        <th className="sticky left-0 min-w-40 border-b border-zinc-200 bg-zinc-100 p-3">
                          Competidor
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
                                  Sin resultado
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
                              encontrado: "Encontrado",
                              parcial: "Parcial",
                              no_encontrado: "No encontrado",
                              evidencia_no_verificada: "Evidencia no verificada",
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
                                      ? "Cita propuesta, no verificada: "
                                      : ""}
                                    “{cell.evidence}”
                                  </blockquote>
                                )}
                                {cell.validationReason && (
                                  <p className="mt-2 text-xs text-red-800">
                                    Motivo: {cell.validationReason}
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
                                        Leída{" "}
                                        {new Date(page.fetchedAt).toLocaleDateString()}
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
                      Respuestas con dimensión no reconocida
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
                            )?.name ?? "Competidor"} · {cell.dimension}
                          </p>
                          <p className="mt-1">{cell.value}</p>
                          {cell.validationReason && (
                            <p className="mt-1 text-xs">
                              Motivo: {cell.validationReason}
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
              Insights y exportación
            </p>
            <h4 className="mt-2 text-xl font-semibold text-zinc-950">
              Respuesta basada en la matriz
            </h4>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-zinc-600">
              Claude analizará la pregunta de investigación y las celdas guardadas.
              Antes de generar, confirma 1 llamada. Al recargar se reutiliza el
              resultado; si cambia el brief o la matriz, quedará desactualizado.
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
                La matriz o el brief cambió desde que se generaron los insights.
                Genera un resultado actualizado para volver a exportar.
              </p>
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
                  ? "Cargando insights..."
                  : generatingInsights
                    ? "Generando..."
                    : currentInsights
                      ? "Re-generar insights (1 llamada a Claude)"
                      : "Confirmar generación (1 llamada a Claude)"}
              </button>
              {currentInsights && !loading && matrixCells.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => downloadResearchExport("markdown")}
                    disabled={generatingInsights}
                    className="rounded-xl border border-zinc-300 px-4 py-2.5 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
                  >
                    Exportar Markdown
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadResearchExport("csv")}
                    disabled={generatingInsights}
                    className="rounded-xl border border-zinc-300 px-4 py-2.5 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
                  >
                    Exportar CSV (UTF-8)
                  </button>
                  <button
                    type="button"
                    onClick={() => void downloadExcelExport()}
                    disabled={generatingInsights || exportingExcel}
                    className="rounded-xl border border-zinc-300 px-4 py-2.5 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
                  >
                    {exportingExcel ? "Generando Excel..." : "Exportar Excel"}
                  </button>
                </>
              )}
            </div>
            {!insightsLoading && !insightsMatrixReady && (
              <p className="mt-2 text-sm text-amber-800">
                Guarda una celda para cada dimensión del brief y competidor antes
                de generar insights.
              </p>
            )}

            {currentInsights && (
              <div className="mt-6 space-y-5">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                  <h5 className="font-semibold text-emerald-950">
                    {currentInsights.answerability.status === "sufficient"
                      ? "Evidencia suficiente para responder"
                      : "Evidencia insuficiente para responder"}
                  </h5>
                  <p className="mt-2 text-sm leading-6 text-emerald-950">
                    {currentInsights.answerability.explanation}
                  </p>
                  {currentInsights.answerability.includesPartialEvidence && (
                    <p className="mt-2 text-sm font-medium text-amber-900">
                      La respuesta se basa en una o más celdas con estado Parcial.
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
                    ["Hallazgos", currentInsights.findings],
                    ["Brechas", currentInsights.gaps],
                    ["Oportunidades", currentInsights.opportunities],
                  ] as const
                ).map(([heading, items]) => (
                  <div key={heading}>
                    <h5 className="font-semibold text-zinc-950">{heading}</h5>
                    {items.length === 0 ? (
                      <p className="mt-2 text-sm text-zinc-600">
                        No hay elementos respaldados por la matriz.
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
                                Este punto se basa en una o más celdas con estado
                                Parcial.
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
                  Generado el{" "}
                  {new Date(currentInsights.generatedAt).toLocaleString()}
                </p>
              </div>
            )}

            {insightsState && insightsState.manualReview.length > 0 && (
              <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-4">
                <h5 className="font-semibold text-amber-950">
                  Validación manual ({insightsState.manualReview.length})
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
                          <strong>{competitor?.name ?? "Competidor"}</strong> ·{" "}
                          {cell.dimension} · {cell.status.replaceAll("_", " ")}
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
