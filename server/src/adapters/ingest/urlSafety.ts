// Copied from Graspnote backend/src/utils/urlSafety.ts (SSRF guard for crawling founder-supplied URLs).
import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import ipaddr from "ipaddr.js";
import {
  createBrotliDecompress,
  createGunzip,
  createInflate,
} from "node:zlib";

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata.google.internal",
]);

const BLOCKED_HOSTNAME_SUFFIXES = [
  ".localhost",
  ".local",
];

const PRIVATE_URL_ERROR =
  "Private and internal network URLs are not allowed.";
const DEFAULT_MAX_RESPONSE_BYTES = 15 * 1024 * 1024;
const DEFAULT_MAX_DECODED_RESPONSE_BYTES = 30 * 1024 * 1024;

interface ResolvedPublicUrl {
  parsedUrl: URL;
  address: string;
  family: 4 | 6;
}

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | Array<{ address: string; family: number }>,
  family?: number
) => void;

export interface PublicUrlFetchInit extends RequestInit {
  maxResponseBytes?: number;
  maxDecodedResponseBytes?: number;
}

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  const resolved = await resolveSafePublicUrl(rawUrl);
  return resolved.parsedUrl;
}

export async function fetchPublicUrl(
  rawUrl: string,
  init: PublicUrlFetchInit = {},
  maxRedirects = 5
): Promise<Response> {
  let currentUrl = await resolveSafePublicUrl(rawUrl);

  for (let redirectCount = 0; redirectCount <= maxRedirects; redirectCount++) {
    const response = await fetchPinnedUrl(currentUrl, init);

    if (!isRedirectStatus(response.status)) {
      return response;
    }

    const location = response.headers.get("location");
    if (!location) {
      throw new UnsafeUrlError("Redirect response missing location header.");
    }

    if (redirectCount === maxRedirects) {
      throw new UnsafeUrlError("Too many redirects while fetching URL.");
    }

    const nextUrl = new URL(location, currentUrl.parsedUrl).toString();
    currentUrl = await resolveSafePublicUrl(nextUrl);
  }

  throw new UnsafeUrlError("Too many redirects while fetching URL.");
}

async function resolveSafePublicUrl(rawUrl: string): Promise<ResolvedPublicUrl> {
  let parsedUrl: URL;

  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    throw new UnsafeUrlError("Invalid URL.");
  }

  if (!["http:", "https:"].includes(parsedUrl.protocol)) {
    throw new UnsafeUrlError("Only http and https URLs are allowed.");
  }

  const hostname = parsedUrl.hostname.trim().toLowerCase();

  if (!hostname) {
    throw new UnsafeUrlError("URL must include a hostname.");
  }

  if (isBlockedHostname(hostname)) {
    throw new UnsafeUrlError(PRIVATE_URL_ERROR);
  }

  if (isPrivateOrReservedIp(hostname)) {
    throw new UnsafeUrlError(PRIVATE_URL_ERROR);
  }

  const lookupResults = await lookupSafeAddresses(hostname);
  const preferred = lookupResults[0];

  return {
    parsedUrl,
    address: preferred.address,
    family: preferred.family as 4 | 6,
  };
}

async function lookupSafeAddresses(
  hostname: string
): Promise<Array<{ address: string; family: number }>> {
  let lookupResults;

  try {
    lookupResults = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new UnsafeUrlError("Could not resolve URL hostname.");
  }

  if (lookupResults.length === 0) {
    throw new UnsafeUrlError("Could not resolve URL hostname.");
  }

  for (const result of lookupResults) {
    if (isPrivateOrReservedIp(result.address)) {
      throw new UnsafeUrlError(PRIVATE_URL_ERROR);
    }
  }

  return lookupResults;
}

