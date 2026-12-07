import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import {
  LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA,
  LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA,
  type ListeningV2ImportTranscriptSegment,
  type ListeningV2MultiPartTranscriptImportIRv1,
  type ListeningV2MultiPartTranscriptPartEntry,
  type ListeningV2TranscriptImportIRv1,
} from './listeningV2Import.types';

/**
 * Matches speaker labels like `Receptionist: Good morning...`, `DR. SMITH: ...`, `Speaker 1: ...`
 * while rejecting timestamps like `12:30` or URLs like `https://...`.
 */
const SPEAKER_LINE_RE = /^([A-Za-z][A-Za-z0-9 .'-]{0,30}):\s+(.+)$/;
const STAGE_HEADER_RE = /^(?:\[[^\]]+\]|\([^)]+\)|(?:AUDIOSCRIPT|TRANSCRIPT|TAPESCRIPT|LISTENING\s+SCRIPT)S?(?:\s*[:–—-].*)?|[-=*_]{3,})$/i;
const TIMESTAMP_PREFIX_RE = /^\[?(\d{1,2}):(\d{2})(?::(\d{2}))?\]?\s+(.*)$/;

/**
 * Matches standalone Part/Section boundary headers like:
 * - `Part 1`, `PART 2: Campus Tour`, `Section 3 - Research Project`
 * - `## Part 4`, `**Part 1**`, `=== PART 2 ===`, `[Part 3]`, `(Section 4)`
 * - `[Part 1 continued]`, `Part 2 (continued)`
 * Anchored to the start of the line so dialogue like `Speaker: In part 2 we visited...` never triggers a split.
 */
const PART_BOUNDARY_HEADER_RE = /^(?:part|section)\s+([1-4])(?:\s*(?:[:–—-]\s*\S.*|:)|\s+(continued|\(continued\)))?$/i;

function unwrapMarkdownHeading(line: string): string {
  return line
    .replace(/^(?:>\s*)+/, '')
    .replace(/^#{1,6}\s+|\s+#+$/g, '')
    .replace(/^([=*_]{2,})\s*(.*?)\s*\1$/, '$2');
}

function parsePartBoundaryHeader(line: string): {
  readonly partNumber: ListeningV2PartNumber;
  readonly isContinuation: boolean;
} | null {
  const unwrapped = unwrapMarkdownHeading(line)
    .replace(/^\[(.*)\]$|^\((.*)\)$/, '$1$2');
  const m = PART_BOUNDARY_HEADER_RE.exec(unwrapped);
  if (!m) return null;
  const partNumber = Number(m[1]) as ListeningV2PartNumber;
  return { partNumber, isContinuation: Boolean(m[2]) };
}

export function hasMultiplePlainTextTranscriptParts(rawText: string): boolean {
  const parts = new Set<ListeningV2PartNumber>();
  for (const line of rawText.split(/\r?\n/)) {
    const boundary = parsePartBoundaryHeader(line.trim());
    if (boundary) parts.add(boundary.partNumber);
    if (parts.size > 1) return true;
  }
  return false;
}

function parseSpokenLine(trimmed: string): ListeningV2ImportTranscriptSegment | null {
  const { startSeconds, rest } = parseOptionalTimestampPrefix(trimmed);
  if (!rest) return null;

  const speakerMatch = SPEAKER_LINE_RE.exec(rest);
  if (speakerMatch) {
    const speaker = speakerMatch[1]!.trim();
    const text = speakerMatch[2]!.trim();
    return text ? { startSeconds, speaker, text } : null;
  }

  return { startSeconds, text: rest };
}

function parseOptionalTimestampPrefix(line: string): { readonly startSeconds: number; readonly rest: string } {
  const m = TIMESTAMP_PREFIX_RE.exec(line);
  if (!m) return { startSeconds: 0, rest: line };
  const a = Number(m[1]);
  const b = Number(m[2]);
  const c = m[3] !== undefined ? Number(m[3]) : undefined;
  const seconds = c !== undefined ? a * 3600 + b * 60 + c : a * 60 + b;
  return { startSeconds: Number.isFinite(seconds) ? seconds : 0, rest: m[4]!.trim() };
}

/**
 * Deterministic plain-script converter (§2.3 v3.1):
 * converts untimed (or simple timestamped) plain text lines with optional `Speaker:` prefixes
 * into canonical `lisv2-transcript-v1` JSON segments preserving exact input order (`startSeconds: 0`).
 */
export function parsePlainTextTranscriptToIr(rawText: string): {
  readonly ok: true;
  readonly data: ListeningV2TranscriptImportIRv1;
  readonly json: string;
} | {
  readonly ok: false;
  readonly error: string;
} {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return { ok: false, error: 'Paste spoken transcript lines before converting.' };
  }

  const segments: ListeningV2ImportTranscriptSegment[] = [];
  for (const rawLine of normalized.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed || parsePartBoundaryHeader(trimmed) || STAGE_HEADER_RE.test(unwrapMarkdownHeading(trimmed))) continue;
    const segment = parseSpokenLine(trimmed);
    if (segment) segments.push(segment);
  }

  if (segments.length === 0) {
    return { ok: false, error: 'No spoken dialogue lines were found in the pasted script.' };
  }

  const data: ListeningV2TranscriptImportIRv1 = {
    schema: LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA,
    segments,
  };
  return { ok: true, data, json: JSON.stringify(data, null, 2) };
}

