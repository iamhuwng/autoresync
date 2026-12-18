import { describe, expect, it, vi } from 'vitest';
import {
  createVercelRelayHandler,
  MAX_REQUEST_BYTES,
  MODEL,
  timingSafeEqualText,
} from '../../vercel/gemini-relay/lib/relay.ts';

function makeRequest(
  path: string,
  options: {
    method?: string;
    token?: string | null;
    providerKey?: string | null;
    model?: string | null;
    body?: BodyInit | null;
    headers?: Record<string, string>;
  } = {},
): Request {
  const headers = new Headers(options.headers);
  if (options.token !== null) {
    headers.set('Authorization', `Bearer ${options.token ?? 'test-relay-token'}`);
  }
  if (options.providerKey !== null && options.providerKey !== undefined) {
    headers.set('X-Provider-Key', options.providerKey);
  }
  if (options.model !== null && options.model !== undefined) {
    headers.set('X-Gemini-Model', options.model);
  }
  const method = options.method ?? 'POST';
  return new Request(`https://luyentap-gemini-relay.vercel.app${path}`, {
    method,
    headers,
    ...(method === 'GET' || method === 'HEAD' ? {} : { body: options.body }),
  });
}

describe('vercel/gemini-relay', () => {
  it('fails closed with 503 when RELAY_TOKEN is missing', async () => {
    const handler = createVercelRelayHandler({ relayToken: '' });
    const res = await handler(makeRequest('/health', { method: 'GET' }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'relay_unavailable' });
  });

  it('rejects missing or invalid bearer tokens with constant-time comparison', async () => {
    const handler = createVercelRelayHandler({ relayToken: 'secret-token-123' });
    expect((await handler(makeRequest('/health', { method: 'GET', token: null }))).status).toBe(401);
    expect((await handler(makeRequest('/health', { method: 'GET', token: 'wrong-token' }))).status).toBe(401);
    expect(await timingSafeEqualText('abc', 'abc')).toBe(true);
    expect(await timingSafeEqualText('abc', 'abd')).toBe(false);
    expect(await timingSafeEqualText('abc', 'abcd')).toBe(false);
  });

  it('serves authenticated health on both /health and /api/health', async () => {
    const handler = createVercelRelayHandler({ relayToken: 'test-relay-token' });
    for (const path of ['/health', '/api/health']) {
      const res = await handler(makeRequest(path, { method: 'GET' }));
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
      expect(await res.json()).toMatchObject({ ready: true });
    }
    expect((await handler(makeRequest('/health', { method: 'POST', body: '{}' }))).status).toBe(405);
  });

  it('forwards valid /generateContent and /api/generateContent requests to Google with x-goog-api-key', async () => {
    const captured: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      captured.push({ url: String(input), init });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '12' },
      });
    }) as unknown as typeof fetch;

    const handler = createVercelRelayHandler({ relayToken: 'test-relay-token', fetchImpl });
    for (const path of ['/generateContent', '/api/generateContent']) {
      const body = JSON.stringify({ contents: [{ parts: [{ text: 'hello' }] }] });
      const res = await handler(makeRequest(path, {
        providerKey: 'AIzaSyTestKey123',
        model: 'gemini-2.5-pro',
        body,
      }));
      expect(res.status).toBe(200);
      expect(res.headers.get('Retry-After')).toBe('12');
      expect(res.headers.get('Cache-Control')).toBe('no-store');
    }

    expect(captured).toHaveLength(2);
    expect(captured[0]!.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent');
    expect((captured[0]!.init?.headers as Record<string, string>)['x-goog-api-key']).toBe('AIzaSyTestKey123');
  });

  it('defaults to MODEL, validates X-Gemini-Model, rejects oversized/invalid bodies, and maps timeouts to 504', async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      return Response.json({ modelUrl: String(input) });
    }) as unknown as typeof fetch;
    const handler = createVercelRelayHandler({ relayToken: 'test-relay-token', fetchImpl });

    const defaultRes = await handler(makeRequest('/generateContent', {
      providerKey: 'AIzaSyTestKey123',
      body: JSON.stringify({ contents: [] }),
    }));
    expect(defaultRes.status).toBe(200);
    expect(await defaultRes.json()).toEqual({
      modelUrl: `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
    });

    expect((await handler(makeRequest('/generateContent', {
      providerKey: 'AIzaSyTestKey123',
      model: '../bad',
      body: JSON.stringify({ contents: [] }),
    }))).status).toBe(400);

    expect((await handler(makeRequest('/generateContent', {
      providerKey: 'AIzaSyTestKey123',
      body: 'x'.repeat(MAX_REQUEST_BYTES + 1),
    }))).status).toBe(413);

    const slowFetch = vi.fn((_input: string | URL | Request, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
    })) as unknown as typeof fetch;
    const timeoutHandler = createVercelRelayHandler({
      relayToken: 'test-relay-token',
      fetchImpl: slowFetch,
      timeoutMs: 20,
    });
    const timeoutRes = await timeoutHandler(makeRequest('/generateContent', {
      providerKey: 'AIzaSyTestKey123',
      body: JSON.stringify({ contents: [] }),
    }));
    expect(timeoutRes.status).toBe(504);
    expect(await timeoutRes.json()).toEqual({ error: 'provider_timeout' });
  });
});
