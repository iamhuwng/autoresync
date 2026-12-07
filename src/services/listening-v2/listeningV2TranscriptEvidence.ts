import type { ListeningV2TranscriptSegment } from '../../types/listeningV2.types';

export interface ListeningV2TranscriptEvidenceHit {
  readonly segmentId: string;
  readonly startSeconds: number;
  readonly timestamp: string;
  readonly label: 'Possible match';
  readonly score: number;
  readonly matchKind: 'exact' | 'token-overlap';
  readonly matchedTokens: readonly string[];
  readonly excerpt: string;
}

export interface FindTranscriptEvidenceOptions {
  readonly maxResults?: number;
}

export function formatTranscriptTimestamp(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function normalizeTranscriptText(input: string): string {
  return input
    .toLowerCase()
    .replace(/[()]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(normalized: string): string[] {
  if (!normalized) return [];
  const raw = normalized.split(' ').filter(Boolean);
  const meaningful = raw.filter((token) => token.length >= 2);
  const chosen = meaningful.length > 0 ? meaningful : raw;
  return Array.from(new Set(chosen));
}

function hasWholePhrase(haystack: string, needle: string): boolean {
  return ` ${haystack} `.includes(` ${needle} `);
}

export function findTranscriptEvidence(
  segments: readonly ListeningV2TranscriptSegment[],
  query: string,
  options: FindTranscriptEvidenceOptions = {},
): readonly ListeningV2TranscriptEvidenceHit[] {
  const normalizedQuery = normalizeTranscriptText(query);
  if (!normalizedQuery || segments.length === 0) return [];

  const queryTokens = tokenize(normalizedQuery);
  const maxResults = options.maxResults ?? 8;
  const hits: ListeningV2TranscriptEvidenceHit[] = [];

  for (const seg of segments) {
    const combinedText = seg.speaker ? `${seg.speaker} ${seg.text}` : seg.text;
    const normalizedText = normalizeTranscriptText(seg.text);
    const normalizedCombined = normalizeTranscriptText(combinedText);
    if (!normalizedCombined) continue;

    if (hasWholePhrase(normalizedText, normalizedQuery)) {
      hits.push({
        segmentId: seg.segmentId,
        startSeconds: seg.startSeconds,
        timestamp: formatTranscriptTimestamp(seg.startSeconds),
        label: 'Possible match',
        score: 100,
        matchKind: 'exact',
        matchedTokens: queryTokens,
        excerpt: seg.text,
      });
      continue;
    }

    if (normalizedCombined.includes(normalizedQuery)) {
      hits.push({
        segmentId: seg.segmentId,
        startSeconds: seg.startSeconds,
        timestamp: formatTranscriptTimestamp(seg.startSeconds),
        label: 'Possible match',
        score: 85,
        matchKind: 'exact',
        matchedTokens: queryTokens,
        excerpt: seg.text,
      });
      continue;
    }

    if (queryTokens.length === 0) continue;
    const segmentTokens = tokenize(normalizedCombined);
    if (segmentTokens.length === 0) continue;

    const matchedTokens = queryTokens.filter((qt) =>
      segmentTokens.some((st) => st === qt || (qt.length >= 3 && st.startsWith(qt))),
    );
    if (matchedTokens.length === 0) continue;

    const overlapRatio = matchedTokens.length / queryTokens.length;
    const score = Math.round(overlapRatio * 70);
    if (score <= 0) continue;

    hits.push({
      segmentId: seg.segmentId,
      startSeconds: seg.startSeconds,
      timestamp: formatTranscriptTimestamp(seg.startSeconds),
      label: 'Possible match',
      score,
      matchKind: 'token-overlap',
      matchedTokens,
      excerpt: seg.text,
    });
  }

  hits.sort((a, b) => b.score - a.score || a.startSeconds - b.startSeconds);
  return hits.slice(0, maxResults);
}

export function findTranscriptEvidenceForAnswers(
  segments: readonly ListeningV2TranscriptSegment[],
  acceptedAnswers: readonly string[],
  options: FindTranscriptEvidenceOptions = {},
): readonly ListeningV2TranscriptEvidenceHit[] {
  const bestBySegment = new Map<string, ListeningV2TranscriptEvidenceHit>();
  for (const answer of acceptedAnswers) {
    for (const hit of findTranscriptEvidence(segments, answer, options)) {
      const existing = bestBySegment.get(hit.segmentId);
      if (!existing || hit.score > existing.score) {
        bestBySegment.set(hit.segmentId, hit);
      }
    }
  }
  const merged = Array.from(bestBySegment.values());
  merged.sort((a, b) => b.score - a.score || a.startSeconds - b.startSeconds);
  return merged.slice(0, options.maxResults ?? 8);
}
