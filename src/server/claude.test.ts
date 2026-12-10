import { afterEach, describe, expect, it, vi } from "vitest";
import { generateProjectInsights } from "@/server/claude";

const brief = {
  product: "Producto",
  problem: "Problema",
  segment: "Segmento",
  market: "Colombia",
  researchQuestion: "Pregunta",
  ownValueProp: "",
  ownPricing: "",
  dimensions: ["Propuesta de valor", "Segmento objetivo", "Funcionalidades clave", "Precios y planes"],
  qa: [],
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("guest Claude request accounting", () => {
  it("counts each SDK HTTP attempt, including an automatic retry", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    vi.stubEnv("ANTHROPIC_MODEL", "test-model");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response("rate limited", {
        status: 429,
        headers: { "retry-after": "0" },
      }))
      .mockResolvedValueOnce(Response.json({
        id: "test-message",
        type: "message",
        role: "assistant",
        content: [{ type: "text", text: "{}" }],
        model: "test-model",
        stop_reason: "end_turn",
        usage: { input_tokens: 1, output_tokens: 1 },
      }));
    vi.stubGlobal("fetch", fetchMock);
    const beforeCall = vi.fn();

    await generateProjectInsights({
      brief,
      language: "es",
      competitors: [],
      cells: [],
      beforeCall,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(beforeCall).toHaveBeenCalledTimes(2);
  });
});
