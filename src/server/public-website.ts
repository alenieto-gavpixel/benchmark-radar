import { resolve4, resolve6 } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { isPublicIpAddress, normalizePublicWebUrl } from "@/server/urls";
import { logSuggestionFailure } from "@/server/competitor-suggestion-errors";

export type WebsiteFailureReason =
  | "website_dns"
  | "website_timeout"
  | "website_unsafe"
  | "website_not_found"
  | "website_server_error"
  | "website_redirect"
  | "website_unreachable";

export type WebsiteVerification =
  | { ok: true }
  | { ok: false; reason: WebsiteFailureReason };

class WebsiteVerificationError extends Error {
  constructor(readonly reason: WebsiteFailureReason, message: string, readonly original?: unknown) {
    super(message);
  }
}

type Address = { address: string; family: 4 | 6 };
type SiteResponse = { status: number; location?: string; body?: string };
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

async function publicAddresses(url: URL): Promise<Address[]> {
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const family = isIP(hostname);
  if (family === 4 || family === 6) {
    if (!isPublicIpAddress(hostname)) throw new WebsiteVerificationError("website_unsafe", "La dirección no es pública.");
    return [{ address: hostname, family }];
  }
  const results = await Promise.allSettled([resolve4(hostname), resolve6(hostname)]);
  const addresses: Address[] = [];
  for (const [index, result] of results.entries()) {
    if (result.status === "rejected") {
      const error = result.reason;
      if (error instanceof Error && "code" in error && (error.code === "ENODATA" || error.code === "ENOTFOUND")) continue;
      throw new WebsiteVerificationError("website_dns", "No se pudo resolver el dominio.", error);
    }
    const expectedFamily = index === 0 ? 4 : 6;
    for (const address of result.value) {
      if (isIP(address) !== expectedFamily || !isPublicIpAddress(address)) {
        throw new WebsiteVerificationError("website_unsafe", "El sitio no resuelve exclusivamente a direcciones públicas.");
      }
      addresses.push({ address, family: expectedFamily });
    }
  }
  if (addresses.length === 0) throw new WebsiteVerificationError("website_dns", "El dominio no tiene direcciones disponibles.");
  return addresses;
}

function requestAddress(url: URL, method: "HEAD" | "GET", { address, family }: Address): Promise<SiteResponse> {
  return new Promise((resolve, reject) => {
    const request = (url.protocol === "https:" ? httpsRequest : httpRequest)(url, {
      method,
      headers: { "user-agent": USER_AGENT, ...(method === "GET" ? { range: "bytes=0-0" } : {}) },
      family,
      lookup: (_host, _options, callback) => callback(null, address, family),
      signal: AbortSignal.timeout(8000),
    }, (response) => {
      const status = response.statusCode ?? 0;
      const location = response.headers.location;
      if (method === "GET" && (status === 404 || status === 410 || status >= 500)) {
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

async function check(url: URL, method: "HEAD" | "GET"): Promise<SiteResponse> {
  if (url.port && url.port !== "80" && url.port !== "443") {
    throw new WebsiteVerificationError("website_unsafe", "El sitio usa un puerto no permitido.");
  }
  const addresses = await publicAddresses(url);
  let lastError: unknown;
  for (const address of addresses) {
    try {
      return await requestAddress(url, method, address);
    } catch (error) {
      lastError = error;
    }
  }
  const timedOut = lastError instanceof Error && (lastError.name === "AbortError" || lastError.name === "TimeoutError");
  throw new WebsiteVerificationError(timedOut ? "website_timeout" : "website_unreachable", "El sitio no respondió.", lastError);
}

export async function verifyPublicWebsite(value: string): Promise<WebsiteVerification> {
  try {
    let url: URL;
    try {
      url = normalizePublicWebUrl(value);
    } catch (error) {
      throw new WebsiteVerificationError("website_unsafe", "La URL no pertenece a un sitio público.", error);
    }
    const visited = new Set<string>();
    for (let redirects = 0; redirects <= 5; redirects += 1) {
      if (visited.has(url.toString())) throw new WebsiteVerificationError("website_redirect", "El sitio tiene un ciclo de redirecciones.");
      visited.add(url.toString());
      let head: SiteResponse | undefined;
      try {
        head = await check(url, "HEAD");
      } catch (error) {
        if (!(error instanceof WebsiteVerificationError) || ["website_dns", "website_unsafe"].includes(error.reason)) throw error;
      }
      let response = head;
      if (!head || head.status >= 400 || head.status < 200) {
        try {
          response = await check(url, "GET");
        } catch (error) {
          if (head && head.status >= 400 && head.status < 500 && head.status !== 404 && head.status !== 410 &&
              error instanceof WebsiteVerificationError && ["website_timeout", "website_unreachable"].includes(error.reason)) {
            return { ok: true };
          }
          throw error;
        }
      }
      if (!response) throw new WebsiteVerificationError("website_unreachable", "El sitio no respondió.");
      if (response.status >= 500 && (!head || head.status < 500)) response = await check(url, "GET");
      if ([301, 302, 303, 307, 308].includes(response.status) && response.location) {
        try {
          url = normalizePublicWebUrl(new URL(response.location, url).toString());
        } catch (error) {
          throw new WebsiteVerificationError("website_unsafe", "La redirección no apunta a un sitio público.", error);
        }
        continue;
      }
      if (response.status === 404 || response.status === 410 || response.status >= 500 || response.status < 200) {
        const reason = response.status === 404 || response.status === 410 ? "website_not_found" :
          response.status >= 500 ? "website_server_error" : "website_unreachable";
        const error = Object.assign(new Error("El sitio no respondió correctamente."), {
          status: response.status,
          ...(response.body !== undefined ? { response: { data: response.body } } : {}),
        });
        throw new WebsiteVerificationError(reason, error.message, error);
      }
      return { ok: true };
    }
    throw new WebsiteVerificationError("website_redirect", "El sitio excede el máximo de redirecciones.");
  } catch (error) {
    logSuggestionFailure("website", error instanceof WebsiteVerificationError ? error.original ?? error : error);
    return { ok: false, reason: error instanceof WebsiteVerificationError ? error.reason : "website_unreachable" };
  }
}
