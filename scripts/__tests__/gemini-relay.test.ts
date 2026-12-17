import { describe, expect, it, vi } from 'vitest';
import {
  createRelayHandler,
  MAX_REQUEST_BYTES,
  MODEL,
  timingSafeEqualText,
  UPSTREAM_TIMEOUT_MS,
} from '../../deno/gemini-relay/main.ts';

function makeRequest(options: {
  path?: string;
  method?: string;
  token?: string | null;
  providerKey?: string | null;
  geminiModel?: string | null;
  body?: string;
  contentLength?: string;
} = {}): Request {
  const {
    path = '/generateContent',
    method = 'POST',
    token = 'secret-relay-token',
    providerKey = 'AIza-test-key',
    geminiModel = null,
    body = JSON.stringify({ contents: [{ parts: [{ text: 'hello' }] }] }),
    contentLength,
  } = options;

  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (token !== null) headers.set('Authorization', `Bearer ${token}`);
  if (providerKey !== null) headers.set('X-Provider-Key', providerKey);
  if (geminiModel !== null) headers.set('X-Gemini-Model', geminiModel);
  if (contentLength !== undefined) headers.set('Content-Length', contentLength);

  return new Request(`https://gemini-us-relay.deno.dev${path}`, {
    method,
    headers,
    body: method === 'GET' || method === 'HEAD' ? undefined : body,
  });
}

