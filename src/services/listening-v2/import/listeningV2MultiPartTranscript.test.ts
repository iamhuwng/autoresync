import { describe, expect, it } from 'vitest';
import { createBlankListeningV2Document } from '../../../components/listening-v2/studio/listeningV2StudioFactories';
import {
  LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA,
  LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA,
} from './listeningV2Import.types';
import { allocateListeningV2MultiPartTranscripts } from './listeningV2ImportCompiler';
import {
  parseListeningV2MultiPartTranscriptImportJson,
  parseListeningV2TranscriptImportPayload,
} from './listeningV2ImportParser';
import { buildListeningV2TranscriptPrompt } from './listeningV2ImportPrompt';
import { parsePlainTextMultiPartTranscriptToIr } from './listeningV2TranscriptPlainText';

describe('Multi-part Listening V2 transcript import services', () => {
  it('builds single-part (with displayPartNumber) and all-parts AI prompts', () => {
    const single = buildListeningV2TranscriptPrompt({ partNumber: 1, displayPartNumber: 4 });
    expect(single).toContain('Listening Part 4');
    expect(single).toContain(LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA);

    const allParts = buildListeningV2TranscriptPrompt({ mode: 'all-parts' });
    expect(allParts).toContain(LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA);
    expect(allParts).toContain('"parts"');
    expect(allParts).toContain('"partNumber": 1');
  });

  it('parses valid multi-part JSON and unified single/multi payloads with tolerant fences', () => {
    const fencedMulti = [
      'Here is the transcript JSON:',
      '```json',
      JSON.stringify({
        schema: LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA,
        parts: [
          { partNumber: 1, segments: [{ startSeconds: 0, speaker: 'Host', text: 'Welcome to Part 1.' }] },
          { partNumber: 3, segments: [{ startSeconds: 5, speaker: 'Tutor', text: 'Let us review the study.' }] },
        ],
      }),
      '```',
    ].join('\n');

    const multi = parseListeningV2MultiPartTranscriptImportJson(fencedMulti);
    expect(multi.ok).toBe(true);
    if (multi.ok) {
      expect(multi.data.parts).toHaveLength(2);
      expect(multi.data.parts[1]?.partNumber).toBe(3);
    }

    const unifiedMulti = parseListeningV2TranscriptImportPayload(fencedMulti);
    expect(unifiedMulti.ok).toBe(true);
    if (unifiedMulti.ok) {
      expect(unifiedMulti.data.schema).toBe(LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA);
    }

    const unifiedSingle = parseListeningV2TranscriptImportPayload(
      JSON.stringify({
        schema: LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA,
        segments: [{ startSeconds: 0, text: 'Single line.' }],
      }),
    );
    expect(unifiedSingle.ok).toBe(true);
    if (unifiedSingle.ok) {
      expect(unifiedSingle.data.schema).toBe(LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA);
    }
  });

  it('rejects duplicate partNumbers and empty segment arrays in multi-part JSON', () => {
    const dup = parseListeningV2MultiPartTranscriptImportJson(
      JSON.stringify({
        schema: LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA,
        parts: [
          { partNumber: 1, segments: [{ startSeconds: 0, text: 'A' }] },
          { partNumber: 1, segments: [{ startSeconds: 0, text: 'B' }] },
        ],
      }),
    );
    expect(dup.ok).toBe(false);
    if (!dup.ok) {
      expect(dup.errors.some((e) => e.code === 'duplicate_part_number')).toBe(true);
    }
    const empty = parseListeningV2MultiPartTranscriptImportJson(JSON.stringify({
      schema: LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA,
      parts: [{ partNumber: 1, segments: [] }],
    }));
    expect(empty).toMatchObject({ ok: false, errors: [{ code: 'empty_transcript', path: '$.parts[0].segments' }] });
  });

  it('ignores unrelated objects and rejects multiple transcript objects, including identical copies', () => {
    const single = JSON.stringify({ schema: LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA, segments: [{ startSeconds: 0, text: 'Single line.' }] });
    const multi = JSON.stringify({ schema: LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA, parts: [
      { partNumber: 3, segments: [{ startSeconds: 0, text: 'Part three.' }] },
    ] });
    const fence = (json: string) => `\`\`\`json\n${json}\n\`\`\``;
    expect(parseListeningV2TranscriptImportPayload(`Metadata {"schema":"unrelated"}\n${fence(multi)}\n{"checksum":42}`))
      .toMatchObject({ ok: true, data: { schema: LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA } });
    for (const input of [`${fence(single)}\n${multi}`, `${fence(multi)}\n${fence(multi)}`]) {
      expect(parseListeningV2TranscriptImportPayload(input))
        .toMatchObject({ ok: false, errors: [{ code: 'ambiguous_json_payload' }] });
    }
  });

  it('splits multi-part plain scripts on Part/Section headers without false splits in dialogue', () => {
    const script = [
      'AUDIOSCRIPT',
      '## Part 1: Sports Centre Enquiry',
      '00:05 Receptionist: Good morning, how can I help?',
      'Caller: In part 2 of the form I saw a fee.',
      'Part 2 discusses the history of the town.',
      '',
      '=== SECTION 2 - Campus Tour ===',
      'Guide: Welcome to the campus.',
      '[pause]',
      'Guide: We start at the library.',
      '',
      '**Part 4**',
      'Lecturer: Weather forecasting began centuries ago.',
    ].join('\n');

    const res = parsePlainTextMultiPartTranscriptToIr(script);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.schema).toBe(LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA);
      expect(res.data.parts.map((p) => p.partNumber)).toEqual([1, 2, 4]);
      expect(res.data.parts[0]?.segments).toEqual([
        { startSeconds: 5, speaker: 'Receptionist', text: 'Good morning, how can I help?' },
        { startSeconds: 0, speaker: 'Caller', text: 'In part 2 of the form I saw a fee.' },
        { startSeconds: 0, text: 'Part 2 discusses the history of the town.' },
      ]);
      expect(res.data.parts[1]?.segments).toHaveLength(2);
      expect(res.data.parts[2]?.segments[0]?.speaker).toBe('Lecturer');
    }
  });

  it('supports continuation headers and rejects missing or out-of-order duplicate headers', () => {
    const noHeaders = parsePlainTextMultiPartTranscriptToIr('Speaker: Hello without any part header.');
    expect(noHeaders.ok).toBe(false);

    const outOfOrderDup = parsePlainTextMultiPartTranscriptToIr(
      'Part 1\nHost: Line 1\nPart 2\nGuide: Line 2\nPart 1\nHost: Duplicate',
    );
    expect(outOfOrderDup.ok).toBe(false);
    expect(parsePlainTextMultiPartTranscriptToIr('Part 1\nHost: One\nPart 1\nHost: Two'))
      .toMatchObject({ ok: false, error: expect.stringContaining('Duplicate Part 1') });
    expect(parsePlainTextMultiPartTranscriptToIr('Part 1\nHost: One\nPart 2\nHost: Two\nPart 1 (continued)\nHost: Three'))
      .toMatchObject({ ok: false, error: expect.stringContaining('continuation must follow') });

    const continued = parsePlainTextMultiPartTranscriptToIr(
      'Part 1\nHost: Line 1\n[Part 1 continued]\nHost: Line 2',
    );
    expect(continued.ok).toBe(true);
    if (continued.ok) {
      expect(continued.data.parts).toHaveLength(1);
      expect(continued.data.parts[0]?.segments).toHaveLength(2);
    }
  });

  it('preserves distinct out-of-order parts and flags spoken preamble', () => {
    const outOfOrder = parsePlainTextMultiPartTranscriptToIr('# Audioscript\n> **Part 3**\nTutor: Three\n[Section 1]\nHost: One\nPart 2 — Tour\nGuide: Two');
    expect(outOfOrder).toMatchObject({ ok: true, data: { parts: [{ partNumber: 3 }, { partNumber: 1 }, { partNumber: 2 }] } });
    expect(parsePlainTextMultiPartTranscriptToIr('AUDIOSCRIPT\nHost: Welcome everyone.\nPart 2\nGuide: Begin.'))
      .toMatchObject({ ok: false, error: expect.stringContaining('Host: Welcome everyone.') });
  });

  it('allocates globally unique segment IDs across all targeted parts and preserves untouched parts', () => {
    const base = createBlankListeningV2Document();
    const withExisting = {
      ...base,
      parts: base.parts.map((p) =>
        p.partNumber === 3
          ? { ...p, transcript: [{ segmentId: 'seg_1', startSeconds: 0, text: 'Existing Part 3 line' }] }
          : p,
      ) as typeof base.parts,
    };

    const { nextDoc, appliedParts } = allocateListeningV2MultiPartTranscripts(withExisting, [
      { partNumber: 1, segments: [{ startSeconds: 0, text: 'P1 A' }, { startSeconds: 10, text: 'P1 B' }] },
      { partNumber: 2, segments: [{ startSeconds: 0, text: 'P2 A' }] },
    ]);

    expect(appliedParts.map((p) => p.partNumber)).toEqual([1, 2]);
    const allIds = nextDoc.parts.flatMap((p) => (p.transcript ?? []).map((s) => s.segmentId));
    expect(new Set(allIds).size).toBe(allIds.length);
    expect(allIds).toContain('seg_1');
    expect(nextDoc.parts[2]?.transcript?.[0]?.text).toBe('Existing Part 3 line');
  });
});
