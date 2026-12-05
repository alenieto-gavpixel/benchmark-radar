import { describe, expect, it, vi } from "vitest";
import {
  competitorIdentifier,
  createResearchIdentityMap,
  dimensionIdentifier,
  filterEligiblePages,
  inspectPageQuality,
  parseJsonWithPartialArrays,
  resolveCompetitorIdentity,
  resolveDimensionIdentity,
  resolveMatrixCitation,
  retryTruncatedOnce,
  validateExtractionCells,
  validateInsightResponse,
} from "@/lib/research-validation";

const competitor = {
  id: "4e89a197-f43c-4c87-8d85-06f35147c131",
  name: "Kushki",
};

function identities(dimensions: string[] = ["Segmento objetivo"]) {
  return createResearchIdentityMap({
    dimensions,
    competitors: [competitor],
  });
}

describe("research validation", () => {
  it("resolves dimension and competitor names despite accents, case, and spacing", () => {
    const map = identities(["Método de pago"]);
    expect(
      resolveDimensionIdentity("  MÉTODO   DE PAGO ", map.dimensions)?.id,
    ).toBe(dimensionIdentifier("Método de pago"));
    expect(
      resolveCompetitorIdentity("  KÚSHKI  ", map.competitors)?.id,
    ).toBe(competitorIdentifier(competitor.id));
  });

  it("keeps a valid extraction cell and marks omitted dimensions for review", () => {
    const map = identities(["Segmento objetivo", "Funcionalidades clave"]);
    const result = validateExtractionCells({
      competitorId: competitor.id,
      dimensions: map.dimensions,
      rawCells: [
        {
          dimensionId: "  SEGMENTO   OBJETIVO ",
          value: "Negocios de alto volumen",
          sourceUrl: "https://example.com/segment",
          evidence: "Soluciones para negocios de alto volumen",
          status: "encontrado",
        },
      ],
      pages: [
        {
          url: "https://example.com/segment",
          markdown:
            "---\ntitle: Segmento\n---\n# Segmento\n**Soluciones** para negocios de alto volumen",
          fetchedAt: "2026-12-05T12:00:00.000Z",
        },
      ],
    });

    expect(result.accepted).toBe(1);
    expect(result.rejected).toBe(1);
    expect(result.cells.find((cell) => cell.dimension === "Segmento objetivo")?.status)
      .toBe("encontrado");
    expect(result.cells.find((cell) => cell.dimension === "Funcionalidades clave"))
      .toMatchObject({
        status: "evidencia_no_verificada",
        validationReason: expect.stringContaining("no incluyó"),
      });
  });

  it("rejects citations whose wording is not present in the page", () => {
    const map = identities();
    const result = validateExtractionCells({
      competitorId: competitor.id,
      dimensions: map.dimensions,
      rawCells: [
        {
          dimensionId: map.dimensions[0].id,
          value: "Empresas medianas",
          sourceUrl: "https://example.com",
          evidence: "Empresas pequeñas",
          status: "parcial",
        },
      ],
      pages: [
        {
          url: "https://example.com/",
          markdown: "Segmento\nLa solución atiende a empresas medianas.",
          fetchedAt: "2026-12-05T12:00:00.000Z",
        },
      ],
    });
    expect(result.rejected).toBe(1);
    expect(result.cells[0].validationReason).toContain(
      "no aparece textualmente",
    );
  });

  it("keeps duplicate unknown dimensions as distinct review records", () => {
    const map = identities();
    const result = validateExtractionCells({
      competitorId: competitor.id,
      dimensions: map.dimensions,
      rawCells: ["dim_unknown", "dim_unknown"].map((dimensionId) => ({
        dimensionId,
        value: "Extra",
        sourceUrl: null,
        evidence: null,
        status: "no_encontrado",
      })),
      pages: [],
    });
    expect(result.cells.map((cell) => cell.dimension)).toEqual([
      "Segmento objetivo",
      "No reconocida: dim_unknown",
      "No reconocida: dim_unknown (2)",
    ]);
  });

  it("preserves a valid cell when another response for that dimension is malformed", () => {
    const map = identities();
    const dimensionId = map.dimensions[0].id;
    const result = validateExtractionCells({
      competitorId: competitor.id,
      dimensions: map.dimensions,
      rawCells: [
        {
          dimensionId,
          value: "Negocios",
          sourceUrl: "https://example.com/",
          evidence: "Atendemos negocios",
          status: "encontrado",
        },
        {
          dimensionId,
          value: "x".repeat(5001),
          sourceUrl: null,
          evidence: null,
          status: "no_encontrado",
        },
      ],
      pages: [
        {
          url: "https://example.com/",
          markdown: "Atendemos negocios",
          fetchedAt: "2026-12-05T12:00:00.000Z",
        },
      ],
    });

    expect(result.accepted).toBe(1);
    expect(result.rejected).toBe(1);
    expect(result.cells[0]).toMatchObject({
      dimension: "Segmento objetivo",
      status: "encontrado",
    });
    expect(result.cells[1]).toMatchObject({
      dimension: "Respuesta inválida: Segmento objetivo",
      status: "evidencia_no_verificada",
    });
  });

  it("rejects an insight citation to an unknown competitor without losing its reason", () => {
    const map = identities();
    const result = validateInsightResponse({
      identities: map,
      cells: [
        {
          competitorId: competitor.id,
          dimension: "Segmento objetivo",
          status: "encontrado",
        },
      ],
      raw: {
        answerability: {
          status: "sufficient",
          explanation: "La matriz permite responder.",
          citations: [
            {
              competitorId: "comp_00000000000000000000000000000000",
              dimensionId: map.dimensions[0].id,
            },
          ],
        },
        findings: [],
        gaps: [],
        opportunities: [],
      },
    });
    expect(result.validation.rejected).toBe(1);
    expect(result.validation.issues[0].reason).toContain("desconocido");
    expect(result.insights.answerability.status).toBe("insufficient");
  });

  it("allows a not-found citation only when it describes the reviewed pages", () => {
    const map = identities();
    const result = validateInsightResponse({
      identities: map,
      cells: [
        {
          competitorId: competitor.id,
          dimension: "Segmento objetivo",
          status: "no_encontrado",
        },
      ],
      raw: {
        answerability: {
          status: "insufficient",
          explanation:
            "El dato no se encontró en las páginas revisadas, por lo que no se puede comparar.",
          citations: [
            {
              competitorId: map.competitors[0].id,
              dimensionId: map.dimensions[0].id,
            },
          ],
        },
        findings: [],
        gaps: [],
        opportunities: [],
      },
    });
    expect(result.validation.rejected).toBe(0);
    expect(result.insights.answerability.citations).toEqual([
      { competitorId: competitor.id, dimension: "Segmento objetivo" },
    ]);
  });

  it("rejects unsupported claims based on a not-found cell", () => {
    const map = identities();
    const result = validateInsightResponse({
      identities: map,
      cells: [
        {
          competitorId: competitor.id,
          dimension: "Segmento objetivo",
          status: "no_encontrado",
        },
      ],
      raw: {
        answerability: {
          status: "sufficient",
          explanation: "El competidor no atiende a empresas pequeñas.",
          citations: [
            {
              competitorId: map.competitors[0].id,
              dimensionId: map.dimensions[0].id,
            },
          ],
        },
        findings: [],
        gaps: [],
        opportunities: [],
      },
    });
    expect(result.validation.rejected).toBe(1);
    expect(result.validation.issues[0].reason).toContain(
      "páginas revisadas",
    );
  });

  it("recovers complete Claude items from a truncated response and retries only once", async () => {
    const partial = parseJsonWithPartialArrays(
      '{"answerability":{"status":"insufficient","explanation":"Revisar la matriz","citations":[]},"findings":[{"text":"Hallazgo válido","citations":[{"competitorId":"comp_1","dimensionId":"dim_1"}]},{"text":',
      ["findings"],
      ["answerability"],
    );
    expect(partial.parseError).toContain("incompleto");
    expect(partial.value?.findings).toHaveLength(1);
    expect(partial.value?.answerability).toMatchObject({
      status: "insufficient",
    });

    const request = vi.fn<
      (retry: boolean) => Promise<{ stopReason: string | null; value: string }>
    >();
    request
      .mockResolvedValueOnce({ stopReason: "max_tokens", value: "partial" })
      .mockResolvedValueOnce({ stopReason: "end_turn", value: "complete" });
    const retried = await retryTruncatedOnce(request);
    expect(request).toHaveBeenCalledTimes(2);
    expect(retried.attempts.map((attempt) => attempt.value)).toEqual([
      "partial",
      "complete",
    ]);
  });

  it("excludes login, account, legal, and employment pages from a simulated site map", () => {
    const result = filterEligiblePages([
      { url: "https://example.com/login" },
      { url: "https://example.com/mi-cuenta" },
      { url: "https://example.com/legales/politica-de-privacidad" },
      { url: "https://example.com/careers" },
      { url: "https://example.com/product/transferencias" },
    ]);
    expect(result.accepted.map((page) => page.url)).toEqual([
      "https://example.com/product/transferencias",
    ]);
    expect(result.rejected).toHaveLength(4);
  });

  it("warns about short and cookie-wall pages without misclassifying Portuguese content", () => {
    expect(inspectPageQuality("Aceitar todos os cookies")).toMatchObject({
      shortContent: true,
      cookieWall: true,
    });
    const portugueseContent = "A plataforma oferece pagamentos e conciliação. ".repeat(
      20,
    );
    expect(inspectPageQuality(portugueseContent)).toMatchObject({
      shortContent: false,
      cookieWall: false,
    });
  });

  it("resolves exported citations to canonical dimension labels", () => {
    const cells = [
      {
        competitorId: competitor.id,
        dimension: "Segmento objetivo",
        value: "Empresas",
      },
    ];
    expect(
      resolveMatrixCitation(
        {
          competitorId: competitor.id,
          dimension: "  SEGMENTO   OBJETIVO ",
        },
        cells,
      ),
    ).toEqual(cells[0]);
  });
});
