import { describe, expect, it } from 'vitest';
import { readingV2Ids, type ReadingV2SectionId } from '../../types/readingV2.types';
import { createReadingV2CanonicalFixture } from './fixtures/readingV2CanonicalFixtures';
import {
  convertReadingV2PassageBlock,
  createBlankReadingV2Document,
  createDefaultReadingV2StudioMetadata,
  createManualReadingV2TaskGroup,
  createQuestionForTaskGroup,
  createReadingV2ManualPassage,
  duplicateTaskGroup,
  ensurePassageDocument,
  getFirstPassageStimulusId,
  getFirstTaskGroupId,
  getPassageText,
  getReadingV2StudioModeLabel,
  getSectionIdForStimulus,
  hasTeacherAnswerKey,
  normalizeStructuredDocumentThroughEditorBlocks,
  removeInteraction,
  removeReadingV2ManualPassage,
  removeTaskGroup,
  reorderReadingV2LinkedStimuli,
  reorderReadingV2TopLevelTaskGroups,
  summarizeStructuredTaskState,
  updateInteractionWithAnswerKeyCleanup,
  updateOptionSet,
  updateReadingV2PassageText,
  updateReadingV2PassageTitle,
} from './readingV2StudioMutations';

describe('readingV2StudioMutations & factories', () => {
  it('creates a blank canonical document and default studio metadata cleanly', () => {
    const doc = createBlankReadingV2Document();
    const metadata = createDefaultReadingV2StudioMetadata({ title: 'Mock Test 1', visibility: 'public' });

    expect(doc.sectionIds).toHaveLength(1);
    expect(getFirstTaskGroupId(doc)).toBeNull();
    expect(getFirstPassageStimulusId(doc)).toBe(doc.sections[doc.sectionIds[0]!]?.stimulusIds[0]);
    expect(getSectionIdForStimulus(doc, getFirstPassageStimulusId(doc))).toBe(doc.sectionIds[0]);
    expect(metadata.title).toBe('Mock Test 1');
    expect(metadata.visibility).toBe('public');
    expect(getReadingV2StudioModeLabel('revise-published')).toBe('Edit published test');
  });

  it('creates, titles, edits, and removes passages while guarding linked anchors and last passage', () => {
    let doc = createBlankReadingV2Document();
    expect(removeReadingV2ManualPassage(doc, 1)).toMatchObject({ removed: false, reason: 'at-least-one-passage-required' });

    doc = createReadingV2ManualPassage(doc, 2);
    expect(doc.sectionIds).toHaveLength(2);

    doc = updateReadingV2PassageTitle(doc, 2, 'The History of Glass');
    const secondSectionId = doc.sectionIds[1]!;
    const secondStimulusId = doc.sections[secondSectionId]!.stimulusIds[0]!;
    expect(doc.stimuli[secondStimulusId]?.title).toBe('The History of Glass');

    const updated = updateReadingV2PassageText(doc, 2, [
      { anchorId: readingV2Ids.anchorId('p2-a1'), label: 'A', text: 'First paragraph.' },
      { anchorId: readingV2Ids.anchorId('p2-a2'), label: 'B', text: 'Second paragraph.' },
    ]);
    expect(updated).not.toBeNull();
    expect(getPassageText(updated!.stimuli[secondStimulusId])).toBe('First paragraph.\n\nSecond paragraph.');

    const withGroup = createManualReadingV2TaskGroup(updated!, 'sentence-completion', secondSectionId);
    expect(removeReadingV2ManualPassage(withGroup, 2)).toMatchObject({ removed: false, reason: 'passage-has-question-groups' });

    const removed = removeReadingV2ManualPassage(updated!, 2);
    expect(removed.removed).toBe(true);
    expect(removed.document.sectionIds).toHaveLength(1);
  });

  it('creates, reorders, duplicates, and deletes task groups across choice and structured types', () => {
    let doc = createBlankReadingV2Document();
    const sectionId = doc.sectionIds[0] as ReadingV2SectionId;

    doc = createManualReadingV2TaskGroup(doc, 'multiple-choice', sectionId);
    doc = createManualReadingV2TaskGroup(doc, 'table-completion', sectionId);
    doc = createManualReadingV2TaskGroup(doc, 'flowchart-completion', sectionId);
    doc = createManualReadingV2TaskGroup(doc, 'diagram-labeling', sectionId);

    const summary = summarizeStructuredTaskState(doc);
    expect(summary.tableGroupCount).toBe(1);
    expect(summary.flowchartGroupCount).toBe(1);
    expect(summary.diagramGroupCount).toBe(1);
    expect(summary.tableBlankCount).toBe(2);
    expect(summary.flowchartStepCount).toBe(3);
    expect(summary.diagramHotspotCount).toBe(2);

    const originalOrder = [...doc.sections[sectionId]!.taskGroupIds];
    doc = reorderReadingV2TopLevelTaskGroups(doc, sectionId, 0, 1);
    expect(doc.sections[sectionId]!.taskGroupIds[0]).toBe(originalOrder[1]);
    expect(doc.sections[sectionId]!.taskGroupIds[1]).toBe(originalOrder[0]);

    const tableGroup = doc.taskGroups[originalOrder[1]!]!;
    const duplicated = duplicateTaskGroup(doc, tableGroup, 'Table Completion');
    expect(duplicated.taskGroupId).not.toBe(tableGroup.taskGroupId);
    expect(duplicated.document.taskGroups[duplicated.taskGroupId]?.groupTitle).toContain('Copy');
    expect(summarizeStructuredTaskState(duplicated.document).tableGroupCount).toBe(2);

    const afterDelete = removeTaskGroup(duplicated.document, duplicated.document.taskGroups[duplicated.taskGroupId]!);
    expect(afterDelete.taskGroups[duplicated.taskGroupId]).toBeUndefined();
    expect(summarizeStructuredTaskState(afterDelete).tableGroupCount).toBe(1);
  });

  it('adds and removes questions, cleans up structured anchors, and clears placeholder on answer key edit', () => {
    let doc = createBlankReadingV2Document();
    const sectionId = doc.sectionIds[0] as ReadingV2SectionId;
    doc = createManualReadingV2TaskGroup(doc, 'flowchart-completion', sectionId);
    const groupId = doc.sections[sectionId]!.taskGroupIds[0]!;
    const group = doc.taskGroups[groupId]!;

    const added = createQuestionForTaskGroup(doc, group);
    expect(added.document.taskGroups[groupId]!.interactionIds).toHaveLength(3);
    const createdInteraction = added.document.interactions[added.interactionId]!;
    expect(createdInteraction.primaryAnchorId).toBeTruthy();
    expect(hasTeacherAnswerKey(createdInteraction)).toBe(false);

    const answered = updateInteractionWithAnswerKeyCleanup(added.document, {
      ...createdInteraction,
      scoringRule: { ...createdInteraction.scoringRule, acceptableAnswers: ['evaporation'] },
    });
    expect(answered.interactions[added.interactionId]!.placeholder).toBe(false);
    expect(hasTeacherAnswerKey(answered.interactions[added.interactionId]!)).toBe(true);

    const afterRemove = removeInteraction(answered, added.interactionId, answered.taskGroups[groupId]!);
    expect(afterRemove.interactions[added.interactionId]).toBeUndefined();
    expect(afterRemove.anchors[createdInteraction.primaryAnchorId!]).toBeUndefined();
  });

  it('reorders stimuli, converts passage blocks, updates option sets, and normalizes via editor blocks', () => {
    const ensured = ensurePassageDocument(createReadingV2CanonicalFixture('multiple-choice'), 1);
    const sectionId = ensured.sectionId!;
    const stimulusId = ensured.stimulusId!;
    const converted = convertReadingV2PassageBlock(ensured.document, stimulusId, 'table');
    expect(converted.stimuli[stimulusId]?.kind).toBe('table-shell');

    const withTwoStimuli = createManualReadingV2TaskGroup(ensured.document, 'diagram-labeling', sectionId);
    const beforeStimuli = [...withTwoStimuli.sections[sectionId]!.stimulusIds];
    const reordered = reorderReadingV2LinkedStimuli(withTwoStimuli, sectionId, 0, 1);
    expect(reordered.sections[sectionId]!.stimulusIds[0]).toBe(beforeStimuli[1]);

    const optionSet = Object.values(ensured.document.optionSets)[0]!;
    const updatedOptions = updateOptionSet(ensured.document, {
      ...optionSet,
      options: optionSet.options.map((opt) => ({ ...opt, text: `${opt.label} updated` })),
    });
    expect(updatedOptions.optionSets[optionSet.optionSetId]?.options[0]?.text).toContain('updated');

    const normalized = normalizeStructuredDocumentThroughEditorBlocks(ensured.document);
    expect(normalized.document.documentId).toBe(ensured.document.documentId);
  });
});
