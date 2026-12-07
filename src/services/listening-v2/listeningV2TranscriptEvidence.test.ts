import { describe, expect, it } from 'vitest';
import type { ListeningV2TranscriptSegment } from '../../types/listeningV2.types';
import {
  findTranscriptEvidence,
  findTranscriptEvidenceForAnswers,
  formatTranscriptTimestamp,
} from './listeningV2TranscriptEvidence';

const SEGMENTS: readonly ListeningV2TranscriptSegment[] = [
  {
    segmentId: 'seg-1',
    startSeconds: 0,
    speaker: 'Receptionist',
    text: 'Good morning, Oakwood Sports Centre. How can I help?',
  },
  {
    segmentId: 'seg-2',
    startSeconds: 24,
    speaker: 'Caller',
    text: 'Hi, my surname is Harrison — H-A-R-R-I-S-O-N.',
  },
  {
    segmentId: 'seg-3',
    startSeconds: 75,
    speaker: 'Receptionist',
    text: 'Please bring a photo ID card and a reusable water bottle.',
  },
  {
    segmentId: 'seg-4',
    startSeconds: 132,
    speaker: 'Lecturer',
    text: 'The researchers built a shared digital database for coastal samples.',
  },
];

describe('listeningV2TranscriptEvidence', () => {
  it('formats mm:ss timestamps safely', () => {
    expect(formatTranscriptTimestamp(0)).toBe('00:00');
    expect(formatTranscriptTimestamp(75)).toBe('01:15');
    expect(formatTranscriptTimestamp(-5)).toBe('00:00');
    expect(formatTranscriptTimestamp(Number.NaN)).toBe('00:00');
  });

  it('finds exact case-insensitive normalized matches labelled Possible match', () => {
    const hits = findTranscriptEvidence(SEGMENTS, 'harrison');
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      segmentId: 'seg-2',
      startSeconds: 24,
      timestamp: '00:24',
      label: 'Possible match',
      matchKind: 'exact',
      score: 100,
    });
  });

  it('falls back to token overlap when exact phrase is split by modifiers', () => {
    const hits = findTranscriptEvidence(SEGMENTS, 'shared database');
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      segmentId: 'seg-4',
      startSeconds: 132,
      timestamp: '02:12',
      label: 'Possible match',
      matchKind: 'token-overlap',
    });
    expect(hits[0]?.matchedTokens).toEqual(['shared', 'database']);
  });

  it('ranks exact matches above partial token overlaps and supports optional parens', () => {
    const hits = findTranscriptEvidence(SEGMENTS, '(a) photo ID');
    expect(hits[0]).toMatchObject({
      segmentId: 'seg-3',
      timestamp: '01:15',
      label: 'Possible match',
      matchKind: 'exact',
    });
  });

  it('merges evidence across multiple accepted answer variants keeping best score per segment', () => {
    const hits = findTranscriptEvidenceForAnswers(SEGMENTS, ['passport', 'photo ID', 'water bottle']);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.segmentId).toBe('seg-3');
    expect(hits[0]?.score).toBe(100);
  });

  it('returns empty array for blank query or empty transcript', () => {
    expect(findTranscriptEvidence(SEGMENTS, '   ')).toEqual([]);
    expect(findTranscriptEvidence([], 'Harrison')).toEqual([]);
  });
});
