import { describe, expect, it } from 'vitest';
import type { ListeningV2Document } from '../../types/listeningV2.types';
import { createCanonical40QuestionListeningV2Document } from './fixtures/listeningV2CanonicalFixtures';
import { validateListeningV2Document } from './listeningV2Validation.service';
import {
  applyRaiseGroupWordLimitRepair,
  applyTrimWordLimitRepair,
  previewRaiseGroupWordLimitRepair,
  previewTrimWordLimitRepair,
} from './listeningV2WordLimitRepair';

describe('listeningV2WordLimitRepair', () => {
  it('previews and applies Trim repair across optional parentheticals and multi-word answers', () => {
    const base = createCanonical40QuestionListeningV2Document();
    // g4-note has wordLimitRule: 'one-word-only'
    const doc: ListeningV2Document = {
      ...base,
      interactions: {
        ...base.interactions,
        i31: {
          ...base.interactions.i31!,
          scoringRule: { acceptedAnswers: ['(the) library', 'dark asphalt road'] },
        },
      },
    };

    const preview = previewTrimWordLimitRepair(doc, 'g4-note', 'i31');
    expect(preview).not.toBeNull();
    expect(preview?.canApply).toBe(true);
    expect(preview?.changes).toEqual([
      { before: '(the) library', after: 'library' },
      { before: 'dark asphalt road', after: 'dark' },
    ]);

    const repaired = applyTrimWordLimitRepair(doc, 'g4-note', 'i31');
    expect(repaired.interactions.i31!.scoringRule.acceptedAnswers).toEqual(['library', 'dark']);
    expect(validateListeningV2Document(repaired).blockers.filter((b) => b.interactionId === 'i31')).toEqual([]);
  });

  it('handles Short Answer multi-slot acceptedAnswerGroups pools in Trim and Raise repairs', () => {
    const base = createCanonical40QuestionListeningV2Document();
    // g1-short has wordLimitRule: 'two-words-only', i9-10 is 2-slot short-answer
    const doc: ListeningV2Document = {
      ...base,
      interactions: {
        ...base.interactions,
        'i9-10': {
          ...base.interactions['i9-10']!,
          scoringRule: {
            acceptedAnswers: [],
            acceptedAnswerGroups: [
              ['(a) valid photo ID', 'passport'],
              ['large metal water bottle'],
            ],
          },
        },
      },
    };

    // Trim preview & apply
    const trimPreview = previewTrimWordLimitRepair(doc, 'g1-short', 'i9-10');
    expect(trimPreview?.canApply).toBe(true);
    expect(trimPreview?.changes).toEqual([
      { poolIndex: 0, before: '(a) valid photo ID', after: 'valid photo' },
      { poolIndex: 1, before: 'large metal water bottle', after: 'large metal' },
    ]);
    const trimmed = applyTrimWordLimitRepair(doc, 'g1-short', 'i9-10');
    expect(validateListeningV2Document(trimmed).blockers.filter((b) => b.interactionId === 'i9-10')).toEqual([]);

    // Raise group limit: 4-word answer 'large metal water bottle' exceeds even three-words-and-or-number -> null
    expect(previewRaiseGroupWordLimitRepair(doc, 'g1-short')).toBeNull();

    // With 3-word max across pools, Raise picks 'three-words-only' (tightest looser rule)
    const threeWordDoc: ListeningV2Document = {
      ...base,
      interactions: {
        ...base.interactions,
        'i9-10': {
          ...base.interactions['i9-10']!,
          scoringRule: {
            acceptedAnswers: [],
            acceptedAnswerGroups: [
              ['(valid) photo ID'],
              ['metal water bottle'],
            ],
          },
        },
      },
    };
    const raisePreview = previewRaiseGroupWordLimitRepair(threeWordDoc, 'g1-short');
    expect(raisePreview?.nextRule).toBe('three-words-only');
    const raised = applyRaiseGroupWordLimitRepair(threeWordDoc, 'g1-short');
    expect(raised.taskGroups['g1-short']?.wordLimitRule).toBe('three-words-only');
    expect(validateListeningV2Document(raised).blockers.filter((b) => b.taskGroupId === 'g1-short')).toEqual([]);
  });

  it('refuses Trim when answer cannot satisfy rule (e.g. pure word under number-only) and raises number-only cleanly', () => {
    const base = createCanonical40QuestionListeningV2Document();
    const note = base.taskGroups['g4-note']!;
    if (note.taskType !== 'note-completion') throw new Error('Expected note-completion');

    const doc: ListeningV2Document = {
      ...base,
      taskGroups: {
        ...base.taskGroups,
        'g4-note': { ...note, wordLimitRule: 'number-only' },
      },
      interactions: {
        ...base.interactions,
        i31: { ...base.interactions.i31!, scoringRule: { acceptedAnswers: ['asphalt'] } },
      },
    };

    const trimPreview = previewTrimWordLimitRepair(doc, 'g4-note', 'i31');
    expect(trimPreview?.canApply).toBe(false);
    expect(applyTrimWordLimitRepair(doc, 'g4-note', 'i31')).toBe(doc);

    // Raise group limit from number-only when all answers are 1 word -> one-word-and-or-number
    const raisePreview = previewRaiseGroupWordLimitRepair(doc, 'g4-note');
    expect(raisePreview?.nextRule).toBe('one-word-and-or-number');
  });

  it('uses acceptedAnswers (not stale acceptedAnswerGroups) for single-slot Short Answer and preserves case-sensitive alternatives', () => {
    const base = createCanonical40QuestionListeningV2Document();
    // i8 is slotCount: 1 in g1-short (two-words-only); attach stale acceptedAnswerGroups
    const stalePoolDoc: ListeningV2Document = {
      ...base,
      interactions: {
        ...base.interactions,
        i8: {
          ...base.interactions.i8!,
          scoringRule: {
            acceptedAnswers: ['free visitor car park'],
            acceptedAnswerGroups: [['stale pool']],
          },
        },
      },
    };
    const trimSingle = previewTrimWordLimitRepair(stalePoolDoc, 'g1-short', 'i8');
    expect(trimSingle?.canApply).toBe(true);
    expect(trimSingle?.nextAcceptedAnswers).toEqual(['free visitor']);
    const trimmedSingle = applyTrimWordLimitRepair(stalePoolDoc, 'g1-short', 'i8');
    expect(validateListeningV2Document(trimmedSingle).blockers.filter((b) => b.interactionId === 'i8')).toEqual([]);

    // Case-sensitive Trim preserves both 'New' and 'new'
    const caseDoc: ListeningV2Document = {
      ...base,
      interactions: {
        ...base.interactions,
        i31: {
          ...base.interactions.i31!,
          scoringRule: {
            acceptedAnswers: ['New school', 'new'],
            caseSensitive: true,
          },
        },
      },
    };
    const caseRepaired = applyTrimWordLimitRepair(caseDoc, 'g4-note', 'i31');
    expect(caseRepaired.interactions.i31!.scoringRule.acceptedAnswers).toEqual(['New', 'new']);
  });

  it('keeps Trim contiguous (drops leading articles, never skips middle tokens) and updates matching instructions on Raise', () => {
    const base = createCanonical40QuestionListeningV2Document();
    const note = base.taskGroups['g4-note']!;
    if (note.taskType !== 'note-completion') throw new Error('Expected note-completion');

    // Dropping leading article: "the library" -> "library" (not "the");
    // "Room 12 13 B" under two-words-and-or-number -> contiguous "Room 12" (never "Room 12 B")
    const doc: ListeningV2Document = {
      ...base,
      taskGroups: {
        ...base.taskGroups,
        'g4-note': {
          ...note,
          wordLimitRule: 'one-word-only',
          instructions: 'Complete the notes. Write ONE WORD ONLY for each answer.',
        },
      },
      interactions: {
        ...base.interactions,
        i31: { ...base.interactions.i31!, scoringRule: { acceptedAnswers: ['the library'] } },
      },
    };
    const articleTrim = previewTrimWordLimitRepair(doc, 'g4-note', 'i31');
    expect(articleTrim?.canApply).toBe(true);
    expect(articleTrim?.nextAcceptedAnswers).toEqual(['library']);

    const roomDoc: ListeningV2Document = {
      ...base,
      taskGroups: {
        ...base.taskGroups,
        'g4-note': { ...note, wordLimitRule: 'two-words-and-or-number' },
      },
      interactions: {
        ...base.interactions,
        i31: { ...base.interactions.i31!, scoringRule: { acceptedAnswers: ['Room 12 13 B'] } },
      },
    };
    const roomTrim = previewTrimWordLimitRepair(roomDoc, 'g4-note', 'i31');
    expect(roomTrim?.canApply).toBe(true);
    expect(roomTrim?.nextAcceptedAnswers).toEqual(['Room 12']);

    // Raise group limit updates matching instruction text when present
    const raisePreview = previewRaiseGroupWordLimitRepair(doc, 'g4-note');
    expect(raisePreview?.nextRule).toBe('two-words-only');
    expect(raisePreview?.updatesInstructions).toBe(true);
    expect(raisePreview?.nextInstructions).toBe('Complete the notes. Write NO MORE THAN TWO WORDS for each answer.');
    const raised = applyRaiseGroupWordLimitRepair(doc, 'g4-note');
    expect(raised.taskGroups['g4-note']?.instructions).toBe(
      'Complete the notes. Write NO MORE THAN TWO WORDS for each answer.',
    );
  });

  it('preserves spaced IELTS phone/reference numbers intact during Trim for both one-word-and-or-number and number-only', () => {
    const base = createCanonical40QuestionListeningV2Document();
    const note = base.taskGroups['g4-note']!;

    const oneWordNumDoc: ListeningV2Document = {
      ...base,
      taskGroups: {
        ...base.taskGroups,
        'g4-note': { ...note, wordLimitRule: 'one-word-and-or-number' },
      },
      interactions: {
        ...base.interactions,
        i31: { ...base.interactions.i31!, scoringRule: { acceptedAnswers: ['Room 87954 82361 London'] } },
      },
    };
    const trimOneWordNum = previewTrimWordLimitRepair(oneWordNumDoc, 'g4-note', 'i31');
    expect(trimOneWordNum?.canApply).toBe(true);
    expect(trimOneWordNum?.nextAcceptedAnswers).toEqual(['Room 87954 82361']);

    const numOnlyDoc: ListeningV2Document = {
      ...base,
      taskGroups: {
        ...base.taskGroups,
        'g4-note': { ...note, wordLimitRule: 'number-only' },
      },
      interactions: {
        ...base.interactions,
        i31: { ...base.interactions.i31!, scoringRule: { acceptedAnswers: ['Room 87954 82361'] } },
      },
    };
    const trimNumOnly = previewTrimWordLimitRepair(numOnlyDoc, 'g4-note', 'i31');
    expect(trimNumOnly?.canApply).toBe(true);
    expect(trimNumOnly?.nextAcceptedAnswers).toEqual(['87954 82361']);
  });
});
