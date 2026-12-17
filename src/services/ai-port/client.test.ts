import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAiGatewayHealth, getAiGatewayStatus, run } from './client';

vi.mock('firebase/auth', () => ({
  getAuth: () => ({
    currentUser: {
      uid: 'teacher-1',
      getIdToken: async () => 'fixture-token',
    },
  }),
}));

describe('ai-port client hardening', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubEnv('VITE_THCS_GEMMA_WORKER_URL', 'https://worker.example');
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('rejects 200 responses missing valid text or provider/model metadata instead of fabricating gemini meta', async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json({ text: 'hello' }))
      .mockResolvedValueOnce(Response.json({ text: 'hello', meta: { provider: 'unknown', model: 'x' } }))
      .mockResolvedValueOnce(new Response('<html>proxy ok</html>', { status: 200 }));

    for (let i = 0; i < 3; i += 1) {
      const result = await run('demo.task', { text: 'hi' });
      expect(result).toMatchObject({
        ok: false,
        error: 'unavailable',
        status: 200,
        meta: { attempts: [] },
      });
      expect(result.ok).toBe(false);
    }
  });

  it('handles non-JSON error pages in authenticatedRequest without throwing SyntaxError', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('<html>502 Bad Gateway</html>', { status: 502 }))
      .mockResolvedValueOnce(new Response('not-json', { status: 200 }));

    await expect(getAiGatewayHealth()).rejects.toThrow('502 AI gateway request failed');
    await expect(getAiGatewayHealth()).rejects.toThrow('Invalid JSON response from AI gateway');
  });

  it('validates optional routes.light and routes.heavy in getAiGatewayStatus', async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json({
        available: true,
        checkedAt: 1234,
        routes: { light: { available: true }, heavy: { available: false, shortestCooldownRemaining: 45 } },
      }))
      .mockResolvedValueOnce(Response.json({
        available: true,
        checkedAt: 1234,
        routes: { light: { available: 'yes' }, heavy: { available: false } },
      }));

    await expect(getAiGatewayStatus()).resolves.toEqual({
      available: true,
      checkedAt: 1234,
      routes: { light: { available: true }, heavy: { available: false, shortestCooldownRemaining: 45 } },
    });
    await expect(getAiGatewayStatus()).rejects.toThrow('Invalid availability response');
  });
});
