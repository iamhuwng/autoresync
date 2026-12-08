import { describe, expect, it } from 'vitest';
import {
  buildReadingV2RuntimeDraftKey,
  isReadingV2RuntimeAnswerMap,
  isReadingV2RuntimeDraft,
  READING_V2_RUNTIME_DRAFT_SCHEMA_VERSION,
} from './readingV2RuntimeDraft.service';

describe('readingV2RuntimeDraft', () => {
  it('builds a projection-scoped local key', () => {
    expect(buildReadingV2RuntimeDraftKey({
      studentId: 'student-1',
      materialId: 'material-1',
      projectionId: 'projection-1',
    })).toBe('reading-v2:practice:student-1:material-1:projection-1');
  });

  it('accepts the versioned envelope and rejects the old answer-map shape', () => {
    const draft = {
      schemaVersion: READING_V2_RUNTIME_DRAFT_SCHEMA_VERSION,
      projectionId: 'projection-1',
      sourceSnapshotVersionId: 'snapshot-1',
      answers: { question: 'answer' },
      highlights: [],
      updatedAt: 123,
    };

    expect(isReadingV2RuntimeDraft(draft)).toBe(true);
    expect(isReadingV2RuntimeDraft({ question: 'answer' })).toBe(false);
    expect(isReadingV2RuntimeAnswerMap({ question: 'answer', choices: ['A', 'B'] })).toBe(true);
    expect(isReadingV2RuntimeAnswerMap({ updatedAt: 123 })).toBe(false);
    expect(isReadingV2RuntimeDraft({ ...draft, schemaVersion: 0 })).toBe(false);
  });

  it('hydrates legacy v1 drafts without optional fields and accepts v1 drafts with Slice A1 fields', () => {
    const legacyV1Draft = {
      schemaVersion: READING_V2_RUNTIME_DRAFT_SCHEMA_VERSION,
      projectionId: 'projection-legacy',
      sourceSnapshotVersionId: 'snapshot-legacy',
      answers: { 'q-1': 'TRUE' },
      highlights: [
        {
          id: 'hl-1',
          text: 'evidence',
          color: '#fff59d',
          stimulusId: 'stim-1',
          paragraphAnchorId: 'p-1',
          startOffset: 0,
          endOffset: 8,
        },
      ],
      updatedAt: 1000,
    };

    const enrichedV1Draft = {
      ...legacyV1Draft,
      highlights: [{ ...legacyV1Draft.highlights[0], nodeId: 'node-p-1' }],
      notes: [{ id: 'n-1', content: 'check para B', createdAt: 1001 }],
      flaggedIds: ['q-1'],
      contrastTheme: 'yellow-on-black' as const,
      textSize: 'xlarge' as const,
      lineSpacing: 'relaxed' as const,
      hideTimer: true,
    };

    expect(isReadingV2RuntimeDraft(legacyV1Draft)).toBe(true);
    expect(isReadingV2RuntimeDraft(enrichedV1Draft)).toBe(true);

    for (const key of ['notes', 'flaggedIds', 'contrastTheme', 'textSize', 'lineSpacing', 'hideTimer']) {
      expect(isReadingV2RuntimeAnswerMap({ [key]: 'value' })).toBe(false);
    }
  });
});
