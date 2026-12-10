import { describe, expect, it } from "vitest";
import { parseInterviewCompetitors } from "./interview-competitors";

describe("interview competitor suggestions", () => {
  it("parses supported separators and a URL without a name", () => {
    expect(parseInterviewCompetitors(
      "Uno — https://uno.example/precios\nDos - https://dos.example\nTres: https://tres.example\nhttps://www.cuatro.example",
    )).toEqual({
      competitors: [
        { name: "Uno", website: "https://uno.example/precios" },
        { name: "Dos", website: "https://dos.example/" },
        { name: "Tres", website: "https://tres.example/" },
        { name: "cuatro.example", website: "https://www.cuatro.example/" },
      ],
      truncated: false,
    });
  });

  it("keeps the name and leaves invalid or missing websites blank", () => {
    expect(parseInterviewCompetitors(
      "Sin sitio\nInvalido — no-es-una-url\nInterno: http://localhost\nIP - https://127.0.0.1",
    ).competitors).toEqual([
      { name: "Sin sitio", website: "" },
      { name: "Invalido", website: "" },
      { name: "Interno", website: "" },
      { name: "IP", website: "" },
    ]);
  });

  it("returns only the first four nonempty lines and reports truncation", () => {
    const result = parseInterviewCompetitors("\nUno\n\nDos\nTres\nCuatro\nCinco");
    expect(result.competitors.map((competitor) => competitor.name)).toEqual([
      "Uno", "Dos", "Tres", "Cuatro",
    ]);
    expect(result.truncated).toBe(true);
  });

  it("preserves hyphenated names and supports a hyphen without spaces before a URL", () => {
    expect(parseInterviewCompetitors(
      "Super-Corp\nSuper-Corp-https://super.example\nSuper-Corp-https://localhost\nSuper Corp-https://localhost",
    ).competitors)
      .toEqual([
        { name: "Super-Corp", website: "" },
        { name: "Super-Corp", website: "https://super.example/" },
        { name: "Super-Corp-https://localhost", website: "" },
        { name: "Super Corp-https://localhost", website: "" },
      ]);
  });
});
