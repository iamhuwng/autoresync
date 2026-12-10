import { afterEach, describe, expect, it, vi } from 'vitest';
import { createThcsGemmaWorker } from '../thcs-gemma-worker.js';
import {
  getTask,
  INBOUND_MAX_BYTES,
  readingPassagesTask,
  readingQuestionsTask,
} from '../src/ai-gateway/tasks/index.ts';

const text = 'READING PASSAGE 1\nMột đoạn văn có dấu và "trích dẫn".\n\nQuestions 1-2\n1 A question.\n2 Another question.';
const model = 'gemini/gemini-3.5-flash-lite';
const readingTasks = [readingPassagesTask, readingQuestionsTask];

afterEach(() => vi.unstubAllGlobals());

describe('Reading Auto V4 task definitions', () => {
  it.each(readingTasks)('registers and renders the full $id prompt', (task) => {
    expect(getTask(task.id)).toBe(task);
    expect(task).toMatchObject({
      version: 1,
      route: 'heavy',
      responseFormat: 'json',
      roles: ['teacher', 'super_admin'],
      requestedOutputTokens: 65_536,
    });
    expect(task.validateInput({ text })).toEqual({ ok: true, value: { text } });
    for (const invalid of [null, [], 'plain text', {}, { text: 1 }, { text: ' ' }, { text, prompt: 'extra' }]) {
      expect(task.validateInput(invalid).ok).toBe(false);
    }

    const prompt = task.buildPrompt({ text });
    expect(prompt.system).toBe('');
    // Encode trailing spaces visibly so the snapshot retains exact prompt bytes.
    expect(prompt.user.replace(/ +$/gm, (spaces) => '\\x20'.repeat(spaces.length))).toMatchSnapshot();
  });
});

function workerFixture() {
  let role = 'teacher';
  let finishReason = 'STOP';
  const worker = createThcsGemmaWorker({
    firebaseVerifier: {
      verifyAuthorizationHeader: async () => ({ valid: true, uid: 'reading-user' }),
    },
  });
  const ledger = {
    getSwitches: vi.fn(async () => ({})),
    acquire: vi.fn(async () => ({ keyId: 'fixture' })),
    report: vi.fn(async () => undefined),
  };
  const relay = vi.fn(async (_request: RequestInfo | URL, _init?: RequestInit) => Response.json({
    candidates: [{ finishReason, content: { parts: [{ text: '{"fixture":true}' }] } }],
  }));
  vi.stubGlobal('fetch', (request: RequestInfo | URL, init?: RequestInit) => {
    if (new URL(String(request)).hostname === 'profiles.example.test') {
      return Promise.resolve(Response.json({ role, status: 'active' }));
    }
    return relay(request, init);
  });
  const env = {
    FIREBASE_DB_URL: 'https://profiles.example.test',
    THCS_RATE_LIMITER: { limit: async () => ({ success: true }) },
    GEMINI_RELAY_TOKEN: 'fixture-token',
    AI_KEYS: { get: async () => ({ provider: 'gemini', key: 'fixture-key' }) },
    AI_QUOTA_LEDGER: { idFromName: () => 'fixture', get: () => ledger },
    AI: { run: vi.fn() },
  };
  const post = (body: string, headers?: Record<string, string>) => worker.fetch(
    new Request('https://worker.example.test/ai/run', {
      method: 'POST',
      headers: { Authorization: 'Bearer fixture', 'Content-Type': 'application/json', ...headers },
      body,
    }),
    env,
  );
  return {
    env, ledger, post, relay,
    setRole: (value: string) => { role = value; },
    setFinishReason: (value: string) => { finishReason = value; },
  };
}

describe('Worker dispatch for Reading Auto V4', () => {
  it('denies students and sends each authorized stage to Gemini in JSON mode with its full output budget', async () => {
    const fixture = workerFixture();
    fixture.setRole('student');
    for (const task of readingTasks) {
      const denied = await fixture.post(JSON.stringify({ taskId: task.id, input: { text } }));
      expect(denied.status).toBe(403);
      expect(await denied.json()).toEqual({ error: 'denied', meta: { attempts: [] } });
    }
    expect(fixture.ledger.acquire).not.toHaveBeenCalled();

    for (const [index, task] of readingTasks.entries()) {
      fixture.setRole(index === 0 ? 'teacher' : 'super_admin');
      const response = await fixture.post(JSON.stringify({ taskId: task.id, input: { text } }));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        text: '{"fixture":true}',
        meta: { provider: 'gemini', model, taskVersion: 1, attempts: [{ model, outcome: 'ok' }] },
      });
      const [, request] = fixture.relay.mock.calls[index]!;
      expect(new Headers(request?.headers).get('X-Gemini-Model')).toBe('gemini-3.5-flash-lite');
      expect(JSON.parse(String(request?.body))).toEqual({
        contents: [{ role: 'user', parts: [{ text: task.buildPrompt({ text }).user }] }],
        generationConfig: { maxOutputTokens: 65_536, responseMimeType: 'application/json' },
      });
    }
    expect(fixture.env.AI.run).not.toHaveBeenCalled();

    fixture.setFinishReason('MAX_TOKENS');
    const truncated = await fixture.post(JSON.stringify({ taskId: 'reading.questions', input: { text } }));
    expect(truncated.status).toBe(422);
    expect(await truncated.json()).toEqual({ error: 'truncated', meta: { attempts: [{ model, outcome: 'truncated' }] } });
  });

  it('checks declared size before parsing and measures the actual request in UTF-8 bytes', async () => {
    const fixture = workerFixture();
    const declaredTooLarge = await fixture.post('{', { 'Content-Length': String(INBOUND_MAX_BYTES + 1) });
    expect(declaredTooLarge.status).toBe(413);
    expect(await declaredTooLarge.json()).toEqual({ error: 'too_large', meta: { attempts: [] } });

    const bodyFor = (source: string) => JSON.stringify({ taskId: 'reading.passages', input: { text: source } });
    const limit = INBOUND_MAX_BYTES - new TextEncoder().encode(bodyFor('')).byteLength;
    const atLimit = 'ộ'.repeat(Math.floor(limit / 3)) + 'x'.repeat(limit % 3);
    const oversized = await fixture.post(bodyFor(atLimit + 'x'));
    expect(oversized.status).toBe(413);
    expect(await oversized.json()).toEqual({ error: 'too_large', meta: { attempts: [] } });

    const invalid = await fixture.post(JSON.stringify({ taskId: 'reading.questions', input: { text: 42 } }));
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ error: 'invalid_request', meta: { attempts: [] } });
    expect(fixture.relay).not.toHaveBeenCalled();

    const accepted = await fixture.post(bodyFor(atLimit));
    expect(accepted.status).toBe(200);
    expect(fixture.relay).toHaveBeenCalledOnce();
  });
});