async function fetchPinnedUrl(
  resolvedUrl: ResolvedPublicUrl,
  init: PublicUrlFetchInit
): Promise<Response> {
  const transport = resolvedUrl.parsedUrl.protocol === "https:" ? https : http;
  const headers = new Headers(init.headers ?? {});
  const requestBody = coerceRequestBody(init.body);
  const maxResponseBytes =
    init.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const maxDecodedResponseBytes =
    init.maxDecodedResponseBytes ?? DEFAULT_MAX_DECODED_RESPONSE_BYTES;

  return new Promise<Response>((resolve, reject) => {
    let settled = false;
    let cleanupAbortHandler = () => {};

    const fail = (error: Error) => {
      if (settled) {
        return;
      }

      settled = true;
      cleanupAbortHandler();
      reject(error);
    };

    const request = transport.request(
      {
        protocol: resolvedUrl.parsedUrl.protocol,
        hostname: resolvedUrl.parsedUrl.hostname,
        port:
          resolvedUrl.parsedUrl.port ||
          (resolvedUrl.parsedUrl.protocol === "https:" ? 443 : 80),
        path: `${resolvedUrl.parsedUrl.pathname}${resolvedUrl.parsedUrl.search}`,
        method: init.method ?? "GET",
        headers: Object.fromEntries(headers.entries()),
        servername:
          resolvedUrl.parsedUrl.protocol === "https:"
            ? resolvedUrl.parsedUrl.hostname
            : undefined,
        lookup: (_hostname, _options, callback) => {
          const typedCallback = callback as LookupCallback;

          if (typeof _options === "object" && _options?.all) {
            typedCallback(null, [
              {
                address: resolvedUrl.address,
                family: resolvedUrl.family,
              },
            ]);
            return;
          }

          typedCallback(null, resolvedUrl.address, resolvedUrl.family);
        },
      },
      (response) => {
        const declaredLength = parseContentLength(
          response.headers["content-length"]
        );
        if (
          declaredLength !== null &&
          declaredLength > maxResponseBytes
        ) {
          fail(responseBodyLimitError(maxResponseBytes));
          response.resume();
          request.destroy();
          return;
        }

        const chunks: Buffer[] = [];
        let receivedBytes = 0;

        response.on("error", (error) => {
          fail(error);
        });

        response.on("data", (chunk) => {
          if (settled) {
            return;
          }

          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          receivedBytes += buffer.byteLength;

          if (receivedBytes > maxResponseBytes) {
            response.destroy(responseBodyLimitError(maxResponseBytes));
            fail(responseBodyLimitError(maxResponseBytes));
            return;
          }

          chunks.push(buffer);
        });

        response.on("end", async () => {
          if (settled) {
            return;
          }

          cleanupAbortHandler();

          try {
            const rawBody = Buffer.concat(chunks, receivedBytes);
            const decodedBody = await maybeDecodeResponseBody(
              rawBody,
              response.headers["content-encoding"],
              maxDecodedResponseBytes
            );
            const responseHeaders = new Headers();

            for (const [key, value] of Object.entries(response.headers)) {
              if (typeof value === "undefined") {
                continue;
              }

              if (Array.isArray(value)) {
                for (const item of value) {
                  responseHeaders.append(key, item);
                }
              } else {
                responseHeaders.set(key, value);
              }
            }

            if (decodedBody !== rawBody) {
              responseHeaders.delete("content-encoding");
              responseHeaders.delete("content-length");
            }

            const pinnedResponse = buildPinnedResponse(
              decodedBody,
              response.statusCode ?? 500,
              response.statusMessage ?? "",
              responseHeaders
            );
            settled = true;
            resolve(pinnedResponse);
          } catch (error) {
            fail(error instanceof Error ? error : new Error(String(error)));
          }
        });
      }
    );

    request.on("error", (error) => {
      fail(error);
    });

    const onAbort = () => {
      request.destroy(
        init.signal?.reason instanceof Error
          ? init.signal.reason
          : new Error("Request aborted")
      );
    };

    cleanupAbortHandler = () => {
      init.signal?.removeEventListener("abort", onAbort);
    };

    if (init.signal?.aborted) {
      onAbort();
      return;
    }

    init.signal?.addEventListener("abort", onAbort, { once: true });

    if (requestBody) {
      request.write(requestBody);
    }

    request.end();
  });
}

function buildPinnedResponse(
  decodedBody: Buffer,
  status: number,
  statusText: string,
  headers: Headers
): Response {
  return new Response(new Uint8Array(decodedBody), {
    status,
    statusText,
    headers,
  });
}

function coerceRequestBody(body: RequestInit["body"]): Buffer | string | null {
  if (!body) {
    return null;
  }

  if (typeof body === "string" || Buffer.isBuffer(body)) {
    return body;
  }

  if (body instanceof URLSearchParams) {
    return body.toString();
  }

  if (body instanceof Uint8Array) {
    return Buffer.from(body);
  }

  if (body instanceof ArrayBuffer) {
    return Buffer.from(body);
  }

  throw new Error("Unsupported request body type for pinned fetch.");
}

