import {
  LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA,
  type ListeningV2ImportTranscriptSegment,
  type ListeningV2TranscriptImportIRv1,
} from './listeningV2Import.types';

/**
 * Matches speaker labels like `Receptionist: Good morning...`, `DR. SMITH: ...`, `Speaker 1: ...`
 * while rejecting timestamps like `12:30` or URLs like `https://...`.
 */
const SPEAKER_LINE_RE = /^([A-Za-z][A-Za-z0-9 .'-]{0,30}):\s+(.+)$/;
const STAGE_HEADER_RE = /^(?:\[[^\]]+\]|\([^)]+\)|(?:PART|SECTION)\s+[1-4]\b.*|AUDIOSCRIPT.*|TRANSCRIPT.*|TAPESCRIPT.*|LISTENING\s+SCRIPT.*)$/i;
const TIMESTAMP_PREFIX_RE = /^\[?(\d{1,2}):(\d{2})(?::(\d{2}))?\]?\s+(.*)$/;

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
    if (!trimmed || STAGE_HEADER_RE.test(trimmed)) continue;

    const { startSeconds, rest } = parseOptionalTimestampPrefix(trimmed);
    if (!rest) continue;

    const speakerMatch = SPEAKER_LINE_RE.exec(rest);
    if (speakerMatch) {
      const speaker = speakerMatch[1]!.trim();
      const text = speakerMatch[2]!.trim();
      if (text) {
        segments.push({ startSeconds, speaker, text });
      }
      continue;
    }

    segments.push({ startSeconds, text: rest });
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