describe('deno/gemini-relay/main.ts', () => {
  it('uses 320 KB byte cap and 110 s upstream timeout defaults', () => {
    expect(MAX_REQUEST_BYTES).toBe(320_000);
    expect(UPSTREAM_TIMEOUT_MS).toBe(110_000);
  });

  it('rejects missing relay token, unauthorized callers, bad paths, and bad methods', async () => {
    const noTokenHandler = createRelayHandler({ relayToken: '' });
    const noTokenRes = await noTokenHandler(makeRequest());
    expect(noTokenRes.status).toBe(503);
    expect(await noTokenRes.json()).toEqual({ error: 'relay_unavailable' });

    const handler = createRelayHandler({ relayToken: 'secret-relay-token' });

    const unauthRes = await handler(makeRequest({ token: 'wrong-token' }));
    expect(unauthRes.status).toBe(401);
    expect(await unauthRes.json()).toEqual({ error: 'unauthorized' });

    const missingAuthRes = await handler(makeRequest({ token: null }));
    expect(missingAuthRes.status).toBe(401);
    expect(await missingAuthRes.json()).toEqual({ error: 'unauthorized' });

    expect(await timingSafeEqualText('Bearer secret-relay-token', 'Bearer secret-relay-token')).toBe(true);
    expect(await timingSafeEqualText('Bearer secret-relay-token', 'Bearer secret-relay-tokeN')).toBe(false);
    expect(await timingSafeEqualText('Bearer short', 'Bearer secret-relay-token')).toBe(false);
    expect(await timingSafeEqualText('', 'Bearer secret-relay-token')).toBe(false);

    const healthRes = await handler(makeRequest({ path: '/health', method: 'GET' }));
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ ready: true });

    const notFoundRes = await handler(makeRequest({ path: '/other' }));
    expect(notFoundRes.status).toBe(404);
    expect(await notFoundRes.json()).toEqual({ error: 'not_found' });

    const badMethodRes = await handler(makeRequest({ method: 'GET' }));
    expect(badMethodRes.status).toBe(405);
    expect(await badMethodRes.json()).toEqual({ error: 'method_not_allowed' });
  });

  it('falls back to default MODEL when X-Gemini-Model header is omitted', async () => {
    const fetchImpl = vi.fn(async () => new Response('{"candidates":[]}', { status: 200 }));
    const handler = createRelayHandler({ relayToken: 'secret-relay-token', fetchImpl });
    const rawBody = JSON.stringify({ contents: [{ parts: [{ text: 'legacy call' }] }] });

    const res = await handler(makeRequest({ body: rawBody }));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('{"candidates":[]}');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('Content-Type')).toBe('application/json');
    expect(res.headers.get('Retry-After')).toBeNull();

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`);
    expect(init?.body).toBe(rawBody);
    expect((init?.headers as Record<string, string>)['x-goog-api-key']).toBe('AIza-test-key');
  });

  it('routes to the model specified in X-Gemini-Model when valid', async () => {
    const fetchImpl = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
    const handler = createRelayHandler({ relayToken: 'secret-relay-token', fetchImpl });

    const res = await handler(makeRequest({ geminiModel: 'gemini-3.5-flash-lite' }));
    expect(res.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
    );
  });

  it.each([
    '',
    '   ',
    'gpt-4o',
    'GEMINI-3.5-FLASH-LITE',
    'gemini-3.5/flash',
    'gemini-3.5?key=evil',
    'gemini-3.5#frag',
    'gemini-',
    '../models/gemini-3.5',
    'gemini-3.5-flash-lite\u00A0',
  ])('rejects invalid X-Gemini-Model header %j with 400 invalid_request', async (badModel) => {
    const fetchImpl = vi.fn();
    const handler = createRelayHandler({ relayToken: 'secret-relay-token', fetchImpl });

    const res = await handler(makeRequest({ geminiModel: badModel }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid_request' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('accepts bodies up to 320 KB and rejects bodies above 320 KB with 413 request_too_large', async () => {
    const fetchImpl = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
    const handler = createRelayHandler({ relayToken: 'secret-relay-token', fetchImpl });

    const payload250k = JSON.stringify({ contents: [{ parts: [{ text: 'a'.repeat(250_000) }] }] });
    expect(new TextEncoder().encode(payload250k).byteLength).toBeGreaterThan(180_000);
    expect(new TextEncoder().encode(payload250k).byteLength).toBeLessThanOrEqual(320_000);

    const okRes = await handler(makeRequest({ body: payload250k }));
    expect(okRes.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    // Content-Length fast-fail
    const clRes = await handler(makeRequest({ contentLength: String(320_001) }));
    expect(clRes.status).toBe(413);
    expect(await clRes.json()).toEqual({ error: 'request_too_large' });

    // Multi-byte UTF-8 body exceeding 320,000 bytes (even though string.length < 320,000)
    const multiByteBody = JSON.stringify({ contents: [{ parts: [{ text: 'ế'.repeat(110_000) }] }] });
    expect(multiByteBody.length).toBeLessThan(320_000);
    expect(new TextEncoder().encode(multiByteBody).byteLength).toBeGreaterThan(320_000);

    const utf8Res = await handler(makeRequest({ body: multiByteBody }));
    expect(utf8Res.status).toBe(413);
    expect(await utf8Res.json()).toEqual({ error: 'request_too_large' });

    // UTF-8 BOM pushes exact wire length to 320,003 bytes (must fail 413, not strip BOM first)
    const jsonPrefix = '{"contents":[{"parts":[{"text":"';
    const jsonSuffix = '"}]}]}';
    const exact320k = `${jsonPrefix}${'x'.repeat(320_000 - jsonPrefix.length - jsonSuffix.length)}${jsonSuffix}`;
    const exactBytes = new TextEncoder().encode(exact320k);
    expect(exactBytes.byteLength).toBe(320_000);
    const withBom = new Uint8Array(3 + exactBytes.byteLength);
    withBom.set([0xef, 0xbb, 0xbf], 0);
    withBom.set(exactBytes, 3);
    expect(withBom.byteLength).toBe(320_003);

    const bomRequest = new Request('https://gemini-us-relay.deno.dev/generateContent', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer secret-relay-token',
        'X-Provider-Key': 'AIza-test-key',
        'Content-Type': 'application/json',
      },
      body: withBom,
    });
    const bomRes = await handler(bomRequest);
    expect(bomRes.status).toBe(413);
    expect(await bomRes.json()).toEqual({ error: 'request_too_large' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('preserves status and Retry-After on bodyless upstream responses (e.g. 204)', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, {
      status: 204,
      headers: { 'retry-after': '42' },
    }));
    const handler = createRelayHandler({ relayToken: 'secret-relay-token', fetchImpl });

    const res = await handler(makeRequest());
    expect(res.status).toBe(204);
    expect(res.headers.get('Retry-After')).toBe('42');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('forwards Retry-After header alongside status and body on upstream 429', async () => {
    const upstreamBody = JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED' } });
    const fetchImpl = vi.fn(async () => new Response(upstreamBody, {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'retry-after': '42',
      },
    }));
    const handler = createRelayHandler({ relayToken: 'secret-relay-token', fetchImpl });

    const res = await handler(makeRequest({ geminiModel: 'gemini-3.5-flash-lite' }));
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('42');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.text()).toBe(upstreamBody);
  });

  it('returns 504 provider_timeout when upstream fetch times out', async () => {
    const fetchImpl = vi.fn((_url: string | URL | Request, init?: RequestInit) => (
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason ?? new DOMException('Timed out', 'TimeoutError'));
        });
      })
    ));
    const handler = createRelayHandler({
      relayToken: 'secret-relay-token',
      fetchImpl,
      timeoutMs: 30,
    });

    const res = await handler(makeRequest());
    expect(res.status).toBe(504);
    expect(await res.json()).toEqual({ error: 'provider_timeout' });
  });

  it('returns 504 provider_timeout when upstream body read stalls past timeout', async () => {
    let streamCancelled = false;
    const stalledStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"partial":'));
      },
      cancel() {
        streamCancelled = true;
      },
    });
    const fetchImpl = vi.fn(async () => new Response(stalledStream, { status: 200 }));
    const handler = createRelayHandler({
      relayToken: 'secret-relay-token',
      fetchImpl,
      timeoutMs: 30,
    });

    const res = await handler(makeRequest());
    expect(res.status).toBe(504);
    expect(await res.json()).toEqual({ error: 'provider_timeout' });
    expect(streamCancelled).toBe(true);
  });

  it('returns 503 provider_unavailable on non-timeout fetch or stream errors', async () => {
    const networkFailHandler = createRelayHandler({
      relayToken: 'secret-relay-token',
      fetchImpl: vi.fn(async () => { throw new TypeError('network down'); }),
      timeoutMs: 1_000,
    });
    const networkRes = await networkFailHandler(makeRequest());
    expect(networkRes.status).toBe(503);
    expect(await networkRes.json()).toEqual({ error: 'provider_unavailable' });

    const brokenStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error('stream reset'));
      },
    });
    const streamFailHandler = createRelayHandler({
      relayToken: 'secret-relay-token',
      fetchImpl: vi.fn(async () => new Response(brokenStream, { status: 200 })),
      timeoutMs: 1_000,
    });
    const streamRes = await streamFailHandler(makeRequest());
    expect(streamRes.status).toBe(503);
    expect(await streamRes.json()).toEqual({ error: 'provider_unavailable' });
  });
});
