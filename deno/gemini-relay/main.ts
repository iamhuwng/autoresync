export const MODEL = "gemini-2.5-flash";
export const MODEL_ID_PATTERN = /^gemini-[a-z0-9.-]+$/;
export const MAX_REQUEST_BYTES = 320_000;
export const UPSTREAM_TIMEOUT_MS = 110_000;
const NULL_BODY_STATUSES = new Set([204, 205, 304]);
const TEXT_ENCODER = new TextEncoder();
let comparisonHmacKeyPromise: Promise<CryptoKey> | null = null;

function getComparisonHmacKey(): Promise<CryptoKey> {
  if (!comparisonHmacKeyPromise) {
    const randomBytes = crypto.getRandomValues(new Uint8Array(32));
    comparisonHmacKeyPromise = crypto.subtle
      .importKey("raw", randomBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
      .catch((error) => {
        comparisonHmacKeyPromise = null;
        throw error;
      });
  }
  return comparisonHmacKeyPromise;
}

export async function timingSafeEqualText(a: string, b: string): Promise<boolean> {
  const key = await getComparisonHmacKey();
  const [macA, macB] = await Promise.all([
    crypto.subtle.sign("HMAC", key, TEXT_ENCODER.encode(a)),
    crypto.subtle.sign("HMAC", key, TEXT_ENCODER.encode(b)),
  ]);
  const bytesA = new Uint8Array(macA);
  const bytesB = new Uint8Array(macB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i += 1) {
    diff |= bytesA[i]! ^ bytesB[i]!;
  }
  return diff === 0;
}

export interface RelayOptions {
  relayToken?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  defaultModel?: string;
  maxRequestBytes?: number;
}

interface DenoGlobal {
  serve?: (handler: (request: Request) => Promise<Response> | Response) => unknown;
  env?: {
    get(key: string): string | undefined;
  };
}

function getDenoGlobal(): DenoGlobal | undefined {
  return (globalThis as { Deno?: DenoGlobal }).Deno;
}

function json(body: unknown, status: number): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function buildGoogleUrl(model: string): string {
  return `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
}

function isTimeoutError(error: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) return true;
  if (typeof error === "object" && error !== null && "name" in error) {
    return (error as { name?: unknown }).name === "TimeoutError";
  }
  return false;
}

async function readTextWithSignal(response: Response, signal: AbortSignal): Promise<string> {
  if (signal.aborted) {
    await response.body?.cancel?.().catch(() => {});
    throw signal.reason ?? new DOMException("The operation timed out.", "TimeoutError");
  }
  const body = response.body;
  if (!body) {
    return await response.text();
  }
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  const onAbort = () => {
    void reader.cancel(signal.reason).catch(() => {});
  };
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    while (true) {
      if (signal.aborted) {
        throw signal.reason ?? new DOMException("The operation timed out.", "TimeoutError");
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(decoder.decode(value, { stream: true }));
      }
    }
    if (signal.aborted) {
      throw signal.reason ?? new DOMException("The operation timed out.", "TimeoutError");
    }
    chunks.push(decoder.decode());
    return chunks.join("");
  } finally {
    signal.removeEventListener("abort", onAbort);
    reader.releaseLock();
  }
}

export function createRelayHandler(options: RelayOptions = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? UPSTREAM_TIMEOUT_MS;
  const defaultModel = options.defaultModel ?? MODEL;
  const maxRequestBytes = options.maxRequestBytes ?? MAX_REQUEST_BYTES;

  return async function handleRelayRequest(request: Request): Promise<Response> {
    const relayToken = options.relayToken !== undefined
      ? options.relayToken
      : getDenoGlobal()?.env?.get("RELAY_TOKEN");
    if (!relayToken) {
      return json({ error: "relay_unavailable" }, 503);
    }
    const authHeader = request.headers.get("Authorization");
    if (!authHeader || !(await timingSafeEqualText(authHeader, `Bearer ${relayToken}`))) {
      return json({ error: "unauthorized" }, 401);
    }

    const path = new URL(request.url).pathname;
    if (path === "/health" && request.method === "GET") {
      return json({ ready: true }, 200);
    }
    if (path !== "/generateContent") return json({ error: "not_found" }, 404);
    if (request.method !== "POST") {
      return json({ error: "method_not_allowed" }, 405);
    }

    const geminiKey = request.headers.get("X-Provider-Key");
    if (!geminiKey || geminiKey.length > 256) {
      return json({ error: "invalid_request" }, 400);
    }

    const rawModelHeader = request.headers.get("X-Gemini-Model");
    let model = defaultModel;
    if (rawModelHeader !== null) {
      if (!MODEL_ID_PATTERN.test(rawModelHeader)) {
        return json({ error: "invalid_request" }, 400);
      }
      model = rawModelHeader;
    }

    if (Number(request.headers.get("Content-Length")) > maxRequestBytes) {
      return json({ error: "request_too_large" }, 413);
    }

    const rawBytes = new Uint8Array(await request.arrayBuffer());
    if (rawBytes.byteLength > maxRequestBytes) {
      return json({ error: "request_too_large" }, 413);
    }

    let raw: string;
    try {
      raw = new TextDecoder("utf-8", { fatal: true }).decode(rawBytes);
    } catch {
      return json({ error: "invalid_request" }, 400);
    }

    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      return json({ error: "invalid_request" }, 400);
    }
    if (
      !payload || typeof payload !== "object" ||
      !Array.isArray((payload as { contents?: unknown }).contents)
    ) {
      return json({ error: "invalid_request" }, 400);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new DOMException("The operation timed out.", "TimeoutError"));
    }, timeoutMs);

    try {
      const upstream = await fetchImpl(buildGoogleUrl(model), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": geminiKey,
        },
        body: raw,
        signal: controller.signal,
      });

      const isNullBodyStatus = NULL_BODY_STATUSES.has(upstream.status);
      const responseBody = isNullBodyStatus
        ? null
        : await readTextWithSignal(upstream, controller.signal);
      if (isNullBodyStatus) {
        await upstream.body?.cancel?.().catch(() => {});
      }
      const responseHeaders = new Headers({
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      const retryAfter = upstream.headers.get("retry-after")?.trim();
      if (retryAfter) {
        responseHeaders.set("Retry-After", retryAfter);
      }
      return new Response(responseBody, {
        status: upstream.status,
        headers: responseHeaders,
      });
    } catch (error) {
      if (isTimeoutError(error, controller.signal)) {
        return json({ error: "provider_timeout" }, 504);
      }
      return json({ error: "provider_unavailable" }, 503);
    } finally {
      clearTimeout(timer);
    }
  };
}

const denoRuntime = getDenoGlobal();
if (
  denoRuntime &&
  typeof denoRuntime.serve === "function" &&
  (import.meta as { main?: boolean }).main !== false
) {
  denoRuntime.serve(createRelayHandler());
}
