import { describe, expect, it, vi } from "vitest";
import { buildCompetitorSuggestions } from "./competitor-suggestions";

const sources = Array.from({ length: 8 }, (_, index) =>
  `https://source.example/company${index + 1}`,
);
const candidate = (index: number) => ({
  name: `Company ${index}`,
  website: `https://company${index}.example/`,
  sourceUrl: sources[index - 1],
  reason: "A competing product",
  type: "directo" as const,
});

describe("competitor suggestions grounded in search", () => {
  it("rejects a source not returned by the search, even on the same domain", async () => {
    const verify = vi.fn().mockResolvedValue({ ok: true });
    const output = await buildCompetitorSuggestions(sources, {
      candidates: [
        { ...candidate(1), sourceUrl: "https://source.example/invented" },
        { ...candidate(1), sourceUrl: "http://localhost/private" },
        candidate(2),
      ],
    }, [], verify);
    expect(output.suggestions).toEqual([expect.objectContaining(candidate(2))]);
    expect(output.discarded).toBe(2);
    expect(output.discardedDetails).toEqual([
      { name: "Company 1", reason: "source_not_found" },
      { name: "Company 1", reason: "invalid_source" },
    ]);
    expect(verify).toHaveBeenCalledTimes(1);
  });

  it("excludes interview duplicates by name or domain and skips unreachable sites", async () => {
    const verify = vi.fn(async (url: string) => url.includes("company3")
      ? { ok: false as const, reason: "website_timeout" as const }
      : { ok: true as const });
    const output = await buildCompetitorSuggestions(sources, {
      candidates: [candidate(1), candidate(2), candidate(3), candidate(4)],
    }, [
      { name: "Company 1", website: "" },
      { name: "Another name", website: "https://www.company2.example/" },
    ], verify);
    expect(output.suggestions.map((item) => item.name)).toEqual(["Company 4"]);
    expect(output.discarded).toBe(3);
    expect(output.discardedDetails).toEqual([
      { name: "Company 1", reason: "duplicate" },
      { name: "Company 2", reason: "duplicate" },
      { name: "Company 3", reason: "website_timeout" },
    ]);
    expect(verify).toHaveBeenCalledTimes(2);
  });

  it("works without interview competitors and limits verified suggestions to six", async () => {
    const verify = vi.fn().mockResolvedValue({ ok: true });
    const output = await buildCompetitorSuggestions(sources, {
      candidates: sources.map((_, index) => candidate(index + 1)),
    }, [], verify);
    expect(output.suggestions).toHaveLength(6);
    expect(output.suggestions.map((item) => item.sourceUrl)).toEqual(sources.slice(0, 6));
    expect(output.discardedDetails).toEqual([
      { name: "Company 7", reason: "limit" },
      { name: "Company 8", reason: "limit" },
    ]);
  });

  it("does not accept an unsourced candidate even if its website responds", async () => {
    const verify = vi.fn().mockResolvedValue({ ok: true });
    const output = await buildCompetitorSuggestions([], { candidates: [candidate(1)] }, [], verify);
    expect(output.suggestions).toEqual([]);
    expect(verify).not.toHaveBeenCalled();
  });

  it("normalizes competitor hosts without requiring the official site to be a search result", async () => {
    const verify = vi.fn().mockResolvedValue({ ok: true });
    const output = await buildCompetitorSuggestions(sources, {
      candidates: [
        { ...candidate(1), website: "HTTP://WWW.Company1.Example/" },
        { ...candidate(2), website: "https://company1.example/path", name: "Different name" },
        candidate(3),
      ],
    }, [{ name: "Known", website: "https://WWW.COMPANY3.EXAMPLE/" }], verify);
    expect(output.suggestions.map((item) => item.name)).toEqual(["Company 1"]);
    expect(output.discardedDetails).toEqual([
      { name: "Company 3", reason: "duplicate" },
      { name: "Different name", reason: "duplicate" },
    ]);
  });
});
