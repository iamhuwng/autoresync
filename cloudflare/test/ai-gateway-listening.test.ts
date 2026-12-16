import { env } from 'cloudflare:test';
import { afterEach, expect, it, vi } from 'vitest';
import { createThcsGemmaWorker } from '../thcs-gemma-worker.js';
import {
  createListeningV2ImportWorkerHandler,
  createListeningV2PdfOcrWorkerHandler,
} from '../src/upload-worker/listening-v2-import.ts';

afterEach(() => { vi.unstubAllGlobals(); });

function fixture(role = 'teacher') {
  const verifyAuthorizationHeader = vi.fn(async (header: string) =>
    header === 'Bearer fixture' ? { valid: true, uid: 'teacher1' } : { valid: false });
  const worker = createThcsGemmaWorker({ firebaseVerifier: { verifyAuthorizationHeader } });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ role })));
  const run = vi.fn();
  const namespace = (env as unknown as { AI_QUOTA_LEDGER: DurableObjectNamespace }).AI_QUOTA_LEDGER;
  const id = namespace.idFromName(crypto.randomUUID());
  const gateway = {
    FIREBASE_PROJECT_ID: 'luyentap-pdf-qa-20261021', FIREBASE_DB_URL: 'https://fixture.example',
    AI_LISTENING_ONLY: 'true', AI: { run },
    THCS_RATE_LIMITER: { limit: async () => ({ success: true }) },
    AI_QUOTA_LEDGER: { idFromName: () => id, get: () => namespace.get(id) },
  };
  const handler = createListeningV2ImportWorkerHandler({ read: async path =>
    path.startsWith('users/') ? { role: 'teacher' } : null });
  const dispatch = () => handler({
    request: new Request('https://upload.example/api/listening-v2/import-extract', {
      method: 'POST', headers: { Authorization: 'Bearer fixture', 'Content-Type': 'application/json' },
      body: JSON.stringify({ partNumber: 1, sourceText: 'Q1. Where did he go?' }),
    }),
    env: {
      FIREBASE_DB_URL: gateway.FIREBASE_DB_URL,
      THCS_GEMMA: { fetch: (url, init) => worker.fetch(new Request(url, init), gateway) },
    },
    uid: 'teacher1',
  });
  return { run, dispatch, verifyAuthorizationHeader, gateway, worker };
}

it('forwards the original token through the real Listening gateway, router, ledger and adapter', async () => {
  const { run, dispatch, verifyAuthorizationHeader } = fixture();
  const rawText = '{"schema":"lisv2-import-v1","parts":[]}';
  run.mockResolvedValue({ choices: [{ finish_reason: 'stop', message: { content: rawText } }] });
  expect(await dispatch()).toMatchObject({ status: 200, payload: { rawText, partNumber: 1 } });
  expect(verifyAuthorizationHeader.mock.calls[0][0]).toBe('Bearer fixture');
  expect(run).toHaveBeenCalledOnce();
  expect(run.mock.calls[0][1].messages[1].content).toContain('<SOURCE_TEXT>');
});

it.each([[3036, 429, 'ai_quota_exhausted'], [3040, 503, 'ai_busy'], [3007, 504, 'ai_timeout'],
  [3008, 504, 'ai_timeout'], [3006, 413, 'body_too_large']] as const)(
  'translates Workers AI %i across both Workers', async (code, status, error) => {
    const { run, dispatch } = fixture();
    run.mockRejectedValue({ code });
    expect(await dispatch()).toMatchObject({ status, payload: { error } });
    if (code === 3036) expect(await dispatch()).toMatchObject({ status, payload: { error } });
    expect(run).toHaveBeenCalledOnce();
  });

it('rejects truncated output and rechecks the teacher role at the gateway', async () => {
  const teacher = fixture();
  teacher.run.mockResolvedValue({ choices: [{ finish_reason: 'length' }] });
  expect(await teacher.dispatch()).toMatchObject({ status: 502, payload: { error: 'ai_incomplete' } });
  const student = fixture('student');
  expect(await student.dispatch()).toMatchObject({ status: 403, payload: { error: 'teacher_required' } });
  expect(student.run).not.toHaveBeenCalled();
});

it('limits keyless qualification to Listening and fails closed for production and unexpected key bindings', async () => {
  const { gateway, worker, run } = fixture('super_admin');
  const call = (path: string, taskId: string, override = {}) => worker.fetch(new Request('https://gateway.example' + path, {
    method: 'POST', headers: { Authorization: 'Bearer fixture', 'Content-Type': 'application/json' },
    body: JSON.stringify({ taskId, input: { partNumber: 1, sourceText: 'Q1' } }),
  }), { ...gateway, ...override });
  for (const path of ['/ai/keys', '/ai/health', '/ai/groq', '/thcs/gemma']) {
    expect((await call(path, '')).status).toBe(404);
  }
  expect((await call('/ai/run', 'thcs.writing.grade')).status).toBe(403);
  for (const override of [{ AI_LISTENING_ONLY: undefined }, { AI_KEYS: {} }, { FIREBASE_PROJECT_ID: 'temp-a1437' }, { AI: undefined }]) {
    expect((await call('/ai/run', 'listening.import', override)).status).toBe(503);
  }
  expect(run).not.toHaveBeenCalled();
});

it('allows listening.pdf_ocr in AI_LISTENING_ONLY qualification mode and sends multimodal image_url to Workers AI', async () => {
  const { run, gateway, worker } = fixture();
  const ocrHandler = createListeningV2PdfOcrWorkerHandler({
    read: async (path) => (path.startsWith('users/') ? { role: 'teacher' } : null),
  });
  run.mockResolvedValue({
    choices: [{ finish_reason: 'stop', message: { content: 'PART 1\nQuestions 1-10\n1. Name: ___' } }],
    usage: { prompt_tokens: 1120, completion_tokens: 42 },
  });

  const result = await ocrHandler({
    request: new Request('https://upload.example/api/listening-v2/import-ocr', {
      method: 'POST',
      headers: { Authorization: 'Bearer fixture', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pageNumber: 1,
        totalPages: 4,
        mimeType: 'image/jpeg',
        imageBase64: 'AAAA',
      }),
    }),
    env: {
      FIREBASE_DB_URL: gateway.FIREBASE_DB_URL,
      THCS_GEMMA: { fetch: (url, init) => worker.fetch(new Request(url, init), gateway) },
    },
    uid: 'teacher1',
  });

  expect(result).toMatchObject({
    status: 200,
    payload: {
      ok: true,
      pageNumber: 1,
      text: 'PART 1\nQuestions 1-10\n1. Name: ___',
      model: 'cf/gemma-4-26b-a4b-it',
      usage: { promptTokens: 1120, completionTokens: 42 },
    },
  });
  expect(run).toHaveBeenCalledOnce();
  const messages = run.mock.calls[0][1].messages;
  expect(messages[1].role).toBe('user');
  expect(messages[1].content).toEqual([
    { type: 'text', text: expect.stringContaining('page 1 of 4') },
    { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } },
  ]);
});
