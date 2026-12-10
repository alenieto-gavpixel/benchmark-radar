import { normalizePublicWebUrl } from "@/server/urls";

type InterviewCompetitor = { name: string; website: string };

function publicUrl(value: string): URL | null {
  if (value.length > 2000) {
    return null;
  }
  try {
    return normalizePublicWebUrl(value);
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === "Ingresa una URL pública válida." ||
        error.message === "La URL debe usar HTTP o HTTPS y pertenecer a un dominio público.")
    ) {
      return null;
    }
    throw error;
  }
}

export function parseInterviewCompetitors(answer: string, limit = 4): {
  competitors: InterviewCompetitor[];
  truncated: boolean;
} {
  const lines = answer.split(/\r\n|\r|\n/).map((line) => line.trim()).filter(Boolean);
  const competitors = lines.slice(0, limit).map((line) => {
    const urlOnly = publicUrl(line);
    if (urlOnly) {
      return { name: urlOnly.hostname.replace(/^www\./i, ""), website: urlOnly.toString() };
    }

    const joined = line.match(/^(.+)-(https?:\/\/.*)$/i);
    const joinedUrl = joined ? publicUrl(joined[2]) : null;
    if (joined && !/\s$/.test(joined[1]) && !joinedUrl) {
      return { name: line, website: "" };
    }
    const parts = (joined && joinedUrl ? joined : null) ??
      (!/^[a-z][a-z\d+.-]*:\/\//i.test(line)
        ? line.match(/^(.+?)\s*(?:—|–|:|\s+-\s+)\s*(.*)$/)
        : null);
    const name = parts ? parts[1].trim() : line;
    const url = parts ? publicUrl(parts[2].trim()) : null;
    return { name, website: url?.toString() ?? "" };
  });
  return { competitors, truncated: lines.length > limit };
}
