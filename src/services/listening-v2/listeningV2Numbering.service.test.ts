import { describe, expect, it } from 'vitest';
import { createEmptyListeningV2Document } from '../../types/listeningV2.types';
import { LISTENING_V2_CANONICAL_TASK_TYPES } from '../../types/listeningV2Taxonomy';
import { createCanonical40QuestionListeningV2Document } from './fixtures/listeningV2CanonicalFixtures';
import { deriveListeningV2Numbers } from './listeningV2Numbering.service';

describe('listeningV2Numbering.service', () => {
  it('derives globally continuous 1..40 numbers across Parts 1-4 and covers all 13 task types', () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const numbering = deriveListeningV2Numbers(doc);

    expect(numbering.totalQuestions).toBe(40);
    expect(numbering.byPartId['part-1']).toMatchObject({ start: 1, end: 10, count: 10 });
    expect(numbering.byPartId['part-2']).toMatchObject({ start: 11, end: 20, count: 10 });
    expect(numbering.byPartId['part-3']).toMatchObject({ start: 21, end: 30, count: 10 });
    expect(numbering.byPartId['part-4']).toMatchObject({ start: 31, end: 40, count: 10 });

    const representedTypes = new Set(Object.values(doc.taskGroups).map((g) => g.taskType));
    expect(representedTypes.size).toBe(13);
    for (const slug of LISTENING_V2_CANONICAL_TASK_TYPES) {
      expect(representedTypes.has(slug)).toBe(true);
    }
  });

  it('allocates consecutive ranges for multi-slot short-answer and multiple-select interactions', () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const numbering = deriveListeningV2Numbers(doc);

    expect(numbering.byInteractionId['i9-10']).toMatchObject({
      numbers: [9, 10],
      start: 9,
      end: 10,
      displayRange: '9–10',
    });
    expect(numbering.byInteractionId['i13-14']).toMatchObject({
      numbers: [13, 14],
      start: 13,
      end: 14,
      displayRange: '13–14',
    });
    expect(numbering.byTaskGroupId['g1-table']).toMatchObject({
      start: 5,
      end: 7,
      count: 3,
      displayRange: '5–7',
    });
  });

  it('returns zero questions and null ranges for an empty document', () => {
    const empty = createEmptyListeningV2Document({ title: 'Empty' });
    const numbering = deriveListeningV2Numbers(empty);

    expect(numbering.totalQuestions).toBe(0);
    expect(numbering.orderedInteractions).toEqual([]);
    for (const part of empty.parts) {
      expect(numbering.byPartId[part.partId]).toMatchObject({
        start: null,
        end: null,
        count: 0,
        questionNumbers: [],
      });
    }
  });
});
