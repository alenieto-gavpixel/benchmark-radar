import { describe, expect, it, vi } from "vitest";
import { buildCompetitorSuggestions } from "./competitor-suggestions";

const results = Array.from({ length: 8 }, (_, index) => ({
  url: `https://company${index + 1}.example/product`,
  title: `Company ${index + 1}`,
  description: "Product for businesses",
}));
const candidate = (index: number) => ({
  resultId: `result_${index}`,
  name: `Company ${index}`,
  reason: "A competing product",
  type: "directo" as const,
});

describe("competitor suggestions grounded in search", () => {
  it("rejects unknown results and invented names even when a result ID exists", async () => {
    const verify = vi.fn().mockResolvedValue(true);
    const output = await buildCompetitorSuggestions(results, {
      candidates: [
        { ...candidate(1), resultId: "result_99" },
        { ...candidate(1), resultId: "result_01" },
        { ...candidate(1), name: "Invented Company" },
        candidate(2),
      ],
    }, [], verify);
    expect(output.suggestions).toEqual([expect.objectContaining({
      name: "Company 2",
      website: results[1].url,
      sourceUrl: results[1].url,
    })]);
    expect(output.discarded).toBe(3);
    expect(verify).toHaveBeenCalledTimes(1);
  });

  it("excludes interview duplicates by name or domain and skips unreachable sites", async () => {
    const verify = vi.fn(async (url: string) => !url.includes("company3"));
    const output = await buildCompetitorSuggestions(results, {
      candidates: [candidate(1), candidate(2), candidate(3), candidate(4)],
    }, [
      { name: "Company 1", website: "" },
      { name: "Another name", website: "https://www.company2.example/" },
    ], verify);
    expect(output.suggestions.map((item) => item.name)).toEqual(["Company 4"]);
    expect(output.discarded).toBe(3);
    expect(verify).toHaveBeenCalledTimes(2);
  });

  it("works without interview competitors and limits verified suggestions to six", async () => {
    const verify = vi.fn().mockResolvedValue(true);
    const output = await buildCompetitorSuggestions(results, {
      candidates: results.map((_, index) => candidate(index + 1)),
    }, [], verify);
    expect(output.suggestions).toHaveLength(6);
    expect(output.suggestions.map((item) => item.sourceUrl)).toEqual(results.slice(0, 6).map((item) => item.url));
    expect(verify).toHaveBeenCalledTimes(8);
  });
});
