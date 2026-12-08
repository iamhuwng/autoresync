import { describe, expect, it } from 'vitest';
import type { ReadingV2Document } from '../../types/readingV2.types';
import { createReadingV2CanonicalFixture } from './fixtures/readingV2CanonicalFixtures';
import {
  applyRaiseReadingGroupWordLimitRepair,
  applyTrimReadingWordLimitRepair,
  previewRaiseReadingGroupWordLimitRepair,
  previewTrimReadingWordLimitRepair,
} from './readingV2WordLimitRepair';

function buildFixtureWithAnswers(
  wordLimit: number,
  instructionText: string,
  firstAnswers: readonly string[],
): { doc: ReadingV2Document; taskGroupId: string; interactionId: string } {
  const doc = structuredClone(createReadingV2CanonicalFixture('sentence-completion')) as ReadingV2Document;
  const taskGroup = Object.values(doc.taskGroups)[0]!;
  const interactionId = taskGroup.interactionIds[0]!;
  const updatedDoc: ReadingV2Document = {
    ...doc,
    taskGroups: {
      ...doc.taskGroups,
      [taskGroup.taskGroupId]: {
        ...taskGroup,
        instructionBlocks: [{ id: taskGroup.instructionBlocks[0]!.id, text: instructionText }],
        answerRule: {
          ...taskGroup.answerRule,
          wordLimit,
          responseShape: { kind: 'free-text', wordLimit },
        },
      },
    },
    interactions: {
      ...doc.interactions,
      [interactionId]: {
        ...doc.interactions[interactionId]!,
        responseShape: { kind: 'free-text', wordLimit },
        scoringRule: {
          ...doc.interactions[interactionId]!.scoringRule,
          acceptableAnswers: firstAnswers,
        },
      },
    },
  };
  return { doc: updatedDoc, taskGroupId: taskGroup.taskGroupId, interactionId };
}

describe('readingV2WordLimitRepair', () => {
  it('trims optional parentheticals first when they push an answer over the word limit', () => {
    const { doc, taskGroupId, interactionId } = buildFixtureWithAnswers(
      1,
      'Choose ONE WORD ONLY from the passage for each answer.',
      ['(the) library'],
    );
    const preview = previewTrimReadingWordLimitRepair(doc, taskGroupId, interactionId);
    expect(preview?.canApply).toBe(true);
    expect(preview?.changes).toEqual([{ before: '(the) library', after: 'library' }]);

    const repaired = applyTrimReadingWordLimitRepair(doc, taskGroupId, interactionId);
    expect(repaired.interactions[interactionId]!.scoringRule.acceptableAnswers).toEqual(['library']);
  });

  it('drops leading articles and excess tokens cleanly when trimming', () => {
    const { doc, taskGroupId, interactionId } = buildFixtureWithAnswers(
      1,
      'Choose ONE WORD ONLY from the passage for each answer.',
      ['the coastal timber'],
    );
    const preview = previewTrimReadingWordLimitRepair(doc, taskGroupId, interactionId);
    expect(preview?.canApply).toBe(true);
    expect(preview?.changes).toEqual([{ before: 'the coastal timber', after: 'coastal' }]);

    const repaired = applyTrimReadingWordLimitRepair(doc, taskGroupId, interactionId);
    expect(repaired.interactions[interactionId]!.scoringRule.acceptableAnswers).toEqual(['coastal']);
  });

  it('raises the group word limit, every free-text interaction shape, and the instruction phrase', () => {
    const { doc, taskGroupId } = buildFixtureWithAnswers(
      1,
      'Choose ONE WORD ONLY from the passage for each answer.',
      ['coastal timber beam'],
    );
    const preview = previewRaiseReadingGroupWordLimitRepair(doc, taskGroupId);
    expect(preview).not.toBeNull();
    expect(preview?.nextWordLimit).toBe(3);
    expect(preview?.nextInstructionText).toBe('NO MORE THAN THREE WORDS');
    expect(preview?.updatesInstructions).toBe(true);

    const repaired = applyRaiseReadingGroupWordLimitRepair(doc, taskGroupId);
    const group = repaired.taskGroups[taskGroupId]!;
    expect(group.answerRule.wordLimit).toBe(3);
    expect(group.instructionBlocks[0]!.text).toContain('NO MORE THAN THREE WORDS');
    for (const id of group.interactionIds) {
      const shape = repaired.interactions[id]!.responseShape;
      if (shape.kind === 'free-text') {
        expect(shape.wordLimit).toBe(3);
      }
    }
  });

  it('upgrades ONE WORD ONLY to ONE WORD AND/OR A NUMBER when a single word + number is present', () => {
    const { doc, taskGroupId } = buildFixtureWithAnswers(
      1,
      'Choose ONE WORD ONLY from the passage for each answer.',
      ['15 years'],
    );
    // Second interaction in fixture has 2 words ("answer two"), so set it to 1 word first
    const secondId = doc.taskGroups[taskGroupId]!.interactionIds[1]!;
    const singleSecondDoc: ReadingV2Document = {
      ...doc,
      interactions: {
        ...doc.interactions,
        [secondId]: {
          ...doc.interactions[secondId]!,
          scoringRule: { ...doc.interactions[secondId]!.scoringRule, acceptableAnswers: ['harbour'] },
        },
      },
    };
    const preview = previewRaiseReadingGroupWordLimitRepair(singleSecondDoc, taskGroupId);
    expect(preview?.nextWordLimit).toBe(1);
    expect(preview?.nextNumberAllowance).toBe('optional');
    expect(preview?.nextInstructionText).toBe('ONE WORD AND/OR A NUMBER');
  });

  it('replaces Markdown-formatted word limit phrases in instructions when raising limit', () => {
    const { doc, taskGroupId } = buildFixtureWithAnswers(
      1,
      'Choose **ONE WORD** ONLY from the passage for each answer.',
      ['15 metres'],
    );
    const secondId = doc.taskGroups[taskGroupId]!.interactionIds[1]!;
    const singleSecondDoc: ReadingV2Document = {
      ...doc,
      interactions: {
        ...doc.interactions,
        [secondId]: {
          ...doc.interactions[secondId]!,
          scoringRule: { ...doc.interactions[secondId]!.scoringRule, acceptableAnswers: ['harbour'] },
        },
      },
    };
    const preview = previewRaiseReadingGroupWordLimitRepair(singleSecondDoc, taskGroupId);
    expect(preview?.updatesInstructions).toBe(true);
    expect(preview?.nextInstructionBlocks[0]!.text).toBe(
      'Choose ONE WORD AND/OR A NUMBER from the passage for each answer.',
    );
  });

  it('replaces underscore-formatted Markdown phrases (__ONE WORD ONLY__) cleanly', () => {
    const { doc, taskGroupId } = buildFixtureWithAnswers(
      1,
      'Choose __ONE WORD ONLY__ from the passage for each answer.',
      ['green tea'],
    );
    const preview = previewRaiseReadingGroupWordLimitRepair(doc, taskGroupId);
    expect(preview?.nextWordLimit).toBe(2);
    expect(preview?.updatesInstructions).toBe(true);
    expect(preview?.nextInstructionBlocks[0]!.text).toBe(
      'Choose NO MORE THAN TWO WORDS from the passage for each answer.',
    );
  });
});
