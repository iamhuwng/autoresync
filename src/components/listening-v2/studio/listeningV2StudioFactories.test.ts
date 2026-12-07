import { describe, expect, it } from 'vitest';
import { LISTENING_V2_CANONICAL_TASK_TYPES } from '../../../types/listeningV2Taxonomy';
import { deriveListeningV2Numbers } from '../../../services/listening-v2/listeningV2Numbering.service';
import { buildListeningV2StudentProjection } from '../../../services/listening-v2/listeningV2Projection.service';
import {
  LISTENING_V2_STUDIO_TASK_CATALOG,
  createBlankListeningV2Document,
  createTaskGroupInDocument,
  deleteTaskGroupFromDocument,
  duplicateTaskGroupInDocument,
  insertBlankIntoDocument,
  moveTaskGroupInPart,
  pruneOrphanedTemplateInteractions,
  removeTemplateBlankFromDocument,
  updateOptionSetWithAnswerRemap,
} from './listeningV2StudioFactories';
import { validateListeningV2Document } from '../../../services/listening-v2/listeningV2Validation.service';

describe('listeningV2StudioFactories', () => {
  it('creates a blank 4-part Listening V2 document', () => {
    const doc = createBlankListeningV2Document('Mock Practice Test');
    expect(doc.title).toBe('Mock Practice Test');
    expect(doc.parts).toHaveLength(4);
    expect(doc.parts.map((p) => p.partNumber)).toEqual([1, 2, 3, 4]);
    const numbering = deriveListeningV2Numbers(doc);
    expect(numbering.totalQuestions).toBe(0);
  });

  it('catalogs all 13 canonical task types with zero duplicates', () => {
    const catalogTypes = LISTENING_V2_STUDIO_TASK_CATALOG.map((item) => item.taskType);
    expect(new Set(catalogTypes).size).toBe(LISTENING_V2_CANONICAL_TASK_TYPES.length);
    for (const canonicalType of LISTENING_V2_CANONICAL_TASK_TYPES) {
      expect(catalogTypes).toContain(canonicalType);
    }
  });

  it.each(LISTENING_V2_CANONICAL_TASK_TYPES)(
    'creates a valid schema group for canonical task type "%s" that numbers and projects cleanly',
    (taskType) => {
      const blank = createBlankListeningV2Document();
      const { doc, taskGroupId } = createTaskGroupInDocument(blank, 1, taskType);

      expect(doc.parts[0].taskGroupIds).toContain(taskGroupId);
      expect(doc.taskGroups[taskGroupId].taskType).toBe(taskType);

      const numbering = deriveListeningV2Numbers(doc);
      expect(numbering.totalQuestions).toBeGreaterThan(0);

      const projection = buildListeningV2StudentProjection(doc, {
        testId: 'test-1',
        versionId: 'v1',
        includeTranscript: false,
      });
      expect(projection.totalQuestions).toBe(numbering.totalQuestions);
      expect(projection.parts[0].taskGroupIds).toHaveLength(1);
      expect(projection.taskGroups[taskGroupId].taskType).toBe(taskType);
    },
  );

  it('supports moving, duplicating, and deleting groups within a part', () => {
    const blank = createBlankListeningV2Document();
    const first = createTaskGroupInDocument(blank, 2, 'form-completion');
    const second = createTaskGroupInDocument(first.doc, 2, 'multiple-choice');

    expect(second.doc.parts[1].taskGroupIds).toEqual([first.taskGroupId, second.taskGroupId]);

    const moved = moveTaskGroupInPart(second.doc, 2, second.taskGroupId, 'up');
    expect(moved.parts[1].taskGroupIds).toEqual([second.taskGroupId, first.taskGroupId]);

    const duplicated = duplicateTaskGroupInDocument(moved, 2, second.taskGroupId);
    expect(duplicated.doc.parts[1].taskGroupIds).toHaveLength(3);
    expect(duplicated.taskGroupId).not.toBe(second.taskGroupId);

    const deleted = deleteTaskGroupFromDocument(duplicated.doc, 2, duplicated.taskGroupId);
    expect(deleted.parts[1].taskGroupIds).toEqual([second.taskGroupId, first.taskGroupId]);
    expect(deleted.taskGroups[duplicated.taskGroupId]).toBeUndefined();
  });

  it('inserts an inline blank and updates numbering sequentially', () => {
    const blank = createBlankListeningV2Document();
    const { doc, taskGroupId } = createTaskGroupInDocument(blank, 1, 'sentence-completion');
    const beforeCount = deriveListeningV2Numbers(doc).totalQuestions;

    const { doc: updatedDoc, interactionId } = insertBlankIntoDocument(doc, taskGroupId, 'part-1');
    expect(updatedDoc.interactions[interactionId]).toBeDefined();
    expect(deriveListeningV2Numbers(updatedDoc).totalQuestions).toBe(beforeCount + 1);
  });

  it('clones optionSets independently when duplicating a group and prunes unused optionSets on delete', () => {
    const blank = createBlankListeningV2Document();
    const created = createTaskGroupInDocument(blank, 1, 'matching');
    const origGroup = created.doc.taskGroups[created.taskGroupId];
    expect(origGroup.taskType).toBe('matching');
    if (origGroup.taskType !== 'matching') return;

    const duplicated = duplicateTaskGroupInDocument(created.doc, 1, created.taskGroupId);
    const copyGroup = duplicated.doc.taskGroups[duplicated.taskGroupId];
    expect(copyGroup.taskType).toBe('matching');
    if (copyGroup.taskType !== 'matching') return;

    // Cloned group and its interactions have fresh optionSetId
    expect(copyGroup.optionSetId).not.toBe(origGroup.optionSetId);
    const copyIntId = copyGroup.interactionIds[0]!;
    expect(duplicated.doc.interactions[copyIntId]?.optionSetId).toBe(copyGroup.optionSetId);

    // Mutating the copy's optionSet does NOT mutate the original
    const mutatedDoc = updateOptionSetWithAnswerRemap(duplicated.doc, copyGroup.optionSetId, {
      ...duplicated.doc.optionSets[copyGroup.optionSetId]!,
      items: duplicated.doc.optionSets[copyGroup.optionSetId]!.items.map((item, idx) =>
        idx === 0 ? { ...item, text: 'Mutated Copy Option' } : item,
      ),
    });
    expect(mutatedDoc.optionSets[copyGroup.optionSetId]?.items[0]?.text).toBe('Mutated Copy Option');
    expect(mutatedDoc.optionSets[origGroup.optionSetId]?.items[0]?.text).not.toBe('Mutated Copy Option');

    // Deleting the copy prunes its optionSet while keeping the original
    const afterDelete = deleteTaskGroupFromDocument(mutatedDoc, 1, duplicated.taskGroupId);
    expect(afterDelete.optionSets[copyGroup.optionSetId]).toBeUndefined();
    expect(afterDelete.optionSets[origGroup.optionSetId]).toBeDefined();
  });

  it('prunes orphaned template interactions cleanly on removeTemplateBlankFromDocument without publish blockers', () => {
    const blank = createBlankListeningV2Document();
    const withAudio = {
      ...blank,
      parts: blank.parts.map((p) =>
        p.partNumber === 1 ? { ...p, audio: { audioUrl: 'https://cdn.example.com/p1.mp3' } } : p,
      ),
    };
    const { doc, taskGroupId } = createTaskGroupInDocument(withAudio, 1, 'table-completion');
    const inserted = insertBlankIntoDocument(doc, taskGroupId, 'part-1');
    const g = inserted.doc.taskGroups[taskGroupId];
    if (g.taskType !== 'table-completion') return;

    // Put the new blank in a cell
    const withBlankInCell = {
      ...inserted.doc,
      taskGroups: {
        ...inserted.doc.taskGroups,
        [taskGroupId]: {
          ...g,
          rows: g.rows.map((r, rIdx) =>
            rIdx === 1
              ? r.map((c, cIdx) =>
                  cIdx === 0 ? { ...c, template: `Slot {{${inserted.interactionId}}}` } : c,
                )
              : r,
          ),
        },
      },
    };
    expect(deriveListeningV2Numbers(withBlankInCell).totalQuestions).toBe(2);

    // Remove the blank cleanly
    const afterRemove = removeTemplateBlankFromDocument(
      withBlankInCell,
      taskGroupId,
      inserted.interactionId,
    );
    expect(afterRemove.interactions[inserted.interactionId]).toBeUndefined();
    expect(afterRemove.taskGroups[taskGroupId].interactionIds).not.toContain(inserted.interactionId);
    expect(deriveListeningV2Numbers(afterRemove).totalQuestions).toBe(1);

    // Verify zero template/orphan blockers
    const report = validateListeningV2Document(afterRemove);
    expect(report.blockers).toEqual([]);

    // Also verify pruneOrphanedTemplateInteractions directly when a row is deleted
    const afterRowDrop = pruneOrphanedTemplateInteractions(
      {
        ...withBlankInCell,
        taskGroups: {
          ...withBlankInCell.taskGroups,
          [taskGroupId]: {
            ...(withBlankInCell.taskGroups[taskGroupId] as typeof g),
            rows: g.rows.slice(0, 1),
          },
        },
      },
      taskGroupId,
    );
    expect(afterRowDrop.taskGroups[taskGroupId].interactionIds).toHaveLength(0);
    expect(Object.keys(afterRowDrop.interactions)).toHaveLength(0);
  });

  it('prunes and strips a blank placed in form-completion row.label exactly like a row.template blank', () => {
    const blank = createBlankListeningV2Document();
    const { doc, taskGroupId } = createTaskGroupInDocument(blank, 1, 'form-completion');
    const inserted = insertBlankIntoDocument(doc, taskGroupId, 'part-1');
    const g = inserted.doc.taskGroups[taskGroupId];
    if (g.taskType !== 'form-completion') throw new Error('Expected form-completion');

    // Put the new blank in row 1's label instead of its template
    const withBlankInLabel = {
      ...inserted.doc,
      taskGroups: {
        ...inserted.doc.taskGroups,
        [taskGroupId]: {
          ...g,
          rows: g.rows.map((r, idx) =>
            idx === 0 ? { ...r, label: `Applicant {{${inserted.interactionId}}}` } : r,
          ),
        },
      },
    };
    expect(deriveListeningV2Numbers(withBlankInLabel).totalQuestions).toBe(2);
    // A label-only blank is a referenced, resolved, unique token (unrelated blockers such as
    // missing part audio are expected on a bare studio document)
    const templateIntegrityIssues = validateListeningV2Document(withBlankInLabel).issues.filter(
      (issue) =>
        issue.code === 'orphan-group-interaction' ||
        issue.code === 'unresolved-template-token' ||
        issue.code === 'duplicate-template-token',
    );
    expect(templateIntegrityIssues).toEqual([]);

    const afterRemove = removeTemplateBlankFromDocument(
      withBlankInLabel,
      taskGroupId,
      inserted.interactionId,
    );
    expect(afterRemove.interactions[inserted.interactionId]).toBeUndefined();
    expect(afterRemove.taskGroups[taskGroupId].interactionIds).not.toContain(inserted.interactionId);
    const removedRow = (afterRemove.taskGroups[taskGroupId] as typeof g).rows[0]!;
    expect(removedRow.label).toBe('Applicant');
    expect(deriveListeningV2Numbers(afterRemove).totalQuestions).toBe(1);

    // pruneOrphanedTemplateInteractions also drops a label-only blank when the row is removed
    const afterRowDrop = pruneOrphanedTemplateInteractions(
      {
        ...withBlankInLabel,
        taskGroups: {
          ...withBlankInLabel.taskGroups,
          [taskGroupId]: {
            ...(withBlankInLabel.taskGroups[taskGroupId] as typeof g),
            rows: g.rows.slice(1),
          },
        },
      },
      taskGroupId,
    );
    expect(afterRowDrop.taskGroups[taskGroupId].interactionIds).not.toContain(inserted.interactionId);
    expect(afterRowDrop.interactions[inserted.interactionId]).toBeUndefined();
  });
});
