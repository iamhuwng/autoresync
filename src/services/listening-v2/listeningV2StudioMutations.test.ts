import { describe, expect, it } from 'vitest';
import {
  createBlankListeningV2Document,
  createTaskGroupInDocument,
  updateOptionSetWithAnswerRemap,
} from '../../components/listening-v2/studio/listeningV2StudioFactories';
import {
  setMultipleSelectLimit,
  setShortAnswerSlotCount,
  switchVisualLabellingPresentation,
} from './listeningV2StudioMutations';

describe('listeningV2StudioMutations', () => {
  describe('switchVisualLabellingPresentation', () => {
    it('switches hotspot-drag -> text-entry: keeps hotspot dormant, strips optionSetId, prunes unused optionSet, clears single-letter keys, updates default instructions', () => {
      const blank = createBlankListeningV2Document('VL Test');
      const { doc, taskGroupId } = createTaskGroupInDocument(blank, 1, 'visual-labelling');
      const origGroup = doc.taskGroups[taskGroupId];
      if (origGroup.taskType !== 'visual-labelling') throw new Error('expected visual-labelling');
      const origOptId = origGroup.optionSetId!;
      const intId = origGroup.interactionIds[0]!;

      const next = switchVisualLabellingPresentation(doc, taskGroupId, 'text-entry');
      const nextGroup = next.taskGroups[taskGroupId];
      expect(nextGroup.taskType).toBe('visual-labelling');
      if (nextGroup.taskType !== 'visual-labelling') return;

      expect(nextGroup.presentation).toBe('text-entry');
      expect(nextGroup.optionSetId).toBeUndefined();
      expect(next.optionSets[origOptId]).toBeUndefined();
      expect(nextGroup.items[0]?.hotspot).toEqual({ x: 50, y: 50 });
      expect(next.interactions[intId]?.optionSetId).toBeUndefined();
      expect(next.interactions[intId]?.scoringRule.acceptedAnswers).toEqual(['']);
      expect(nextGroup.instructions).toBe('Label the map below.');
    });

    it('preserves custom teacher instructions and multi-character text answers when switching to text-entry', () => {
      const blank = createBlankListeningV2Document('VL Custom');
      const { doc, taskGroupId } = createTaskGroupInDocument(blank, 1, 'visual-labelling');
      const origGroup = doc.taskGroups[taskGroupId];
      if (origGroup.taskType !== 'visual-labelling') throw new Error('expected visual-labelling');
      const intId = origGroup.interactionIds[0]!;

      const customized = {
        ...doc,
        taskGroups: {
          ...doc.taskGroups,
          [taskGroupId]: { ...origGroup, instructions: 'My custom teacher map instructions.' },
        },
        interactions: {
          ...doc.interactions,
          [intId]: {
            ...doc.interactions[intId]!,
            scoringRule: { acceptedAnswers: ['Main Hall', 'A'] },
          },
        },
      };

      const next = switchVisualLabellingPresentation(customized, taskGroupId, 'text-entry');
      expect(next.taskGroups[taskGroupId]?.instructions).toBe('My custom teacher map instructions.');
      expect(next.interactions[intId]?.scoringRule.acceptedAnswers).toEqual(['Main Hall']);
    });

    it('switches text-entry -> split-matrix: creates default A-D option set and clears non-matching keys to [] (never silently defaulting to A)', () => {
      const blank = createBlankListeningV2Document('VL Matrix');
      const { doc, taskGroupId } = createTaskGroupInDocument(blank, 1, 'visual-labelling');
      const textDoc = switchVisualLabellingPresentation(doc, taskGroupId, 'text-entry');
      const intId = textDoc.taskGroups[taskGroupId]!.interactionIds[0]!;
      const withTextKey = {
        ...textDoc,
        interactions: {
          ...textDoc.interactions,
          [intId]: {
            ...textDoc.interactions[intId]!,
            scoringRule: { acceptedAnswers: ['reception'] },
          },
        },
      };

      const matrixDoc = switchVisualLabellingPresentation(withTextKey, taskGroupId, 'split-matrix', {
        createOptionSetId: () => 'opt_fixed_1',
      });
      const matrixGroup = matrixDoc.taskGroups[taskGroupId];
      if (!matrixGroup || matrixGroup.taskType !== 'visual-labelling') throw new Error('expected vl');

      expect(matrixGroup.presentation).toBe('split-matrix');
      expect(matrixGroup.optionSetId).toBe('opt_fixed_1');
      expect(matrixDoc.optionSets['opt_fixed_1']?.items.map((i) => i.label)).toEqual(['A', 'B', 'C', 'D']);
      expect(matrixDoc.interactions[intId]?.optionSetId).toBe('opt_fixed_1');
      expect(matrixDoc.interactions[intId]?.scoringRule.acceptedAnswers).toEqual([]);
      expect(matrixGroup.instructions).toBe('Label the map below. Write the correct letter, A–D.');
    });
  });

  describe('setShortAnswerSlotCount', () => {
    it('transitions 1 -> 2 -> 3 -> 2 -> 1 preserving pools, flags, mode, and reporting removedQuestionNumbers', () => {
      const blank = createBlankListeningV2Document('SA Test');
      const { doc, taskGroupId } = createTaskGroupInDocument(blank, 1, 'short-answer');
      const intId = doc.taskGroups[taskGroupId]!.interactionIds[0]!;
      const seeded = {
        ...doc,
        interactions: {
          ...doc.interactions,
          [intId]: {
            ...doc.interactions[intId]!,
            scoringRule: {
              acceptedAnswers: ['passport', 'photo ID'],
              caseSensitive: true,
              allowThousandsNormalization: false,
            },
          },
        },
      };

      // 1 -> 2: moves acceptedAnswers into pool 0, pool 1 is empty [], clears acceptedAnswers
      const to2 = setShortAnswerSlotCount(seeded, taskGroupId, intId, 2);
      expect(to2.removedQuestionNumbers).toEqual([]);
      expect(to2.doc.taskGroups[taskGroupId]?.taskType === 'short-answer' && to2.doc.taskGroups[taskGroupId].mode).toBe('multi-slot');
      expect(to2.doc.interactions[intId]?.scoringRule).toEqual({
        acceptedAnswers: [],
        acceptedAnswerGroups: [['passport', 'photo ID'], []],
        caseSensitive: true,
        allowThousandsNormalization: false,
      });

      // 2 -> 3: appends empty 3rd pool
      const to3 = setShortAnswerSlotCount(to2.doc, taskGroupId, intId, 3);
      expect(to3.removedQuestionNumbers).toEqual([]);
      expect(to3.doc.interactions[intId]?.scoringRule.acceptedAnswerGroups).toEqual([
        ['passport', 'photo ID'],
        [],
        [],
      ]);

      // 3 -> 2: drops 3rd pool and reports Q3 removed
      const backTo2 = setShortAnswerSlotCount(to3.doc, taskGroupId, intId, 2);
      expect(backTo2.removedQuestionNumbers).toEqual([3]);
      expect(backTo2.doc.interactions[intId]?.scoringRule.acceptedAnswerGroups).toEqual([
        ['passport', 'photo ID'],
        [],
      ]);

      // 2 -> 1: moves pool 0 to acceptedAnswers, omits acceptedAnswerGroups, reports Q2 removed, syncs mode to 'single'
      const backTo1 = setShortAnswerSlotCount(backTo2.doc, taskGroupId, intId, 1);
      expect(backTo1.removedQuestionNumbers).toEqual([2]);
      expect(backTo1.doc.taskGroups[taskGroupId]?.taskType === 'short-answer' && backTo1.doc.taskGroups[taskGroupId].mode).toBe('single');
      expect(backTo1.doc.interactions[intId]?.scoringRule).toEqual({
        acceptedAnswers: ['passport', 'photo ID'],
        caseSensitive: true,
        allowThousandsNormalization: false,
      });
      expect('acceptedAnswerGroups' in backTo1.doc.interactions[intId]!.scoringRule).toBe(false);
    });
  });

  describe('setMultipleSelectLimit', () => {
    it('switches 3 -> 2 keeping excess checked keys visible and updating default instructions only', () => {
      const blank = createBlankListeningV2Document('MS Test');
      const { doc, taskGroupId } = createTaskGroupInDocument(blank, 1, 'multiple-select');
      const g = doc.taskGroups[taskGroupId];
      if (g.taskType !== 'multiple-select') throw new Error('expected ms');
      const intId = g.interactionIds[0]!;

      const with3 = {
        ...setMultipleSelectLimit(doc, taskGroupId, 3),
        interactions: {
          ...doc.interactions,
          [intId]: {
            ...doc.interactions[intId]!,
            scoringRule: { acceptedAnswers: ['A', 'B', 'C'] },
          },
        },
      };
      expect(with3.taskGroups[taskGroupId]?.instructions).toBe('Choose THREE letters, A–E.');

      const backTo2 = setMultipleSelectLimit(with3, taskGroupId, 2);
      expect(backTo2.taskGroups[taskGroupId]?.instructions).toBe('Choose TWO letters, A–E.');
      // Excess keys kept intact!
      expect(backTo2.interactions[intId]?.scoringRule.acceptedAnswers).toEqual(['A', 'B', 'C']);

      // Custom instructions preserved
      const customDoc = {
        ...with3,
        taskGroups: {
          ...with3.taskGroups,
          [taskGroupId]: { ...with3.taskGroups[taskGroupId]!, instructions: 'Pick the correct options.' },
        },
      };
      const customBackTo2 = setMultipleSelectLimit(customDoc, taskGroupId, 2);
      expect(customBackTo2.taskGroups[taskGroupId]?.instructions).toBe('Pick the correct options.');
    });
  });

  describe('updateOptionSetWithAnswerRemap for matching and visual-labelling', () => {
    it('preserves empty [] keys when the last accepted option is removed', () => {
      const blank = createBlankListeningV2Document('Remap Test');
      const { doc, taskGroupId } = createTaskGroupInDocument(blank, 1, 'matching');
      const g = doc.taskGroups[taskGroupId];
      if (g.taskType !== 'matching') throw new Error('expected matching');
      const intId = g.interactionIds[0]!;
      const optSet = doc.optionSets[g.optionSetId]!;

      const remapped = updateOptionSetWithAnswerRemap(
        doc,
        optSet.optionSetId,
        {
          ...optSet,
          items: [
            { label: 'A', text: 'Option B' },
            { label: 'B', text: 'Option C' },
          ],
        },
        { A: null, B: 'A', C: 'B', D: null },
      );

      expect(remapped.interactions[intId]?.scoringRule.acceptedAnswers).toEqual([]);
    });
  });
});
