import type { ListeningV2Document, ListeningV2Part, ListeningV2PartNumber } from '../../../types/listeningV2.types';
import {
  LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA,
  LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA,
  type ListeningV2MultiPartTranscriptPartEntry,
} from '../../../services/listening-v2/import/listeningV2Import.types';
import { parseListeningV2TranscriptImportPayload } from '../../../services/listening-v2/import/listeningV2ImportParser';
import {
  hasMultiplePlainTextTranscriptParts,
  parsePlainTextMultiPartTranscriptToIr,
  parsePlainTextTranscriptToIr,
} from '../../../services/listening-v2/import/listeningV2TranscriptPlainText';

export type TranscriptScope = 'single' | 'all';
export type TranscriptInputMode = 'json' | 'plain';

export type TranscriptImportPlan =
  | { readonly kind: 'empty' }
  | { readonly kind: 'error'; readonly messages: readonly string[]; readonly switchTo?: TranscriptScope }
  | { readonly kind: 'ready'; readonly entries: readonly ListeningV2MultiPartTranscriptPartEntry[] };

export function resolveTranscriptImportPlan(
  source: string,
  mode: TranscriptInputMode,
  scope: TranscriptScope,
  canImportAll: boolean,
  partNumber: ListeningV2PartNumber,
): TranscriptImportPlan {
  if (!source.trim()) return { kind: 'empty' };
  if (mode === 'plain') {
    if (scope === 'single' && hasMultiplePlainTextTranscriptParts(source)) {
      return {
        kind: 'error',
        messages: [canImportAll
          ? 'This script has headers for multiple Parts. Select All 4 Parts or paste dialogue for just this Part.'
          : 'This script has headers for multiple Parts. Paste dialogue for just this Part.'],
        switchTo: canImportAll ? 'all' : undefined,
      };
    }
    const converted = scope === 'all' ? parsePlainTextMultiPartTranscriptToIr(source) : parsePlainTextTranscriptToIr(source);
    if (!converted.ok) return { kind: 'error', messages: [converted.error] };
    return {
      kind: 'ready',
      entries: converted.data.schema === LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA
        ? converted.data.parts : [{ partNumber, segments: converted.data.segments }],
    };
  }

  const parsed = parseListeningV2TranscriptImportPayload(source);
  if (!parsed.ok) {
    return { kind: 'error', messages: parsed.errors.slice(0, 6).map(({ path, message }) => `${path}: ${message}`) };
  }
  if (parsed.data.schema === LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA) {
    if (scope === 'all') return { kind: 'ready', entries: [...parsed.data.parts].sort((a, b) => a.partNumber - b.partNumber) };
    return {
      kind: 'error',
      messages: [canImportAll
        ? `This JSON uses the all-Parts format. Switch to All 4 Parts or paste ${LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA} JSON.`
        : `Standalone Part drafts require ${LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA} JSON.`],
      switchTo: canImportAll ? 'all' : undefined,
    };
  }
  if (scope === 'all') {
    return {
      kind: 'error',
      messages: [`This JSON targets one Part. Switch to Part ${partNumber} only or paste ${LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA} JSON.`],
      switchTo: 'single',
    };
  }
  return { kind: 'ready', entries: [{ partNumber, segments: parsed.data.segments }] };
}

export function inspectTranscriptImportTargets(
  doc: ListeningV2Document,
  entries: readonly ListeningV2MultiPartTranscriptPartEntry[],
  scope: TranscriptScope,
  mode: TranscriptInputMode,
  source: string,
) {
  const targets: ListeningV2Part[] = [];
  for (const { partNumber } of entries) {
    const part = doc.parts.find((candidate) => candidate.partNumber === partNumber);
    if (!part) return null;
    targets.push(part);
  }

  const conflicts = targets.flatMap((part) => part.transcript?.length
    ? [{ partNumber: part.partNumber, count: part.transcript.length }]
    : []);
  // Include the full source and transcript contents so equal lengths cannot reuse consent.
  const signature = JSON.stringify([doc.documentId, scope, mode, source, targets.map((part) => [
    part.partId,
    part.partNumber,
    (part.transcript ?? []).map(({ segmentId, startSeconds, endSeconds, speaker, text }) =>
      [segmentId, startSeconds, endSeconds, speaker, text]),
  ])]);
  return { conflicts, signature };
}
