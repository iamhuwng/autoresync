import { describe, expect, it, vi } from 'vitest';
import { convertToHtml } from 'mammoth';
import { convertDocxHtmlToStructuredText } from '../../file-extractor/docxTableHtml';
import { createEmptyListeningV2Document } from '../../../types/listeningV2.types';
import { applyImportToListeningV2Document } from './listeningV2ImportCompiler';
import { checkListeningV2PartEvidence } from './listeningV2ImportEvidence';
import { buildListeningV2FixPrompt } from './listeningV2ImportFixPrompt';
import {
  analyzeListeningV2Source,
  splitSourceZones,
} from './listeningV2ImportSourceZones';
import {
  applyExternalJsonToPartCheckpoint,
  buildCheckpointsFromExternalPaste,
  extractListeningSourceFromFile,
  mergeListeningV2CheckpointsToIR,
  runListeningV2SequentialImport,
  type ListeningV2ImportPartCheckpoint,
} from './listeningV2ImportSession';
import { parsePlainTextTranscriptToIr } from './listeningV2TranscriptPlainText';
import {
  MAX_SCANNED_PDF_OCR_PAGES,
  ocrScannedPdfPages,
  type ListeningV2PdfOcrProgress,
} from './listeningV2PdfOcr';
import {
  DEFAULT_LISTENING_V2_EXTRACT_TIMEOUT_MS,
  requestListeningV2ImportExtract,
  requestListeningV2PdfPageOcr,
} from './listeningV2ImportWorkerClient';
import type { ListeningV2ImportIRv1 } from './listeningV2Import.types';

vi.mock('mammoth', () => ({ convertToHtml: vi.fn() }));

function makeValidPartJson(partNumber: 1 | 2 | 3 | 4, qStart: number, answer?: string): string {
  const ir: ListeningV2ImportIRv1 = {
    schema: 'lisv2-import-v1',
    parts: [
      {
        partNumber,
        title: `Part ${partNumber}`,
        groups: [
          {
            taskType: 'form-completion',
            instructions: 'Complete the form below.',
            wordLimitRule: 'one-word-only',
            formTitle: `Form ${partNumber}`,
            rows: [
              { label: 'Item A', template: `Value {{${qStart}}}` },
              { label: 'Item B', template: `Value {{${qStart + 1}}}` },
            ],
          },
        ],
      },
    ],
    answerKey: {
      [String(qStart)]: { accepted: [answer ?? `ans${qStart}`] },
      [String(qStart + 1)]: { accepted: [`ans${qStart + 1}`] },
    },
  };
  return JSON.stringify(ir);
}

