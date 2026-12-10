import { resolve4 } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList } from "node:net";
import { normalizePublicWebUrl } from "@/server/urls";
import { logSuggestionFailure } from "@/server/competitor-suggestion-errors";

const blocked = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10],
  ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16],
  ["192.31.196.0", 24], ["192.52.193.0", 24], ["192.88.99.0", 24], ["192.175.48.0", 24],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(address, prefix);
}

async function check(url: URL, method: "HEAD" | "GET"): Promise<{ status: number; location?: string; body?: string }> {
  if (url.port && url.port !== "80" && url.port !== "443") {
    throw new Error("El sitio usa un puerto no permitido.");
  }
  const addresses = await resolve4(url.hostname);
  if (addresses.length === 0 || addresses.some((address) => blocked.check(address))) {
    throw new Error("El sitio no resuelve exclusivamente a direcciones públicas.");
  }
  const address = addresses[0];
  return new Promise((resolve, reject) => {
    const request = (url.protocol === "https:" ? httpsRequest : httpRequest)(url, {
      method,
      headers: method === "GET" ? { range: "bytes=0-0" } : undefined,
      lookup: (_host, _options, callback) => callback(null, address, 4),
      signal: AbortSignal.timeout(8000),
    }, (response) => {
      const status = response.statusCode ?? 0;
      const location = response.headers.location;
      if (method === "GET" && status >= 400) {
        const chunks: Buffer[] = [];
        let length = 0;
        response.on("data", (chunk: Buffer) => {
          const part = Buffer.from(chunk).subarray(0, Math.max(0, 4000 - length));
          chunks.push(part);
          length += part.length;
          if (length >= 4000) response.destroy();
        });
        response.on("error", reject);
        response.on("close", () => resolve({ status, location, body: Buffer.concat(chunks).toString("utf8") }));
        return;
      }
      response.destroy();
      resolve({ status, location });
    });
    request.on("error", reject);
    request.end();
  });
}

export async function verifyPublicWebsite(value: string): Promise<boolean> {
  try {
    let url = normalizePublicWebUrl(value);
    const visited = new Set<string>();
    for (let redirects = 0; redirects <= 5; redirects += 1) {
      if (visited.has(url.toString())) {
        logSuggestionFailure("website", new Error("El sitio tiene un ciclo de redirecciones."));
        return false;
      }
      visited.add(url.toString());
      let response = await check(url, "HEAD");
      if ([403, 405, 501].includes(response.status)) response = await check(url, "GET");
      if ([301, 302, 303, 307, 308].includes(response.status) && response.location) {
        url = normalizePublicWebUrl(new URL(response.location, url).toString());
        continue;
      }
      if (response.status < 200 || response.status >= 300) {
        logSuggestionFailure("website", Object.assign(new Error("El sitio no respondió correctamente."), {
          status: response.status,
          ...(response.body !== undefined ? { response: { data: response.body } } : {}),
        }));
        return false;
      }
      return true;
    }
    logSuggestionFailure("website", new Error("El sitio excede el máximo de redirecciones."));
    return false;
  } catch (error) {
    logSuggestionFailure("website", error);
    return false;
  }
}
