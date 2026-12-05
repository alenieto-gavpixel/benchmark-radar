const METADATA_LINE =
  /^\s*(?:title|page title|description|url|canonical(?: url)?|source url|og:title|og:description|twitter:title)\s*:/i;

function isMetadataLine(line: string): boolean {
  return METADATA_LINE.test(line.replace(/[#*_`]/g, "").trim());
}

export function markdownBodyForEvidence(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  let start = 0;

  while (start < lines.length && !lines[start].trim()) {
    start += 1;
  }
  if (lines[start]?.trim() === "---") {
    const end = lines.findIndex(
      (line, index) => index > start && line.trim() === "---",
    );
    if (end > start) {
      start = end + 1;
    }
  }

  let skippedTitle = false;
  while (start < lines.length) {
    const line = lines[start].trim();
    if (!line || isMetadataLine(line) || /^<title>.*<\/title>$/i.test(line)) {
      start += 1;
      continue;
    }
    if (!skippedTitle && /^#\s+/.test(line)) {
      skippedTitle = true;
      start += 1;
      continue;
    }
    if (
      !skippedTitle &&
      start + 1 < lines.length &&
      /^=+\s*$/.test(lines[start + 1].trim())
    ) {
      skippedTitle = true;
      start += 2;
      continue;
    }
    break;
  }

  return lines.slice(start).join("\n").trim();
}