/**
 * Deterministic multi-part plain-script converter:
 * splits a full-test audioscript on `Part 1`–`Part 4` / `Section 1`–`Section 4` headers
 * into canonical `lisv2-transcript-multi-v1` JSON without falsely splitting inside dialogue.
 */
export function parsePlainTextMultiPartTranscriptToIr(rawText: string): {
  readonly ok: true;
  readonly data: ListeningV2MultiPartTranscriptImportIRv1;
  readonly json: string;
} | {
  readonly ok: false;
  readonly error: string;
} {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return { ok: false, error: 'Paste a full-test audioscript with Part 1–4 headers before converting.' };
  }

  const buckets = new Map<ListeningV2PartNumber, ListeningV2ImportTranscriptSegment[]>();
  let currentPart: ListeningV2PartNumber | undefined;
  const preamble: string[] = [];

  for (const rawLine of normalized.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const boundary = parsePartBoundaryHeader(trimmed);
    if (boundary) {
      const { partNumber, isContinuation } = boundary;
      if (isContinuation && currentPart !== partNumber) {
        return { ok: false, error: `Part ${partNumber} continuation must follow its active Part ${partNumber} header.` };
      }
      if (buckets.has(partNumber) && !isContinuation) {
        return {
          ok: false,
          error: `Duplicate Part ${partNumber} header found. Keep all lines for Part ${partNumber} under one header (or mark continuations as "Part ${partNumber} continued").`,
        };
      }
      if (!isContinuation) buckets.set(partNumber, []);
      currentPart = partNumber;
      continue;
    }

    if (STAGE_HEADER_RE.test(unwrapMarkdownHeading(trimmed))) continue;
    const segment = parseSpokenLine(trimmed);
    if (!segment) continue;
    if (currentPart === undefined) preamble.push(trimmed);
    else buckets.get(currentPart)!.push(segment);
  }

  if (currentPart === undefined) {
    return {
      ok: false,
      error: 'No Part 1–4 headers found. Add a header line such as "Part 1" or "Section 1" before each part\'s dialogue.',
    };
  }

  if (preamble.length > 0) {
    const sample = preamble.slice(0, 3).map((line) => `“${line.slice(0, 100)}”`).join(', ');
    return {
      ok: false,
      error: `${preamble.length} line(s) before the first Part header could not be assigned: ${sample}. Move them under the correct Part header.`,
    };
  }

  const parts: ListeningV2MultiPartTranscriptPartEntry[] = [];
  for (const [partNumber, segments] of buckets) {
    if (segments.length > 0) {
      parts.push({ partNumber, segments });
    }
  }

  if (parts.length === 0) {
    return { ok: false, error: 'No spoken dialogue lines were found under the Part 1–4 headers.' };
  }

  const data: ListeningV2MultiPartTranscriptImportIRv1 = {
    schema: LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA,
    parts,
  };
  return { ok: true, data, json: JSON.stringify(data, null, 2) };
}