describe('Listening V2 Phase 2H Source Zones, Capability Routing & Evidence', () => {
  it('opts into DOCX marks without losing Part, printed range, table, or answer-key structure', async () => {
    const html = '<p><strong>Part 1</strong></p><p><em>Questions</em> 1–2</p>' +
      '<table><tr><th><strong>Item</strong></th><th>Price</th></tr><tr><td>Bus</td><td><u>{{1}}</u></td></tr></table>' +
      '<p><strong>Part 2</strong></p><p>Questions 11–12</p><p><em>Answer Key</em></p>' +
      '<p><strong>1.</strong> Five</p><p>11. Twelve</p><p><strong>Audioscript</strong></p><p>Example script.</p>';
    expect(convertDocxHtmlToStructuredText(html)).toContain('| Item | Price |');
    expect(convertDocxHtmlToStructuredText(html)).not.toContain('<strong>');

    vi.mocked(convertToHtml).mockResolvedValue({ value: html, messages: [] });
    const file = new File(['fixture'], 'listening.docx');
    Object.defineProperty(file, 'arrayBuffer', { value: () => Promise.resolve(new ArrayBuffer(0)) });
    const extracted = await extractListeningSourceFromFile(file);
    expect(extracted).toMatchObject({ ok: true, channel: 'docx' });
    if (!extracted.ok) return;
    expect(extracted.text).toContain('| <strong>Item</strong> | Price |');
    expect(extracted.text).toContain('| Bus | <u>{{1}}</u> |');

    const analysis = analyzeListeningV2Source(extracted.text, { sourceChannel: extracted.channel });
    expect(analysis.parts.map((part) => [part.partNumber, part.expectedRange?.start, part.suppliedAnswerKeyCount]))
      .toEqual([[1, 1, 1], [2, 11, 1]]);
    expect(analysis.parts[0]?.text).toContain('<strong>Part 1</strong>');
    expect(analysis.parts[0]?.filteredAnswerKey).toBe('<strong>1.</strong> Five');
    expect(analysis.questionZone).not.toContain('Example script.');
  });
  it('separates question, Answer Key, and trailing Audioscript zones (excluding trailing PART 1..4 from Part 4)', () => {
    const raw = [
      'Cambridge IELTS Practice Test',
      '',
      'Part 1: Hotel Booking',
      'Questions 1-2',
      'Guest: ____',
      '',
      'Section 4: Urban Lecture',
      'Questions 31-32',
      'Topic: ____',
      '',
      'Answer Key:',
      '1. Taylor',
      '2. Deluxe',
      '31. solar',
      '32. grid',
      '',
      'AUDIOSCRIPT',
      'PART 1',
      'Receptionist: Good morning.',
      'PART 4',
      'Lecturer: Today we examine solar power.',
    ].join('\n');

    const zones = splitSourceZones(raw);
    expect(zones.answerKeyZone).toContain('1. Taylor');
    expect(zones.answerKeyZone).toContain('32. grid');
    expect(zones.audioscriptZone).toContain('Receptionist: Good morning.');
    expect(zones.questionZone).not.toContain('Receptionist: Good morning.');

    const analysis = analyzeListeningV2Source(raw);
    expect(analysis.usedExplicitHeadings).toBe(true);
    expect(analysis.parts).toHaveLength(2);
    expect(analysis.parts[0]?.partNumber).toBe(1);
    expect(analysis.parts[0]?.filteredAnswerKey).toBe('1. Taylor\n2. Deluxe');
    expect(analysis.parts[1]?.partNumber).toBe(4);
    expect(analysis.parts[1]?.text).not.toContain('Lecturer: Today');
    expect(analysis.parts[1]?.filteredAnswerKey).toBe('31. solar\n32. grid');
  });

  it('pre-marks PDF tables/flow-charts and visual-labelling as Use External AI (§4.6)', () => {
    const pdfTable = analyzeListeningV2Source(
      'PART 1\nQuestions 1-5\nComplete the table below.\nName | Fee',
      { sourceChannel: 'pdf' },
    );
    expect(pdfTable.parts[0]?.routingHint.route).toBe('external-ai');
    expect(pdfTable.parts[0]?.routingHint.code).toBe('pdf_flattened_grid');

    const docxTable = analyzeListeningV2Source(
      'PART 1\nQuestions 1-5\nComplete the table below.\n| Name | Fee |',
      { sourceChannel: 'docx' },
    );
    expect(docxTable.parts[0]?.routingHint.route).toBe('in-app');

    const mapLabelling = analyzeListeningV2Source(
      'PART 2\nQuestions 11-15\nLabel the map below.',
      { sourceChannel: 'paste' },
    );
    expect(mapLabelling.parts[0]?.routingHint.route).toBe('external-ai');
    expect(mapLabelling.parts[0]?.routingHint.code).toBe('visual_labelling_image_required');
  });

  it('treats IELTS 10-per-Part prior as warning-only when no explicit source range is printed', () => {
    const ir = JSON.parse(makeValidPartJson(1, 1)) as ListeningV2ImportIRv1;
    const evidence = checkListeningV2PartEvidence({ partNumber: 1, compiledPartIr: ir });
    expect(evidence.ok).toBe(true);
    expect(evidence.issues).toEqual([]);
    expect(evidence.warnings.some((w) => w.code === 'ielts_part_prior_mismatch')).toBe(true);
  });

  it('surfaces unbound supplied answer-key rows as non-blocking warnings with redacted diagnostics and repair metadata (two-tier)', () => {
    const ir = JSON.parse(makeValidPartJson(1, 1)) as ListeningV2ImportIRv1;
    const withoutQ2: ListeningV2ImportIRv1 = { ...ir, answerKey: { '1': { accepted: ['Taylor'] } } };
    const evidence = checkListeningV2PartEvidence({
      partNumber: 1,
      compiledPartIr: withoutQ2,
      suppliedAnswerKeyText: '1. Taylor\n2. SECRET_ANSWER_VALUE\n11. OtherPart',
    });
    expect(evidence.ok).toBe(true);
    expect(evidence.issues).toEqual([]);
    expect(evidence.unboundAnswerKeyNumbers).toEqual([2]);
    const unboundWarn = evidence.warnings.find((w) => w.code === 'unbound_supplied_answer_key');
    expect(unboundWarn).toBeDefined();
    expect(unboundWarn?.message).not.toContain('SECRET_ANSWER_VALUE');
  });

  it('converts plain-text audioscript deterministically preserving speaker lines and startSeconds: 0 order', () => {
    const res = parsePlainTextTranscriptToIr(
      'AUDIOSCRIPT\nReceptionist: Good morning.\n\nCaller: Hello there.\n[00:15] Receptionist: Welcome.',
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.segments).toEqual([
      { startSeconds: 0, speaker: 'Receptionist', text: 'Good morning.' },
      { startSeconds: 0, speaker: 'Caller', text: 'Hello there.' },
      { startSeconds: 15, speaker: 'Receptionist', text: 'Welcome.' },
    ]);
  });
});

