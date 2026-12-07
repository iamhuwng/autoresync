import { describe, expect, it } from 'vitest';
import type {
  ListeningV2FormCompletionGroup,
  ListeningV2SentenceCompletionGroup,
} from '../../../../types/listeningV2.types';
import {
  createBlankListeningV2Document,
  createTaskGroupInDocument,
} from '../listeningV2StudioFactories';
import {
  parseTemplateToSegments,
  reconcileTemplateEdit,
  sanitizeTemplatePlainText,
  serializeTemplateDoc,
} from './reconcileTemplateEdit';

describe('reconcileTemplateEdit & template segment helpers', () => {
  it('parses known tokens into blank segments and keeps malformed/unknown tokens as literal text', () => {
    const known = new Set(['i1', 'i2']);
    const segments = parseTemplateToSegments(
      'Arrive at {{i1}} before {{unknown}} or {{bad id}} and {{i2}}.',
      known,
    );

    expect(segments).toEqual([
      { type: 'text', text: 'Arrive at ' },
      { type: 'blank', interactionId: 'i1' },
      { type: 'text', text: ' before {{unknown}} or {{bad id}} and ' },
      { type: 'blank', interactionId: 'i2' },
      { type: 'text', text: '.' },
    ]);
  });

  it('serializes segments cleanly and neutralizes literal {{ }} in plain text', () => {
    expect(sanitizeTemplatePlainText('literal {{i1}} and {{{i2}}}')).toBe(
      'literal {i1} and {i2}',
    );

    const serialized = serializeTemplateDoc([
      { type: 'text', text: 'Meet at ' },
      { type: 'blank', interactionId: 'i1' },
      { type: 'text', text: ' not {{i1}} or {{i2}}' },
      { type: 'blank', interactionId: 'i1' }, // duplicate blank ignored
    ]);

    expect(serialized).toBe('Meet at {{i1}} not {i1} or {i2}');
  });

  it('prunes orphaned interactions and returns pre-edit removedQuestionNumbers without mutating input doc', () => {
    const base = createBlankListeningV2Document('Test');
    const created = createTaskGroupInDocument(base, 1, 'form-completion');
    const groupId = created.taskGroupId;
    const origGroup = created.doc.taskGroups[groupId] as ListeningV2FormCompletionGroup;
    const i1 = origGroup.interactionIds[0]!;
    const i2 = 'int_second';
    const i3 = 'int_third';

    const docWithThree = {
      ...created.doc,
      taskGroups: {
        ...created.doc.taskGroups,
        [groupId]: {
          ...origGroup,
          rows: [
            { rowId: 'r1', label: 'First', template: `Name: {{${i1}}} and {{${i2}}}` },
            { rowId: 'r2', label: 'Second', template: `City: {{${i3}}}` },
          ],
          interactionIds: [i1, i2, i3],
        },
      },
      interactions: {
        ...created.doc.interactions,
        [i2]: {
          interactionId: i2,
          taskGroupId: groupId,
          partId: origGroup.partId,
          scoringRule: { acceptedAnswers: ['London'] },
        },
        [i3]: {
          interactionId: i3,
          taskGroupId: groupId,
          partId: origGroup.partId,
          scoringRule: { acceptedAnswers: ['York'] },
        },
      },
    };

    const snapshotBefore = JSON.stringify(docWithThree);

    // Delete {{i2}} from row 1 while keeping {{i1}} and {{i3}}
    const result = reconcileTemplateEdit(docWithThree, {
      taskGroupId: groupId,
      fieldKind: 'form.row.r1',
      nextTemplate: `Name: {{${i1}}}`,
      applyTemplate: (group, nextTemplate) => {
        const formGroup = group as ListeningV2FormCompletionGroup;
        return {
          ...formGroup,
          rows: formGroup.rows.map((r) => (r.rowId === 'r1' ? { ...r, template: nextTemplate } : r)),
        };
      },
    });

    // Input doc is untouched
    expect(JSON.stringify(docWithThree)).toBe(snapshotBefore);

    expect(result.removedInteractionIds).toEqual([i2]);
    expect(result.removedQuestionNumbers).toEqual([2]);
    expect(result.doc.interactions[i2]).toBeUndefined();
    expect(result.doc.taskGroups[groupId]!.interactionIds).toEqual([i1, i3]);
  });

  it('orders newly inserted interaction IDs in visual template reading order and creates interactions', () => {
    const base = createBlankListeningV2Document('Test');
    const created = createTaskGroupInDocument(base, 1, 'form-completion');
    const groupId = created.taskGroupId;
    const origGroup = created.doc.taskGroups[groupId] as ListeningV2FormCompletionGroup;
    const i1 = origGroup.interactionIds[0]!;
    const newId = 'int_before_i1';

    const result = reconcileTemplateEdit(created.doc, {
      taskGroupId: groupId,
      fieldKind: 'form.row.0',
      nextTemplate: `Code {{${newId}}} then {{${i1}}}`,
      applyTemplate: (group, nextTemplate) => {
        const formGroup = group as ListeningV2FormCompletionGroup;
        return {
          ...formGroup,
          rows: formGroup.rows.map((r, idx) => (idx === 0 ? { ...r, template: nextTemplate } : r)),
        };
      },
      createInteraction: (interactionId, group) => ({
        interactionId,
        taskGroupId: group.taskGroupId,
        partId: group.partId,
        scoringRule: { acceptedAnswers: ['AB12'], caseSensitive: true },
      }),
    });

    expect(result.addedInteractionIds).toEqual([newId]);
    expect(result.removedInteractionIds).toEqual([]);
    expect(result.doc.taskGroups[groupId]!.interactionIds).toEqual([newId, i1]);
    expect(result.doc.interactions[newId]?.scoringRule.acceptedAnswers).toEqual(['AB12']);
    expect(result.doc.interactions[newId]?.scoringRule.caseSensitive).toBe(true);
  });

  it('respects pruneOrphans: false when callers want to retain unreferenced interactions temporarily', () => {
    const base = createBlankListeningV2Document('Test');
    const created = createTaskGroupInDocument(base, 1, 'form-completion');
    const groupId = created.taskGroupId;
    const origGroup = created.doc.taskGroups[groupId] as ListeningV2FormCompletionGroup;
    const i1 = origGroup.interactionIds[0]!;

    const result = reconcileTemplateEdit(created.doc, {
      taskGroupId: groupId,
      fieldKind: 'form.row.0',
      nextTemplate: 'No blanks here',
      pruneOrphans: false,
      applyTemplate: (group, nextTemplate) => {
        const formGroup = group as ListeningV2FormCompletionGroup;
        return {
          ...formGroup,
          rows: formGroup.rows.map((r, idx) => (idx === 0 ? { ...r, template: nextTemplate } : r)),
        };
      },
    });

    expect(result.removedInteractionIds).toEqual([]);
    expect(result.removedQuestionNumbers).toEqual([]);
    expect(result.doc.interactions[i1]).toBeDefined();
    expect(result.doc.taskGroups[groupId]!.interactionIds).toEqual([i1]);
  });

  it('preserves Q1 when typing { before a pill, deduplicates across paragraphs, and syncs sentence-completion item IDs', () => {
    const base = createBlankListeningV2Document('Test');
    const g1 = createTaskGroupInDocument(base, 1, 'form-completion');
    const g2 = createTaskGroupInDocument(g1.doc, 1, 'form-completion');
    const g1Group = g2.doc.taskGroups[g1.taskGroupId] as ListeningV2FormCompletionGroup;
    const g2Group = g2.doc.taskGroups[g2.taskGroupId] as ListeningV2FormCompletionGroup;
    const i1 = g1Group.interactionIds[0]!;
    const foreignId = g2Group.interactionIds[0]!;

    // Typing '{' immediately before {{i1}} keeps i1 intact (round-trip with extractTemplateInteractionIds)
    expect(parseTemplateToSegments(`Value: {{{${i1}}}}`)).toEqual([
      { type: 'text', text: 'Value: {' },
      { type: 'blank', interactionId: i1 },
      { type: 'text', text: '}' },
    ]);

    // Cross-paragraph uniqueness in serializeTemplateDoc
    expect(
      serializeTemplateDoc([
        [{ type: 'blank', interactionId: i1 }],
        [{ type: 'text', text: 'Repeat ' }, { type: 'blank', interactionId: i1 }],
      ]),
    ).toBe(`{{${i1}}}\nRepeat `);

    const result = reconcileTemplateEdit(g2.doc, {
      taskGroupId: g1.taskGroupId,
      fieldKind: 'form.row.0',
      nextTemplate: `Keep {{{${i1}}}, dup {{${i1}}}, nested {{{${foreignId}}}}, deep {{{{${foreignId}}}}}`,
      applyTemplate: (group, nextTemplate) => {
        const formGroup = group as ListeningV2FormCompletionGroup;
        return {
          ...formGroup,
          rows: formGroup.rows.map((r, idx) => (idx === 0 ? { ...r, template: nextTemplate } : r)),
        };
      },
    });

    const updatedG1 = result.doc.taskGroups[g1.taskGroupId] as ListeningV2FormCompletionGroup;
    expect(updatedG1.interactionIds).toEqual([i1]);
    expect(updatedG1.rows[0]!.template).toBe(
      `Keep {{{${i1}}}, dup ${i1}, nested {${foreignId}}, deep ${foreignId}`,
    );
    expect(updatedG1.rows[0]!.template).not.toContain(`{{${foreignId}}}`);
    expect(result.doc.interactions[foreignId]?.taskGroupId).toBe(g2.taskGroupId);

    // Sentence-completion: replacing {{s1}} with {{s2}} updates items[0].interactionId atomically
    const sentCreated = createTaskGroupInDocument(base, 1, 'sentence-completion');
    const sentGroup = sentCreated.doc.taskGroups[
      sentCreated.taskGroupId
    ] as ListeningV2SentenceCompletionGroup;
    const s1 = sentGroup.interactionIds[0]!;
    const s2 = 'int_sentence_replacement';

    const sentResult = reconcileTemplateEdit(sentCreated.doc, {
      taskGroupId: sentCreated.taskGroupId,
      fieldKind: 'sentence.0',
      nextTemplate: `The centre uses {{${s2}}} power.`,
      applyTemplate: (group, nextTemplate) => {
        const sg = group as ListeningV2SentenceCompletionGroup;
        return {
          ...sg,
          items: sg.items.map((item, idx) =>
            idx === 0 ? { ...item, template: nextTemplate } : item,
          ),
        };
      },
    });

    const updatedSent = sentResult.doc.taskGroups[
      sentCreated.taskGroupId
    ] as ListeningV2SentenceCompletionGroup;
    expect(updatedSent.items[0]!.interactionId).toBe(s2);
    expect(updatedSent.interactionIds).toEqual([s2]);
    expect(sentResult.doc.interactions[s1]).toBeUndefined();
    expect(sentResult.doc.interactions[s2]).toBeDefined();
    expect(sentResult.removedQuestionNumbers).toEqual([1]);
  });

  it('enforces single-blank invariant on sentence-completion (strips 2nd pill, prunes item when sole pill deleted)', () => {
    const base = createBlankListeningV2Document('Sentence Invariants');
    const sentCreated = createTaskGroupInDocument(base, 1, 'sentence-completion');
    const sentGroup = sentCreated.doc.taskGroups[
      sentCreated.taskGroupId
    ] as ListeningV2SentenceCompletionGroup;
    const s1 = sentGroup.interactionIds[0]!;
    const sExtra = 'int_extra_blank';

    // Adding a 2nd pill into a sentence item strips the extra pill cleanly
    const multiResult = reconcileTemplateEdit(sentCreated.doc, {
      taskGroupId: sentCreated.taskGroupId,
      fieldKind: 'sentence.0',
      nextTemplate: `<p data-align="right"><strong>Start</strong> {{${s1}}} and <u>{{${sExtra}}}</u> end.</p>`,
      applyTemplate: (group, nextTemplate) => {
        const sg = group as ListeningV2SentenceCompletionGroup;
        return {
          ...sg,
          items: sg.items.map((item, idx) =>
            idx === 0 ? { ...item, template: nextTemplate } : item,
          ),
        };
      },
    });
    const multiGroup = multiResult.doc.taskGroups[
      sentCreated.taskGroupId
    ] as ListeningV2SentenceCompletionGroup;
    expect(multiGroup.items).toHaveLength(1);
    expect(multiGroup.items[0]!.interactionId).toBe(s1);
    expect(multiGroup.items[0]!.template).toBe(`<p data-align="right"><strong>Start</strong> {{${s1}}} and  end.</p>`);
    expect(multiGroup.interactionIds).toEqual([s1]);
    expect(multiResult.doc.interactions[sExtra]).toBeUndefined();

    // Deleting the sole pill prunes the item and its interaction atomically
    const deleteResult = reconcileTemplateEdit(sentCreated.doc, {
      taskGroupId: sentCreated.taskGroupId,
      fieldKind: 'sentence.0',
      nextTemplate: 'Plain text without any blank.',
      applyTemplate: (group, nextTemplate) => {
        const sg = group as ListeningV2SentenceCompletionGroup;
        return {
          ...sg,
          items: sg.items.map((item, idx) =>
            idx === 0 ? { ...item, template: nextTemplate } : item,
          ),
        };
      },
    });
    const deletedGroup = deleteResult.doc.taskGroups[
      sentCreated.taskGroupId
    ] as ListeningV2SentenceCompletionGroup;
    expect(deletedGroup.items).toHaveLength(0);
    expect(deletedGroup.interactionIds).toEqual([]);
    expect(deleteResult.doc.interactions[s1]).toBeUndefined();
    expect(deleteResult.removedInteractionIds).toEqual([s1]);
    expect(deleteResult.removedQuestionNumbers).toEqual([1]);
  });

  it('preserves an untouched malformed sibling sentence and its registered answer key when editing another sentence', () => {
    const base = createBlankListeningV2Document('Sibling Sentence');
    const created = createTaskGroupInDocument(base, 1, 'sentence-completion');
    const groupId = created.taskGroupId;
    const sg = created.doc.taskGroups[groupId] as ListeningV2SentenceCompletionGroup;
    const s1 = sg.interactionIds[0]!;
    const s2 = 'int_sentence_two';

    const docWithMalformedSibling = {
      ...created.doc,
      taskGroups: {
        ...created.doc.taskGroups,
        [groupId]: {
          ...sg,
          items: [
            { interactionId: s1, template: `First {{${s1}}}.` },
            { interactionId: s2, template: 'Broken {{unregistered_tok}}.' },
          ],
          interactionIds: [s1, s2],
        },
      },
      interactions: {
        ...created.doc.interactions,
        [s2]: {
          interactionId: s2,
          taskGroupId: groupId,
          partId: sg.partId,
          scoringRule: { acceptedAnswers: ['preserved-answer'] },
        },
      },
    };

    const result = reconcileTemplateEdit(docWithMalformedSibling, {
      taskGroupId: groupId,
      fieldKind: `sentence:${s1}`,
      nextTemplate: `Edited first {{${s1}}}.`,
      applyTemplate: (group, nextTemplate) => {
        const currentGroup = group as ListeningV2SentenceCompletionGroup;
        return {
          ...currentGroup,
          items: currentGroup.items.map((item) =>
            item.interactionId === s1 ? { ...item, template: nextTemplate } : item,
          ),
        };
      },
    });

    const nextGroup = result.doc.taskGroups[groupId] as ListeningV2SentenceCompletionGroup;
    expect(nextGroup.items).toHaveLength(2);
    expect(nextGroup.items[1]!.interactionId).toBe(s2);
    expect(nextGroup.interactionIds).toEqual([s1, s2]);
    expect(result.doc.interactions[s2]?.scoringRule.acceptedAnswers).toEqual(['preserved-answer']);
    expect(result.removedInteractionIds).toEqual([]);
  });

  it('scans form-completion row.label before row.template in visual reading order and numbers new label blanks accordingly', () => {
    const base = createBlankListeningV2Document('Form Label Blanks');
    const created = createTaskGroupInDocument(base, 1, 'form-completion');
    const groupId = created.taskGroupId;
    const origGroup = created.doc.taskGroups[groupId] as ListeningV2FormCompletionGroup;
    const i1 = origGroup.interactionIds[0]!;
    const labelBlankId = 'int_label_blank';

    // Editing row 0's label to add a blank must order it BEFORE the existing template blank (i1)
    const result = reconcileTemplateEdit(created.doc, {
      taskGroupId: groupId,
      fieldKind: 'form.row.0.label',
      nextTemplate: `Applicant {{${labelBlankId}}}`,
      applyTemplate: (group, nextTemplate) => {
        const formGroup = group as ListeningV2FormCompletionGroup;
        return {
          ...formGroup,
          rows: formGroup.rows.map((r, idx) => (idx === 0 ? { ...r, label: nextTemplate } : r)),
        };
      },
    });

    expect(result.addedInteractionIds).toEqual([labelBlankId]);
    expect(result.doc.taskGroups[groupId]!.interactionIds).toEqual([labelBlankId, i1]);

    // A duplicate token shared between label and template (label scanned first) keeps the
    // label's occurrence and strips the later duplicate out of the template.
    const dupResult = reconcileTemplateEdit(result.doc, {
      taskGroupId: groupId,
      fieldKind: 'form.row.0.template',
      nextTemplate: `Mr {{${labelBlankId}}}`,
      applyTemplate: (group, nextTemplate) => {
        const formGroup = group as ListeningV2FormCompletionGroup;
        return {
          ...formGroup,
          rows: formGroup.rows.map((r, idx) => (idx === 0 ? { ...r, template: nextTemplate } : r)),
        };
      },
    });
    const dupRow = dupResult.doc.taskGroups[groupId]!;
    if (dupRow.taskType !== 'form-completion') throw new Error('Expected form-completion');
    expect(dupRow.rows[0]!.label).toBe(`Applicant {{${labelBlankId}}}`);
    expect(dupRow.rows[0]!.template).not.toContain(`{{${labelBlankId}}}`);
    expect(dupRow.interactionIds).toEqual([labelBlankId]);
  });
});
