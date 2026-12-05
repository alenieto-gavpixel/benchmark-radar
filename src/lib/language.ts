import { z } from "zod";
import type { Brief } from "@/lib/schemas";

export const AppLocaleSchema = z.enum(["es", "en"]);
export type AppLocale = z.infer<typeof AppLocaleSchema>;
export const ResearchLanguageSchema = AppLocaleSchema;
export type ResearchLanguage = AppLocale;

export function normalizeResearchLanguage(value: unknown): ResearchLanguage {
  if (typeof value !== "string") {
    return "es";
  }

  const normalized = value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();

  if (
    normalized === "en" ||
    normalized === "english" ||
    normalized === "ingles" ||
    normalized === "eng"
  ) {
    return "en";
  }

  return "es";
}

export function getResearchLanguage(brief: Brief): ResearchLanguage {
  const answer = brief.qa.find(
    (item) => item.question.trim().toLowerCase() === "idioma",
  )?.answer;
  return normalizeResearchLanguage(answer);
}

export function researchLanguagePromptName(language: ResearchLanguage): string {
  return language === "en" ? "English" : "Spanish";
}

export function researchLanguageDisplayName(
  language: ResearchLanguage,
  interfaceLocale: AppLocale,
): string {
  if (interfaceLocale === "en") {
    return language === "en" ? "English" : "Spanish";
  }
  return language === "en" ? "Inglés" : "Español";
}
