import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { loadEnvFile } from "node:process";
import Firecrawl from "@mendable/firecrawl-js";

const sites = [
  { url: "https://www.cobre.co", name: "cobre" },
  { url: "https://wompi.com", name: "wompi" },
  { url: "https://www.kushki.com", name: "kushki" },
  {
    url: "https://developers.payulatam.com/latam/es/docs.html",
    name: "payulatam-docs",
  },
  { url: "https://www.refacil.co", name: "refacil" },
];

loadEnvFile(".env.local");

const apiKey = process.env.FIRECRAWL_API_KEY;
if (!apiKey) {
  throw new Error("FIRECRAWL_API_KEY no está definido en .env.local");
}

const firecrawl = new Firecrawl({ apiKey });
const outputDirectory = resolve("data", "test");
await mkdir(outputDirectory, { recursive: true });

for (const site of sites) {
  let characterCount = 0;

  try {
    const result = await firecrawl.scrape(site.url, {
      formats: ["markdown"],
    });

    if (typeof result.markdown !== "string") {
      throw new Error("La respuesta no contiene markdown");
    }

    characterCount = result.markdown.length;
    await writeFile(
      resolve(outputDirectory, `${site.name}.md`),
      result.markdown,
      "utf8",
    );
    console.log(`OK | ${site.url} | ${characterCount} caracteres`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(
      `ERROR | ${site.url} | ${characterCount} caracteres | ${message.replaceAll(apiKey, "[redacted]")}`,
    );
  }
}
