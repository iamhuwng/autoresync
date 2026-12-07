import { describe, expect, it } from 'vitest';
import type { ListeningV2Document, ListeningV2FormCompletionGroup } from '../../types/listeningV2.types';
import { createCanonical40QuestionListeningV2Document } from './fixtures/listeningV2CanonicalFixtures';
import { gradeListeningV2Submission } from './listeningV2Grading.service';
import { deriveListeningV2Numbers } from './listeningV2Numbering.service';
import { remapListeningV2TaskGroup } from './listeningV2PartPackages.service';
import { buildListeningV2StudentProjection } from './listeningV2Projection.service';
import { buildListeningV2ReviewPayload } from './listeningV2ReviewPayload.service';

/**
 * Canonical 40Q fixture with the Part 1 form rewritten so Column 1 (`label`) carries blanks:
 * - r1: Q1 lives only in the label.
 * - r2: the label holds Q2 and the value column holds a new Q3 (`i2b`) in the same row.
 */
function buildLabelBlankFixture(): { doc: ListeningV2Document; form: ListeningV2FormCompletionGroup } {
  const base = createCanonical40QuestionListeningV2Document();
  const form = base.taskGroups['g1-form']!;
  if (form.taskType !== 'form-completion') throw new Error('Expected form-completion');
  const nextForm: ListeningV2FormCompletionGroup = {
    ...form,
    rows: form.rows.map((row) => {
      if (row.rowId === 'r1') return { ...row, label: 'Surname {{i1}} (applicant)', template: 'as shown on passport' };
      if (row.rowId === 'r2') return { ...row, label: 'House number {{i2}}', template: '{{i2b}} Road' };
      return row;
    }),
    interactionIds: ['i1', 'i2', 'i2b', 'i3', 'i4'],
  };
  const doc: ListeningV2Document = {
    ...base,
    taskGroups: { ...base.taskGroups, 'g1-form': nextForm },
    interactions: {
      ...base.interactions,
      i2b: { interactionId: 'i2b', taskGroupId: 'g1-form', partId: form.partId, scoringRule: { acceptedAnswers: ['Elm'] } },
    },
  };
  return { doc, form: nextForm };
}