async function maybeDecodeResponseBody(
  body: Buffer,
  encodingHeader: string | string[] | undefined,
  maxDecodedResponseBytes: number
): Promise<Buffer> {
  const encoding = normalizeContentEncoding(encodingHeader);

  if (!encoding) {
    return body;
  }

  const decoder = createResponseDecoder(encoding);
  if (!decoder) {
    return body;
  }

  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let decodedBytes = 0;
    let settled = false;

    const fail = (error: Error) => {
      if (settled) {
        return;
      }

      settled = true;
      reject(error);
    };

    decoder.on("data", (chunk) => {
      if (settled) {
        return;
      }

      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      decodedBytes += buffer.byteLength;

      if (decodedBytes > maxDecodedResponseBytes) {
        fail(decodedBodyLimitError(maxDecodedResponseBytes));
        decoder.destroy();
        return;
      }

      chunks.push(buffer);
    });

    decoder.on("error", (error) => {
      fail(error);
    });

    decoder.on("end", () => {
      if (settled) {
        return;
      }

      settled = true;
      resolve(Buffer.concat(chunks, decodedBytes));
    });

    decoder.end(body);
  });
}

function createResponseDecoder(encoding: string) {
  switch (encoding) {
    case "gzip":
    case "x-gzip":
      return createGunzip();
    case "deflate":
      return createInflate();
    case "br":
      return createBrotliDecompress();
    default:
      return null;
  }
}

function normalizeContentEncoding(
  encodingHeader: string | string[] | undefined
): string | null {
  const encoding = Array.isArray(encodingHeader)
    ? encodingHeader[0]
    : encodingHeader;

  return encoding?.split(",")[0]?.trim().toLowerCase() || null;
}

function parseContentLength(
  contentLengthHeader: string | string[] | undefined
): number | null {
  const contentLength = Array.isArray(contentLengthHeader)
    ? contentLengthHeader[0]
    : contentLengthHeader;

  if (!contentLength) {
    return null;
  }

  const parsed = Number.parseInt(contentLength, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function responseBodyLimitError(limitBytes: number): UnsafeUrlError {
  return new UnsafeUrlError(
    `Fetched response body exceeds the ${formatByteLimit(limitBytes)} limit.`
  );
}

function decodedBodyLimitError(limitBytes: number): UnsafeUrlError {
  return new UnsafeUrlError(
    `Decoded response body exceeds the ${formatByteLimit(limitBytes)} limit.`
  );
}

function formatByteLimit(limitBytes: number): string {
  const mib = limitBytes / (1024 * 1024);
  return Number.isInteger(mib) ? `${mib}MB` : `${limitBytes} bytes`;
}

function isRedirectStatus(status: number): boolean {
  return [301, 302, 303, 307, 308].includes(status);
}

function isBlockedHostname(hostname: string): boolean {
  if (BLOCKED_HOSTNAMES.has(hostname)) {
    return true;
  }

  return BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => hostname.endsWith(suffix));
}

function isPrivateOrReservedIp(ipAddress: string): boolean {
  const normalized = ipAddress.trim().replace(/^\[|\]$/g, "");
  if (!ipaddr.isValid(normalized)) return false;

  const address = ipaddr.parse(normalized);
  if (address.kind() === "ipv4") {
    return address.range() !== "unicast";
  }

  const embedded = embeddedIpv4Address(address as ipaddr.IPv6);
  if (embedded) {
    return embedded.range() !== "unicast";
  }

  return address.range() !== "unicast";
}

function embeddedIpv4Address(address: ipaddr.IPv6): ipaddr.IPv4 | null {
  if (address.isIPv4MappedAddress()) {
    return address.toIPv4Address();
  }

  const parts = address.parts;
  const isCompatible = parts.slice(0, 6).every((part) => part === 0);
  const isNat64WellKnown =
    parts[0] === 0x64 &&
    parts[1] === 0xff9b &&
    parts.slice(2, 6).every((part) => part === 0);
  const isNat64LocalUse =
    parts[0] === 0x64 &&
    parts[1] === 0xff9b &&
    parts[2] === 1 &&
    parts.slice(3, 6).every((part) => part === 0);

  if (!isCompatible && !isNat64WellKnown && !isNat64LocalUse) {
    return null;
  }

  return new ipaddr.IPv4([
    parts[6] >> 8,
    parts[6] & 0xff,
    parts[7] >> 8,
    parts[7] & 0xff,
  ]);
}