describe('Listening V2 Phase 2H Sequential Runner, Repair & Quota Halt', () => {
  it('uses 120s timeout, sends previousOutput on schema repair, omits previousOutput on ai_incomplete, and formats source-term fix prompts', async () => {
    expect(DEFAULT_LISTENING_V2_EXTRACT_TIMEOUT_MS).toBe(120_000);

    const fetchMock = vi
      .fn()
      // Part 1 attempt 1 -> ai_incomplete -> retry MUST omit previousOutput
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'ai_incomplete', message: 'Truncated' }), { status: 502 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ ok: true, partNumber: 1, rawText: makeValidPartJson(1, 1), model: '@cf/google/gemma-4-26b-a4b-it', usage: { promptTokens: 2000, completionTokens: 800 } }),
          { status: 200 },
        ),
      )
      // Part 2 attempt 1 -> invalid schema -> retry MUST carry previousOutput + source-term repairErrors
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, partNumber: 2, rawText: '{"schema":"wrong"}', model: '@cf/google/gemma-4-26b-a4b-it' }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, partNumber: 2, rawText: makeValidPartJson(2, 11), model: '@cf/google/gemma-4-26b-a4b-it' }), { status: 200 }),
      );

    const final = await runListeningV2SequentialImport({
      checkpoints: [
        { partNumber: 1, sourceText: 'Part 1\nQuestions 1-2', status: 'pending', attempts: 0 },
        { partNumber: 2, sourceText: 'Part 2\nQuestions 11-12', status: 'pending', attempts: 0 },
      ],
      onCheckpointUpdate: vi.fn(),
      deps: { fetchImpl: fetchMock as unknown as typeof fetch, getAuthToken: async () => 't1', workerBaseUrl: 'https://worker.example.com' },
    });

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(final[0]?.status).toBe('ready');
    expect(final[0]?.usage).toEqual({ promptTokens: 2000, completionTokens: 800 });
    expect(final[1]?.status).toBe('ready');

    const part1RetryBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as Record<string, unknown>;
    expect(part1RetryBody.previousOutput).toBeUndefined();
    expect(part1RetryBody.expectedQuestions).toEqual({ start: 1, end: 2 });

    const part2RetryBody = JSON.parse(String(fetchMock.mock.calls[3]?.[1]?.body)) as { previousOutput?: string; repairErrors?: string[] };
    expect(part2RetryBody.previousOutput).toBe('{"schema":"wrong"}');
    expect(part2RetryBody.repairErrors?.length).toBeGreaterThan(0);

    const fixPrompt = buildListeningV2FixPrompt({
      partNumber: 2,
      expectedQuestions: { start: 11, end: 20 },
      issues: [{ path: '$.parts[0].groups', code: 'incomplete_question_coverage', partNumber: 2, questionNumbers: [18, 19, 20], message: 'Missing 18-20', severity: 'error' }],
    });
    expect(fixPrompt).toContain('Part 2');
    expect(fixPrompt).toContain('Questions 11-20');
    expect(fixPrompt).toContain('Questions 18-20');
  });

  it('halts sequence on ai_quota_exhausted without retrying, preserves checkpoints, supports External JSON recovery & apply', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, partNumber: 1, rawText: makeValidPartJson(1, 1), model: '@cf/google/gemma-4-26b-a4b-it' }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'ai_quota_exhausted', message: 'Daily quota reached (00:00 UTC)' }), { status: 429 }),
      );

    const partial = await runListeningV2SequentialImport({
      checkpoints: [
        { partNumber: 1, sourceText: 'Part 1', status: 'pending', attempts: 0 },
        { partNumber: 2, sourceText: 'Part 2', status: 'pending', attempts: 0 },
        { partNumber: 3, sourceText: 'Part 3', status: 'pending', attempts: 0 },
      ],
      onCheckpointUpdate: vi.fn(),
      deps: { fetchImpl: fetchMock as unknown as typeof fetch, getAuthToken: async () => 't1', workerBaseUrl: 'https://worker.example.com' },
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(partial[0]?.status).toBe('ready');
    expect(partial[1]?.status).toBe('failed');
    expect(partial[1]?.errorCode).toBe('ai_quota_exhausted');
    expect(partial[2]?.status).toBe('pending');

    const recovered = applyExternalJsonToPartCheckpoint(partial[1]!, makeValidPartJson(2, 11));
    expect(recovered.ok).toBe(true);
    if (!recovered.ok) return;

    const merged = mergeListeningV2CheckpointsToIR([partial[0]!, recovered.checkpoint, partial[2]!]);
    expect(merged?.parts.map((p) => p.partNumber)).toEqual([1, 2]);
    const applied = applyImportToListeningV2Document(createEmptyListeningV2Document(), merged!, { mode: 'full-test' });
    expect(applied.ok).toBe(true);
    if (applied.ok) expect(applied.summary.questionCount).toBe(4);
  });

  it('never auto-retries ai_timeout, ai_busy, or restore_in_progress, and redacts raw malformed JSON in repairErrors', async () => {
    for (const [status, code] of [
      [504, 'ai_timeout'],
      [503, 'ai_busy'],
      [503, 'restore_in_progress'],
    ] as const) {
      const fetchMock = vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify({ error: code, message: 'No auto retry' }), { status }),
      );
      const res = await runListeningV2SequentialImport({
        checkpoints: [{ partNumber: 1, sourceText: 'Part 1', status: 'pending', attempts: 0 }],
        onCheckpointUpdate: vi.fn(),
        deps: { fetchImpl: fetchMock as unknown as typeof fetch, getAuthToken: async () => 't', workerBaseUrl: 'https://w.example.com' },
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(res[0]?.errorCode).toBe(code);
      expect(res[0]?.repairable).toBe(false);
    }

    const fetchMalformed = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, partNumber: 1, rawText: 'RAW_SECRET_PROSE_TOKEN', model: '@cf/google/gemma-4-26b-a4b-it' }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, partNumber: 1, rawText: makeValidPartJson(1, 1), model: '@cf/google/gemma-4-26b-a4b-it' }), { status: 200 }),
      );
    await runListeningV2SequentialImport({
      checkpoints: [{ partNumber: 1, sourceText: 'Part 1', status: 'pending', attempts: 0 }],
      onCheckpointUpdate: vi.fn(),
      deps: { fetchImpl: fetchMalformed as unknown as typeof fetch, getAuthToken: async () => 't', workerBaseUrl: 'https://w.example.com' },
    });
    const retryBody = JSON.parse(String(fetchMalformed.mock.calls[1]?.[1]?.body)) as { repairErrors?: string[] };
    expect(retryBody.repairErrors?.[0]).not.toContain('RAW_SECRET_PROSE_TOKEN');
  });

  it('rejects duplicate question numbers on Part recovery & merge, clears colliding merge keys, uses filteredAnswerKey, skips external-ai Parts, and aggregates repair token usage', async () => {
    const readyPart1: ListeningV2ImportPartCheckpoint = {
      partNumber: 1,
      sourceText: 'Part 1',
      status: 'ready',
      attempts: 1,
      ir: JSON.parse(makeValidPartJson(1, 1)) as ListeningV2ImportIRv1,
    };
    const failedPart2: ListeningV2ImportPartCheckpoint = {
      partNumber: 2,
      sourceText: 'Part 2',
      status: 'failed',
      attempts: 1,
    };

    // P1-1: recovering Part 2 with duplicate Q1-Q2 must fail and preserve Part 1
    const dupRecovery = applyExternalJsonToPartCheckpoint(
      failedPart2,
      makeValidPartJson(2, 1),
      undefined,
      [readyPart1, failedPart2],
    );
    expect(dupRecovery.ok).toBe(false);
    if (!dupRecovery.ok) {
      expect(dupRecovery.errors.some((e) => e.code === 'duplicate_question_number')).toBe(true);
    }

    // P1-1: merge rejects duplicate question numbers & duplicate partNumber
    expect(
      mergeListeningV2CheckpointsToIR([
        readyPart1,
        { ...readyPart1, partNumber: 2, ir: JSON.parse(makeValidPartJson(2, 1)) as ListeningV2ImportIRv1 },
      ]),
    ).toBeNull();
    expect(mergeListeningV2CheckpointsToIR([readyPart1, { ...readyPart1 }])).toBeNull();

    // P1-2: cross-Part straddling range key does not disable Apply (clears conflicting key)
    const part1WithStraddle = JSON.parse(makeValidPartJson(1, 1)) as ListeningV2ImportIRv1;
    const part2WithStraddle = JSON.parse(makeValidPartJson(2, 11)) as ListeningV2ImportIRv1;
    const mergedClean = mergeListeningV2CheckpointsToIR([
      { ...readyPart1, ir: { ...part1WithStraddle, answerKey: { ...part1WithStraddle.answerKey, '1-12': { accepted: ['bad'] } } } },
      { ...readyPart1, partNumber: 2, ir: { ...part2WithStraddle, answerKey: { ...part2WithStraddle.answerKey, '1-12': { accepted: ['other'] } } } },
    ]);
    expect(mergedClean).not.toBeNull();
    expect(mergedClean?.answerKey['1-12']).toBeUndefined();
    expect(mergedClean?.answerKey['1']).toEqual({ accepted: ['ans1'] });
    expect(mergedClean?.answerKey['11']).toEqual({ accepted: ['ans11'] });

    // P1-3 & P2-6: uses checkpoint.filteredAnswerKey, skips external-ai Part, repairs unbound supplied key once then completes ready, and aggregates usage
    const missingQ2Ir = JSON.parse(makeValidPartJson(1, 1)) as ListeningV2ImportIRv1;
    delete (missingQ2Ir.answerKey as Record<string, unknown>)['2'];
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            partNumber: 1,
            rawText: JSON.stringify(missingQ2Ir),
            model: '@cf/google/gemma-4-26b-a4b-it',
            usage: { promptTokens: 1000, completionTokens: 400 },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            partNumber: 1,
            rawText: JSON.stringify(missingQ2Ir),
            model: '@cf/google/gemma-4-26b-a4b-it',
            usage: { promptTokens: 1200, completionTokens: 450 },
          }),
          { status: 200 },
        ),
      );

    const ran = await runListeningV2SequentialImport({
      checkpoints: [
        {
          partNumber: 1,
          sourceText: 'Part 1',
          filteredAnswerKey: '1. ans1\n2. ans2',
          status: 'pending',
          attempts: 0,
        },
        {
          partNumber: 2,
          sourceText: 'Part 2 map',
          status: 'pending',
          attempts: 0,
          routingHint: { route: 'external-ai', code: 'visual_labelling_image_required', reason: 'Map image' },
        },
      ],
      onCheckpointUpdate: vi.fn(),
      deps: { fetchImpl: fetchMock as unknown as typeof fetch, getAuthToken: async () => 't1', workerBaseUrl: 'https://w.example.com' },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as { answerKeyText?: string };
    expect(firstBody.answerKeyText).toBe('1. ans1\n2. ans2');
    expect(ran[0]?.status).toBe('ready');
    expect(ran[0]?.usage).toEqual({ promptTokens: 2200, completionTokens: 850 });
    expect(ran[0]?.warnings?.some((w) => w.code === 'unbound_supplied_answer_key')).toBe(true);
    expect(ran[1]?.status).toBe('pending');
  });

  it('classifies post-header response body abort as ai_timeout rather than ai_unavailable (P2-3)', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const signal = init?.signal;
      return {
        status: 200,
        ok: true,
        text: () =>
          new Promise<string>((_resolve, reject) => {
            signal?.addEventListener('abort', () => {
              reject(Object.assign(new Error('Body stream aborted'), { name: 'AbortError' }));
            });
          }),
      } as unknown as Response;
    });

    const result = await requestListeningV2ImportExtract(
      { partNumber: 1, sourceText: 'Part 1\nQuestions 1-2' },
      {
        fetchImpl: fetchMock as unknown as typeof fetch,
        getAuthToken: async () => 't1',
        workerBaseUrl: 'https://w.example.com',
        timeoutMs: 15,
      },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('ai_timeout');
    }
  });

  it('flags split Choose TWO source ranges in evidence check while accepting adjacent Q11-12 + Q13-14 and ordinary 2-item MCQ', () => {
    const splitSource = [
      'PART 2',
      'Questions 11-12',
      'Choose TWO letters, A-E.',
      'Which TWO facilities are free?',
      'Questions 13-14',
      'Choose TWO letters, A-E.',
      'Which TWO events require booking?',
    ].join('\n');

    const splitIr: ListeningV2ImportIRv1 = {
      schema: 'lisv2-import-v1',
      parts: [
        {
          partNumber: 2,
          groups: [
            {
              taskType: 'multiple-choice',
              instructions: 'Choose TWO letters, A-E.',
              items: [
                { questionNumber: 11, prompt: 'Facility 1', options: [{ label: 'A', text: 'One' }, { label: 'B', text: 'Two' }] },
                { questionNumber: 12, prompt: 'Facility 2', options: [{ label: 'A', text: 'One' }, { label: 'B', text: 'Two' }] },
              ],
            },
            {
              taskType: 'multiple-select',
              instructions: 'Choose TWO letters, A-E.',
              questionNumbers: [13, 14],
              selectionLimit: 2,
              prompt: 'Which TWO events require booking?',
              options: [{ label: 'A', text: 'Tour' }, { label: 'B', text: 'Talk' }, { label: 'C', text: 'Lunch' }],
            },
          ],
        },
      ],
      answerKey: { '11': { accepted: ['A'] }, '12': { accepted: ['B'] }, '13-14': { accepted: ['A', 'C'] } },
    };
    const splitCheck = checkListeningV2PartEvidence({ partNumber: 2, compiledPartIr: splitIr, sourceText: splitSource });
    expect(splitCheck.ok).toBe(false);
    expect(splitCheck.issues.some((i) => i.code === 'multi_select_ownership_mismatch' && i.questionNumbers?.join(',') === '11,12')).toBe(true);

    const validAdjacentIr: ListeningV2ImportIRv1 = {
      schema: 'lisv2-import-v1',
      parts: [
        {
          partNumber: 2,
          groups: [
            {
              taskType: 'multiple-select',
              instructions: 'Choose TWO letters, A-E.',
              questionNumbers: [11, 12],
              selectionLimit: 2,
              prompt: 'Which TWO facilities are free?',
              options: [{ label: 'A', text: 'Pool' }, { label: 'B', text: 'Gym' }, { label: 'C', text: 'Sauna' }],
            },
            {
              taskType: 'multiple-select',
              instructions: 'Choose TWO letters, A-E.',
              questionNumbers: [13, 14],
              selectionLimit: 2,
              prompt: 'Which TWO events require booking?',
              options: [{ label: 'A', text: 'Tour' }, { label: 'B', text: 'Talk' }, { label: 'C', text: 'Lunch' }],
            },
          ],
        },
      ],
      answerKey: { '11-12': { accepted: ['A', 'B'] }, '13-14': { accepted: ['A', 'C'] } },
    };
    const validCheck = checkListeningV2PartEvidence({ partNumber: 2, compiledPartIr: validAdjacentIr, sourceText: splitSource });
    expect(validCheck.ok).toBe(true);

    const singleMcqSource = 'PART 2\nQuestions 11-12\nChoose the correct letter, A, B or C.\n11 First question\n12 Second question';
    const singleMcqIr: ListeningV2ImportIRv1 = {
      schema: 'lisv2-import-v1',
      parts: [
        {
          partNumber: 2,
          groups: [
            {
              taskType: 'multiple-choice',
              instructions: 'Choose the correct letter, A, B or C.',
              items: [
                { questionNumber: 11, prompt: 'First?', options: [{ label: 'A', text: 'One' }, { label: 'B', text: 'Two' }] },
                { questionNumber: 12, prompt: 'Second?', options: [{ label: 'A', text: 'One' }, { label: 'B', text: 'Two' }] },
              ],
            },
          ],
        },
      ],
      answerKey: { '11': { accepted: ['A'] }, '12': { accepted: ['B'] } },
    };
    expect(checkListeningV2PartEvidence({ partNumber: 2, compiledPartIr: singleMcqIr, sourceText: singleMcqSource }).ok).toBe(true);
  });

  it('does not duplicate un-prefixed top-level External AI notes across all 4 Parts when splitting and merging checkpoints', () => {
    const fourPartPayload: ListeningV2ImportIRv1 = {
      schema: 'lisv2-import-v1',
      parts: [
        JSON.parse(makeValidPartJson(1, 1)).parts[0],
        JSON.parse(makeValidPartJson(2, 3)).parts[0],
        JSON.parse(makeValidPartJson(3, 5)).parts[0],
        JSON.parse(makeValidPartJson(4, 7)).parts[0],
      ],
      answerKey: {
        '1': { accepted: ['ans1'] },
        '2': { accepted: ['ans2'] },
        '3': { accepted: ['ans3'] },
        '4': { accepted: ['ans4'] },
        '5': { accepted: ['ans5'] },
        '6': { accepted: ['ans6'] },
        '7': { accepted: ['ans7'] },
        '8': { accepted: ['ans8'] },
      },
      notes: [
        'Global note: Audio tracks should be attached per Part.',
        'Part 2: Map image must be uploaded manually.',
        'Part 4: Check spelling variant on Q7.',
      ],
    };

    const built = buildCheckpointsFromExternalPaste(JSON.stringify(fourPartPayload));
    expect(built.rootErrors).toEqual([]);

    expect(built.checkpoints).toHaveLength(4);
    expect(built.globalNotes).toEqual(['Global note: Audio tracks should be attached per Part.']);
    expect(built.checkpoints[0]?.notes).toBeUndefined();
    expect(built.checkpoints[1]?.notes).toEqual(['Part 2: Map image must be uploaded manually.']);
    expect(built.checkpoints[2]?.notes).toBeUndefined();
    expect(built.checkpoints[3]?.notes).toEqual(['Part 4: Check spelling variant on Q7.']);

    const mergedAll = mergeListeningV2CheckpointsToIR(built.checkpoints, built.globalNotes);
    expect(mergedAll?.notes).toEqual([
      'Global note: Audio tracks should be attached per Part.',
      'Part 2: Map image must be uploaded manually.',
      'Part 4: Check spelling variant on Q7.',
    ]);

    // Even when Part 1 failed and only Parts 2-4 are applied, global notes are preserved once
    const mergedWithoutPart1 = mergeListeningV2CheckpointsToIR(built.checkpoints.slice(1), built.globalNotes);
    expect(mergedWithoutPart1?.notes).toEqual([
      'Global note: Audio tracks should be attached per Part.',
      'Part 2: Map image must be uploaded manually.',
      'Part 4: Check spelling variant on Q7.',
    ]);
  });

  it('runs client-driven multi-step OCR for scanned PDFs, merges mixed pages in order, respects 20-page cap, halts on quota, and allows pdf-ocr tables', async () => {
    const progressEvents: ListeningV2PdfOcrProgress[] = [];
    const requestPageOcr = vi.fn(async ({ pageNumber }: { readonly pageNumber: number }) => ({
      ok: true as const,
      pageNumber,
      text: pageNumber === 2
        ? 'PART 2\nQuestions 11-15\nComplete the table below.\n| Day | Activity |\n| --- | --- |\n| Tue | 11 ___ |'
        : 'PART 3\nQuestions 21-25\n21. Topic: ___',
      model: 'gemini/gemini-3.5-flash-lite',
    }));

    const mixedResult = await ocrScannedPdfPages(
      new File(['pdf'], 'scanned.pdf', { type: 'application/pdf' }),
      {
        pageCount: 3,
        pages: [
          { pageNumber: 1, text: 'PART 1\nQuestions 1-10\n1. Name: ___', nonWhitespaceCharCount: 30, hasImageContent: false, needsOcr: false },
          { pageNumber: 2, text: '', nonWhitespaceCharCount: 0, hasImageContent: true, needsOcr: true },
          { pageNumber: 3, text: 'Page 3', nonWhitespaceCharCount: 5, hasImageContent: true, needsOcr: true },
        ],
      },
      {
        onProgress: (p) => progressEvents.push(p),
        deps: {
          renderPageToImage: async () => ({ mimeType: 'image/jpeg', imageBase64: 'AAAA' }),
          requestPageOcr,
        },
      },
    );

    expect(mixedResult).toMatchObject({ ok: true, ocrPageCount: 2 });
    if (!mixedResult.ok) return;
    expect(progressEvents).toEqual([
      { currentPage: 2, totalPages: 3, ocrPageIndex: 1, totalOcrPages: 2 },
      { currentPage: 3, totalPages: 3, ocrPageIndex: 2, totalOcrPages: 2 },
    ]);
    expect(mixedResult.text).toContain('PART 1');
    expect(mixedResult.text).toContain('| Tue | 11 ___ |');
    expect(mixedResult.text).toContain('PART 3');
    expect(mixedResult.text.indexOf('PART 1')).toBeLessThan(mixedResult.text.indexOf('PART 2'));
    expect(mixedResult.text.indexOf('PART 2')).toBeLessThan(mixedResult.text.indexOf('PART 3'));

    // pdf-ocr channel must NOT trigger pdf_flattened_grid or lock out scanned maps/diagrams
    const analyzedOcr = analyzeListeningV2Source(mixedResult.text, { sourceChannel: 'pdf-ocr' });
    expect(analyzedOcr.parts[1]?.routingHint.route).toBe('in-app');
    const ocrMap = analyzeListeningV2Source('**PART 2**\n**Questions 11-15**\nLabel the map below.\n[Visual diagram/map present]', { sourceChannel: 'pdf-ocr' });
    expect(ocrMap.parts[0]?.partNumber).toBe(2);
    expect(ocrMap.parts[0]?.expectedRange).toMatchObject({ start: 11, end: 15 });
    expect(ocrMap.parts[0]?.routingHint.route).toBe('in-app');

    // Markdown-bold headings, word-form PART numbers, and headingless multi-band IELTS tests all split cleanly
    const mdAndWordSplit = analyzeListeningV2Source(
      '**PART ONE**\nQuestions 1-10\n1 ___\n## **SECTION TWO**\nQuestions 11-20\n11 ___\n**ANSWER KEY**\n1. Alpha\n11. Beta',
      { sourceChannel: 'pdf-ocr' },
    );
    expect(mdAndWordSplit.parts.map((p) => p.partNumber)).toEqual([1, 2]);
    expect(mdAndWordSplit.parts[0]?.filteredAnswerKey).toBe('1. Alpha');
    expect(mdAndWordSplit.parts[1]?.filteredAnswerKey).toBe('11. Beta');

    const bandFallback = analyzeListeningV2Source(
      'Questions 1-10\n1. Name: ___\nQuestions 11-15\n11. Stop: ___\nQuestions 21-30\n21. Topic: ___',
      { sourceChannel: 'pdf-ocr' },
    );
    expect(bandFallback.parts.map((p) => p.partNumber)).toEqual([1, 2, 3]);
    expect(bandFallback.parts[1]?.expectedRange).toMatchObject({ start: 11, end: 15 });

    // Enforces 20-page scan cap honestly
    const tooManyPages = await ocrScannedPdfPages(
      new File(['pdf'], 'huge.pdf', { type: 'application/pdf' }),
      {
        pageCount: MAX_SCANNED_PDF_OCR_PAGES + 1,
        pages: Array.from({ length: MAX_SCANNED_PDF_OCR_PAGES + 1 }, (_, idx) => ({
          pageNumber: idx + 1,
          text: '',
          nonWhitespaceCharCount: 0,
          hasImageContent: true,
          needsOcr: true,
        })),
      },
    );
    expect(tooManyPages).toMatchObject({ ok: false, code: 'too_many_scanned_pages' });

    // Halts immediately on fatal quota error without requesting later pages
    const quotaSpy = vi.fn().mockResolvedValueOnce({
      ok: false as const,
      status: 429,
      code: 'ai_quota_exhausted' as const,
      message: 'Daily AI quota exhausted.',
    });
    const halted = await ocrScannedPdfPages(
      new File(['pdf'], 'scan.pdf', { type: 'application/pdf' }),
      {
        pageCount: 2,
        pages: [
          { pageNumber: 1, text: '', nonWhitespaceCharCount: 0, hasImageContent: true, needsOcr: true },
          { pageNumber: 2, text: '', nonWhitespaceCharCount: 0, hasImageContent: true, needsOcr: true },
        ],
      },
      {
        deps: {
          renderPageToImage: async () => ({ mimeType: 'image/jpeg', imageBase64: 'AAAA' }),
          requestPageOcr: quotaSpy,
        },
      },
    );
    expect(halted).toEqual({ ok: false, code: 'ai_quota_exhausted', error: 'Daily AI quota exhausted.' });
    expect(quotaSpy).toHaveBeenCalledOnce();

    // requestListeningV2PdfPageOcr calls /api/listening-v2/import-ocr cleanly
    const ocrFetch = vi.fn(async () => new Response(JSON.stringify({ ok: true, pageNumber: 1, text: 'OCR text', model: 'gemini' }), { status: 200 }));
    const clientRes = await requestListeningV2PdfPageOcr(
      { pageNumber: 1, totalPages: 2, mimeType: 'image/jpeg', imageBase64: 'AAAA' },
      { fetchImpl: ocrFetch as unknown as typeof fetch, getAuthToken: async () => 'tok', workerBaseUrl: 'https://worker.example' },
    );
    expect(clientRes).toEqual({ ok: true, pageNumber: 1, text: 'OCR text', model: 'gemini' });
    expect(ocrFetch).toHaveBeenCalledWith('https://worker.example/api/listening-v2/import-ocr', expect.objectContaining({ method: 'POST' }));
  });

  it('scopes single-slot Part N answer keys to Part N prior range when Full Test key is pasted, falling back to 1-10 keys', () => {
    const fullKey = ['1. Alpha', '2. Beta', '21. Gamma', '22. Delta', '31. Omega'].join('\n');
    const scopedToPart3 = analyzeListeningV2Source('Lecture discussion notes\nTopic: ___', {
      defaultPartNumber: 3,
      scopeSinglePartToPriorRange: true,
      externalAnswerKeyText: fullKey,
    });
    expect(scopedToPart3.parts[0]?.partNumber).toBe(3);
    expect(scopedToPart3.parts[0]?.filteredAnswerKey).toBe('21. Gamma\n22. Delta');

    const localOneToTenKey = ['1. Alpha', '2. Beta'].join('\n');
    const fallbackForPart3 = analyzeListeningV2Source('Lecture discussion notes\nTopic: ___', {
      defaultPartNumber: 3,
      scopeSinglePartToPriorRange: true,
      externalAnswerKeyText: localOneToTenKey,
    });
    expect(fallbackForPart3.parts[0]?.filteredAnswerKey).toBe('1. Alpha\n2. Beta');
  });
});