describe('Listening V2 form-completion blanks in row.label (downstream parity)', () => {
  it('numbers, projects, and grades a label blank exactly like a template blank', () => {
    const { doc } = buildLabelBlankFixture();

    const numbers = deriveListeningV2Numbers(doc).byInteractionId;
    expect(numbers.i1!.displayRange).toBe('1');
    expect(numbers.i2!.displayRange).toBe('2');
    expect(numbers.i2b!.displayRange).toBe('3');

    const projection = buildListeningV2StudentProjection(doc);
    const projectedForm = projection.taskGroups['g1-form']!;
    if (projectedForm.taskType !== 'form-completion') throw new Error('Expected form-completion');
    expect(projectedForm.rows[0]).toMatchObject({ label: 'Surname {{i1}} (applicant)', template: 'as shown on passport' });
    expect(projection.numbering.byInteractionId.i1!.displayRange).toBe('1');
    // The student-safe projection never carries the answer key for the label blank
    expect(JSON.stringify(projection)).not.toContain('Harrison');

    const graded = gradeListeningV2Submission(doc, { i1: 'harrison', i2: '48', i2b: 'Oak' });
    const byId = Object.fromEntries(graded.items.map((item) => [item.interactionId, item]));
    expect(byId.i1!.isCorrect).toBe(true);
    expect(byId.i2!.isCorrect).toBe(true);
    expect(byId.i2b!.isCorrect).toBe(false);
  });

  it('formats review prompts without raw tokens whichever column holds the blank', () => {
    const { doc } = buildLabelBlankFixture();
    const graded = gradeListeningV2Submission(doc, { i1: 'Harrison', i2: '48', i2b: 'Elm', i3: 'October' });
    const payload = buildListeningV2ReviewPayload(doc, graded);
    const rows = payload.parts.flatMap((part) => part.groups.flatMap((group) => group.rows));
    const promptById = Object.fromEntries(rows.map((row) => [row.interactionId, row.promptLabel]));

    expect(promptById.i1).toBe('Surname ___ (applicant)');
    // Both blanks of row r2 resolve to that row's readable label
    expect(promptById.i2).toBe('House number ___');
    expect(promptById.i2b).toBe('House number ___');
    // Untouched plain-label rows are unchanged
    expect(promptById.i3).toBe('Preferred start month');
    expect(JSON.stringify(payload)).not.toMatch(/\{\{[^}]+\}\}/);

    // When Column 1 contains ONLY a blank (`{{i1}}`) with no readable text, fall back to value-column context
    const baseForm = doc.taskGroups['g1-form']!;
    if (baseForm.taskType !== 'form-completion') throw new Error('Expected form-completion');
    const blankOnlyLabelDoc: ListeningV2Document = {
      ...doc,
      taskGroups: {
        ...doc.taskGroups,
        'g1-form': {
          ...baseForm,
          rows: baseForm.rows.map((r) =>
            r.rowId === 'r1' ? { ...r, label: '{{i1}}', template: 'Surname as shown on passport' } : r,
          ),
        },
      },
    };
    const blankOnlyPayload = buildListeningV2ReviewPayload(blankOnlyLabelDoc, graded);
    const blankOnlyRows = blankOnlyPayload.parts.flatMap((part) => part.groups.flatMap((group) => group.rows));
    const blankOnlyPromptById = Object.fromEntries(blankOnlyRows.map((row) => [row.interactionId, row.promptLabel]));
    expect(blankOnlyPromptById.i1).toBe('Surname as shown on passport');

    // When both columns are blank-only AND formTitle is empty, fall back to "Question N" (never bare "___")
    const bothBlankNoTitleDoc: ListeningV2Document = {
      ...doc,
      taskGroups: {
        ...doc.taskGroups,
        'g1-form': {
          ...baseForm,
          formTitle: '',
          rows: baseForm.rows.map((r) => (r.rowId === 'r1' ? { ...r, label: '{{i1}}', template: '' } : r)),
        },
      },
    };
    const noTitlePayload = buildListeningV2ReviewPayload(bothBlankNoTitleDoc, graded);
    const noTitleRows = noTitlePayload.parts.flatMap((part) => part.groups.flatMap((group) => group.rows));
    const noTitlePromptById = Object.fromEntries(noTitleRows.map((row) => [row.interactionId, row.promptLabel]));
    expect(noTitlePromptById.i1).toBe('Question 1');
  });

  it('remaps interaction ids inside row.label when a part is copied or packaged', () => {
    const { form } = buildLabelBlankFixture();
    const intMap = new Map(form.interactionIds.map((id) => [id, `copy_${id}`]));
    const remapped = remapListeningV2TaskGroup(form, 'part-9', new Map([['g1-form', 'copy_g1']]), intMap, new Map());
    if (remapped.taskType !== 'form-completion') throw new Error('Expected form-completion');

    expect(remapped.taskGroupId).toBe('copy_g1');
    expect(remapped.interactionIds).toEqual(['copy_i1', 'copy_i2', 'copy_i2b', 'copy_i3', 'copy_i4']);
    expect(remapped.rows[0]).toMatchObject({ label: 'Surname {{copy_i1}} (applicant)', template: 'as shown on passport' });
    expect(remapped.rows[1]).toMatchObject({ label: 'House number {{copy_i2}}', template: '{{copy_i2b}} Road' });
    // No stale source id survives in any field of the copy
    expect(JSON.stringify(remapped)).not.toMatch(/\{\{i\d/);
  });

  it('decodes rich form prompts and accepts whitespace around a blank ID in review', () => {
    const { doc, form } = buildLabelBlankFixture();
    const richDoc: ListeningV2Document = {
      ...doc,
      taskGroups: {
        ...doc.taskGroups,
        'g1-form': {
          ...form,
          formTitle: '<strong>Contact &amp; location</strong>',
          rows: form.rows.map((row) => {
            if (row.rowId === 'r1') return { ...row, label: '<p data-align="right"><em>Surname &amp; initials:</em> {{ i1 }}</p>' };
            if (row.rowId === 'r2') return { ...row, label: '<strong>{{i2}}</strong>', template: '{{i2b}}' };
            return row;
          }),
        },
      },
    };
    const payload = buildListeningV2ReviewPayload(richDoc, gradeListeningV2Submission(richDoc, {}));
    const rows = payload.parts.flatMap((part) => part.groups.flatMap((group) => group.rows));

    expect(rows.find((row) => row.interactionId === 'i1')?.promptLabel).toBe('Surname & initials: ___');
    expect(rows.find((row) => row.interactionId === 'i2')?.promptLabel).toBe('Contact & location');
  });
});
