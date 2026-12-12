import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  runThcsAnswerInferenceViaPort,
  runThcsCompromiseViaPort,
  runThcsRepairViaPort,
} from './index';

vi.mock('firebase/auth', () => ({
  getAuth: () => ({
    currentUser: {
      uid: 'teacher-1',
      getIdToken: async () => 'firebase-id-token',
    },
  }),
}));

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('VITE_THCS_GEMMA_WORKER_URL', 'https://worker.example');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('THCS client port helpers', () => {
  it('calls POST /ai/run for thcs.repair, thcs.compromise, and thcs.answerInference with plain-text output untouched', async () => {
    fetchMock
      .mockResolvedValueOnce(
        Response.json({
          text: 'PART 1 [TYPE: mcq-grammar]\nQuestion 1. Fixed\nA. a\nB. b',
          meta: {
            provider: 'groq',
            model: 'groq/qwen3.8-27b',
            taskVersion: 1,
            attempts: [{ model: 'groq/qwen3.8-27b', outcome: 'ok' }],
          },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          text: 'PART 1 [TYPE: reading-comprehension]\nQuestion 1. S1\nA. True\nB. False',
          meta: {
            provider: 'workers-ai',
            model: 'cf/gemma-4-26b-a4b-it',
            taskVersion: 1,
            attempts: [{ model: 'cf/gemma-4-26b-a4b-it', outcome: 'ok' }],
          },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          text: '1. B [HIGH]',
          meta: {
            provider: 'gemini',
            model: 'gemini/gemini-3.5-flash-lite',
            taskVersion: 1,
            attempts: [{ model: 'gemini/gemini-3.5-flash-lite', outcome: 'ok' }],
          },
        }),
      );

    const repairRes = await runThcsRepairViaPort({
      scope: 'section',
      text: 'PART 1',
      defects: [{ code: 'MISSING_OPTIONS', message: 'No options' }],
    });
    expect(repairRes).toMatchObject({ ok: true, text: expect.stringContaining('Fixed') });
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      taskId: 'thcs.repair',
      input: {
        scope: 'section',
        text: 'PART 1',
        defects: [{ code: 'MISSING_OPTIONS', message: 'No options' }],
      },
    });

    const compRes = await runThcsCompromiseViaPort(
      { route: 'true-false', sectionText: 'PART 1', originalContextLength: 50 },
      { exclude: ['groq/qwen3.8-27b'] },
    );
    expect(compRes).toMatchObject({ ok: true, meta: { model: 'cf/gemma-4-26b-a4b-it' } });
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({
      taskId: 'thcs.compromise',
      input: { route: 'true-false', sectionText: 'PART 1', originalContextLength: 50 },
      exclude: ['groq/qwen3.8-27b'],
    });

    const inferRes = await runThcsAnswerInferenceViaPort({
      sections: [
        {
          name: 'PART 1',
          questions: [
            {
              number: 1,
              text: 'She ______ home.',
              options: [
                { letter: 'A', text: 'go' },
                { letter: 'B', text: 'goes' },
              ],
            },
          ],
        },
      ],
    });
    expect(inferRes).toMatchObject({ ok: true, text: '1. B [HIGH]' });
    expect(JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body))).toMatchObject({
      taskId: 'thcs.answerInference',
    });
  });
});
