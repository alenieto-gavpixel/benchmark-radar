import { BlockList, isIP } from "node:net";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const blockedIpv4 = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10],
  ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16],
  ["192.31.196.0", 24], ["192.52.193.0", 24], ["192.88.99.0", 24], ["192.175.48.0", 24],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) {
  blockedIpv4.addSubnet(address, prefix);
}
const globalIpv6 = new BlockList();
globalIpv6.addSubnet("2000::", 3, "ipv6");
const blockedIpv6 = new BlockList();
for (const [address, prefix] of [
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16],
] as const) {
  blockedIpv6.addSubnet(address, prefix, "ipv6");
}

export function isPublicIpAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blockedIpv4.check(address, "ipv4");
  if (family === 6) return globalIpv6.check(address, "ipv6") && !blockedIpv6.check(address, "ipv6");
  return false;
}

export function normalizePublicWebUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Ingresa una URL pública válida.");
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username.length > 0 ||
    url.password.length > 0 ||
    (isIP(hostname) !== 0 ? !isPublicIpAddress(hostname) : !hostname.includes(".")) ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new Error("La URL debe usar HTTP o HTTPS y pertenecer a un dominio público.");
  }

  url.hash = "";
  return url;
}

function comparableHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, "");
}

export function isSameDomain(
  candidate: URL,
  website: URL,
  canonicalWebsite?: URL,
): boolean {
  const candidateHost = comparableHostname(candidate.hostname);
  const allowedHosts = [website, ...(canonicalWebsite ? [canonicalWebsite] : [])].map(
    (url) => comparableHostname(url.hostname),
  );
  return allowedHosts.some(
    (host) => candidateHost === host || candidateHost.endsWith(`.${host}`),
  );
}

export function normalizeMapUrl(value: string, website: URL): URL {
  let url: URL;
  try {
    url = new URL(value, website);
  } catch {
    throw new Error("Firecrawl devolvió una URL inválida.");
  }
  return normalizePublicWebUrl(url.toString());
}

export async function resolvePublicWebsite(value: string): Promise<URL> {
  let current = normalizePublicWebUrl(value);
  const visited = new Set<string>();

  for (let redirectCount = 0; redirectCount <= 5; redirectCount += 1) {
    const currentUrl = current.toString();
    if (visited.has(currentUrl)) {
      throw new Error("El sitio tiene un ciclo de redirecciones.");
    }
    visited.add(currentUrl);

    let response = await fetch(currentUrl, {
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });
    if ([403, 405, 501].includes(response.status)) {
      await response.body?.cancel();
      response = await fetch(currentUrl, {
        method: "GET",
        headers: { range: "bytes=0-0" },
        redirect: "manual",
        signal: AbortSignal.timeout(8000),
      });
    }

    const location = response.headers.get("location");
    const isRedirect = REDIRECT_STATUSES.has(response.status);
    await response.body?.cancel();

    if (!isRedirect || !location) {
      return current;
    }
    if (redirectCount === 5) {
      throw new Error("El sitio excede el máximo de redirecciones permitidas.");
    }

    current = normalizePublicWebUrl(new URL(location, current).toString());
  }

  return current;
}

export function normalizeUrlForComparison(value: string): string {
  return normalizePublicWebUrl(value).toString();
}
