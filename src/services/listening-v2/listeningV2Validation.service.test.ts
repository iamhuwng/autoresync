import { describe, expect, it } from 'vitest';
import { createEmptyListeningV2Document, type ListeningV2Document } from '../../types/listeningV2.types';
import { createCanonical40QuestionListeningV2Document } from './fixtures/listeningV2CanonicalFixtures';
import { validateListeningV2Document } from './listeningV2Validation.service';
import { updateOptionSetWithAnswerRemap } from '../../components/listening-v2/studio/listeningV2StudioFactories';

describe('listeningV2Validation.service', () => {
  it('validates the canonical 40-question 13-type document with zero blockers and zero suggestions', () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const report = validateListeningV2Document(doc);

    expect(report.canPublish).toBe(true);
    expect(report.blockers).toEqual([]);
    expect(report.suggestions).toEqual([]);
  });

  it('validates a form-completion blank placed in row.label exactly like one in row.template', () => {
    const full = createCanonical40QuestionListeningV2Document();
    const form = full.taskGroups['g1-form']!;
    if (form.taskType !== 'form-completion') throw new Error('Expected form-completion');

    const withLabelBlankDoc: ListeningV2Document = {
      ...full,
      taskGroups: {
        ...full.taskGroups,
        'g1-form': {
          ...form,
          rows: form.rows.map((row) =>
            row.rowId === 'r1' ? { ...row, label: 'Applicant surname {{i1}}', template: '' } : row,
          ),
        },
      },
    };

    const report = validateListeningV2Document(withLabelBlankDoc);
    expect(report.canPublish).toBe(true);
    expect(report.blockers).toEqual([]);
    expect(
      report.issues.some((issue) => issue.code === 'orphan-group-interaction' && issue.interactionId === 'i1'),
    ).toBe(false);
    expect(
      report.issues.some((issue) => issue.code === 'unresolved-template-token' && issue.interactionId === 'i1'),
    ).toBe(false);
  });

  it('flags missing title and zero questions as publish-blockers on an empty draft', () => {
    const empty = createEmptyListeningV2Document();
    const report = validateListeningV2Document(empty);

    expect(report.canPublish).toBe(false);
    expect(report.blockers.map((b) => b.code)).toEqual(
      expect.arrayContaining(['missing-title', 'no-questions']),
    );
    expect(report.suggestions.filter((s) => s.code === 'empty-part')).toHaveLength(4);
  });

  it('allows single-part practice materials to publish with non-blocking suggestions', () => {
    const full = createCanonical40QuestionListeningV2Document();
    const singlePartDoc: ListeningV2Document = {
      ...full,
      parts: [
        full.parts[0],
        { ...full.parts[1], taskGroupIds: [], audio: undefined },
        { ...full.parts[2], taskGroupIds: [], audio: undefined },
        { ...full.parts[3], taskGroupIds: [], audio: undefined },
      ],
    };

    const report = validateListeningV2Document(singlePartDoc);
    expect(report.canPublish).toBe(true);
    expect(report.blockers).toEqual([]);
    // M4: single-part standalone drafts suppress 40-question and empty-other-parts suggestions.
    expect(report.suggestions).toEqual([]);

    const twoPartDoc: ListeningV2Document = {
      ...full,
      parts: [
        full.parts[0],
        full.parts[1],
        { ...full.parts[2], taskGroupIds: [], audio: undefined },
        { ...full.parts[3], taskGroupIds: [], audio: undefined },
      ],
    };
    const multiPartReport = validateListeningV2Document(twoPartDoc);
    expect(multiPartReport.canPublish).toBe(true);
    expect(multiPartReport.suggestions.map((s) => s.code)).toEqual(
      expect.arrayContaining(['non-standard-total-questions', 'empty-part']),
    );
  });

  it('blocks publish when a populated part is missing audio', () => {
    const full = createCanonical40QuestionListeningV2Document();
    const doc: ListeningV2Document = {
      ...full,
      parts: [
        { ...full.parts[0], audio: undefined },
        full.parts[1],
        full.parts[2],
        full.parts[3],
      ],
    };

    const report = validateListeningV2Document(doc);
    expect(report.canPublish).toBe(false);
    expect(report.blockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'missing-part-audio', partNumber: 1 }),
      ]),
    );
  });

  it('blocks publish on missing answer key, unknown option label, and duplicate option labels', () => {
    const full = createCanonical40QuestionListeningV2Document();
    const doc: ListeningV2Document = {
      ...full,
      interactions: {
        ...full.interactions,
        i1: { ...full.interactions.i1!, scoringRule: { acceptedAnswers: [] } },
        i11: { ...full.interactions.i11!, scoringRule: { acceptedAnswers: ['Z'] } },
      },
      optionSets: {
        ...full.optionSets,
        'os-mc-12': {
          optionSetId: 'os-mc-12',
          items: [
            { label: 'A', text: 'First' },
            { label: 'a', text: 'Duplicate' },
          ],
        },
      },
    };

    const report = validateListeningV2Document(doc);
    expect(report.canPublish).toBe(false);
    expect(report.blockers.map((b) => b.code)).toEqual(
      expect.arrayContaining([
        'missing-answer-key',
        'unknown-option-answer',
        'duplicate-option-label',
      ]),
    );
  });

  it('blocks publish on multi-select pool mismatch, missing hotspot coordinates, and unresolved template tokens', () => {
    const full = createCanonical40QuestionListeningV2Document();
    const visual = full.taskGroups['g2-visual']!;
    const form = full.taskGroups['g1-form']!;
    if (visual.taskType !== 'visual-labelling' || form.taskType !== 'form-completion') {
      throw new Error('Expected canonical task groups');
    }

    const doc: ListeningV2Document = {
      ...full,
      interactions: {
        ...full.interactions,
        'i13-14': {
          ...full.interactions['i13-14']!,
          scoringRule: { acceptedAnswers: ['B'] },
        },
      },
      taskGroups: {
        ...full.taskGroups,
        'g2-visual': {
          ...visual,
          imageUrl: '',
          items: visual.items.map((item, idx) => (idx === 0 ? { interactionId: item.interactionId, label: item.label } : item)),
        },
        'g1-form': {
          ...form,
          rows: [
            ...form.rows.slice(0, 3),
            { rowId: 'r4', label: 'Broken', template: '{{ghostToken}}' },
          ],
        },
      },
    };

    const report = validateListeningV2Document(doc);
    expect(report.canPublish).toBe(false);
    expect(report.blockers.map((b) => b.code)).toEqual(
      expect.arrayContaining([
        'multi-select-pool-mismatch',
        'missing-visual-image',
        'missing-hotspot-coordinates',
        'unresolved-template-token',
        'orphan-group-interaction',
      ]),
    );
  });

  it('blocks publish when a completion canonical answer violates its group word-limit rule', () => {
    const full = createCanonical40QuestionListeningV2Document();
    const doc: ListeningV2Document = {
      ...full,
      interactions: {
        ...full.interactions,
        // g4-note is one-word-only
        i31: {
          ...full.interactions.i31!,
          scoringRule: { acceptedAnswers: ['dark asphalt'] },
        },
      },
    };

    const report = validateListeningV2Document(doc);
    expect(report.canPublish).toBe(false);
    expect(report.blockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'answer-violates-word-limit',
          interactionId: 'i31',
        }),
      ]),
    );
  });

  it('emits a non-blocking suggestion when matching radio-matrix has long option labels', () => {
    const full = createCanonical40QuestionListeningV2Document();
    const matching = full.taskGroups['g2-matching']!;
    if (matching.taskType !== 'matching') throw new Error('Expected matching group');

    const doc: ListeningV2Document = {
      ...full,
      taskGroups: {
        ...full.taskGroups,
        'g2-matching': {
          ...matching,
          layout: 'radio-matrix',
        },
      },
      optionSets: {
        ...full.optionSets,
        'os-match-18': {
          ...full.optionSets['os-match-18']!,
          items: [
            { label: 'A', text: 'This option label is intentionally much longer than forty characters to trigger the suggestion' },
            ...full.optionSets['os-match-18']!.items.slice(1),
          ],
        },
      },
    };

    const report = validateListeningV2Document(doc);
    expect(report.canPublish).toBe(true);
    expect(report.suggestions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'radio-matrix-long-options' }),
      ]),
    );
  });

  it('blocks structural corruption: duplicate interactionId across groups, invalid table spans, dropped items[], duplicate {{token}}, and mismatched parent refs', () => {
    const full = createCanonical40QuestionListeningV2Document();
    const table = full.taskGroups['g1-table']!;
    const form = full.taskGroups['g1-form']!;
    const mc = full.taskGroups['g2-mc']!;
    if (table.taskType !== 'table-completion' || form.taskType !== 'form-completion' || mc.taskType !== 'multiple-choice') {
      throw new Error('Expected canonical groups');
    }

    const doc: ListeningV2Document = {
      ...full,
      taskGroups: {
        ...full.taskGroups,
        'g1-table': {
          ...table,
          rows: [
            [
              { cellId: 'bad-span', role: 'header', rowSpan: 0, colSpan: 1.5, template: 'Day' },
              ...table.rows[0]!.slice(1),
            ],
            ...table.rows.slice(1),
          ],
          // Duplicate interactionId 'i1' already owned by g1-form
          interactionIds: [...table.interactionIds, 'i1'],
        },
        'g1-form': {
          ...form,
          rows: [
            { rowId: 'r1', label: 'Dup token', template: '{{i1}} and {{i1}}' },
            ...form.rows.slice(1),
          ],
        },
        'g2-mc': {
          ...mc,
          // Dropped item from items[] while interactionIds still has 2
          items: [mc.items[0]!],
        },
      },
      interactions: {
        ...full.interactions,
        i2: { ...full.interactions.i2!, partId: 'part-4' },
      },
    };

    const report = validateListeningV2Document(doc);
    expect(report.canPublish).toBe(false);
    expect(report.blockers.map((b) => b.code)).toEqual(
      expect.arrayContaining([
        'invalid-table-span',
        'duplicate-interaction-reference',
        'duplicate-template-token',
        'group-items-interaction-mismatch',
        'mismatched-parent-reference',
      ]),
    );
  });

  it('blocks multi-slot short-answer with missing or empty acceptedAnswerGroups and suggests missing wordLimitRule on text-entry groups', () => {
    const full = createCanonical40QuestionListeningV2Document();
    const note = full.taskGroups['g4-note']!;
    if (note.taskType !== 'note-completion') throw new Error('Expected note-completion');
    const { wordLimitRule: _removed, ...noteWithoutLimit } = note;

    const doc: ListeningV2Document = {
      ...full,
      interactions: {
        ...full.interactions,
        'i9-10': {
          ...full.interactions['i9-10']!,
          scoringRule: { acceptedAnswers: [], acceptedAnswerGroups: [['photo ID'], []] },
        },
      },
      taskGroups: {
        ...full.taskGroups,
        'g4-note': noteWithoutLimit,
      },
    };

    const report = validateListeningV2Document(doc);
    expect(report.canPublish).toBe(false);
    expect(report.blockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'multi-slot-pool-mismatch', interactionId: 'i9-10' }),
      ]),
    );
    expect(report.suggestions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'missing-word-limit-rule', taskGroupId: 'g4-note' }),
      ]),
    );
  });

  it('blocks duplicate multi-select keys like ["B","B","D"] and never auto-promotes distractors when deleting a correct option', () => {
    const full = createCanonical40QuestionListeningV2Document();

    // Duplicate entry ['B', 'B', 'D'] for selectionLimit 2 must be blocked
    const dupKeyDoc: ListeningV2Document = {
      ...full,
      interactions: {
        ...full.interactions,
        'i13-14': {
          ...full.interactions['i13-14']!,
          scoringRule: { acceptedAnswers: ['B', 'B', 'D'] },
        },
      },
    };
    const dupReport = validateListeningV2Document(dupKeyDoc);
    expect(dupReport.canPublish).toBe(false);
    expect(dupReport.blockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'multi-select-pool-mismatch', interactionId: 'i13-14' }),
      ]),
    );

    // Deleting correct option B from ['B', 'D'] must remap D -> C and leave only ['C'] (never promote distractor A)
    const multiOptSet = full.optionSets['os-ms-13']!;
    const afterDelete = updateOptionSetWithAnswerRemap(
      full,
      'os-ms-13',
      {
        ...multiOptSet,
        items: [
          { label: 'A', text: multiOptSet.items[0]!.text },
          { label: 'B', text: multiOptSet.items[2]!.text },
          { label: 'C', text: multiOptSet.items[3]!.text },
          { label: 'D', text: multiOptSet.items[4]!.text },
        ],
      },
      { A: 'A', B: null, C: 'B', D: 'C', E: 'D' },
    );
    expect(afterDelete.interactions['i13-14']!.scoringRule.acceptedAnswers).toEqual(['C']);
    expect(validateListeningV2Document(afterDelete).canPublish).toBe(false);
  });

  it('treats spaced IELTS reference/phone numbers as a single number under ONE WORD AND/OR A NUMBER while still blocking distinct numbers', () => {
    const full = createCanonical40QuestionListeningV2Document();
    const formGroup = full.taskGroups['g1-form']!;
    if (formGroup.taskType !== 'form-completion') throw new Error('Expected form-completion');

    const withSpacedRefDoc: ListeningV2Document = {
      ...full,
      taskGroups: {
        ...full.taskGroups,
        'g1-form': { ...formGroup, wordLimitRule: 'one-word-and-or-number' },
      },
      interactions: {
        ...full.interactions,
        i1: {
          ...full.interactions.i1!,
          scoringRule: { acceptedAnswers: ['87954 82361', '020 7946 0958', 'Room 87954 82361'] },
        },
      },
    };
    const validReport = validateListeningV2Document(withSpacedRefDoc);
    expect(validReport.blockers.filter((b) => b.interactionId === 'i1')).toEqual([]);

    const withDistinctNumbersDoc: ListeningV2Document = {
      ...withSpacedRefDoc,
      interactions: {
        ...withSpacedRefDoc.interactions,
        i1: {
          ...withSpacedRefDoc.interactions.i1!,
          scoringRule: { acceptedAnswers: ['$5 10'] },
        },
      },
    };
    const blockedReport = validateListeningV2Document(withDistinctNumbersDoc);
    expect(blockedReport.blockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'answer-violates-word-limit', interactionId: 'i1' }),
      ]),
    );

    // Comma-separated numbers like "123, 456" must remain 2 numbers (blocked under number-only),
    // while trailing punctuation on a spaced reference ("87954 82361.") stays valid.
    const commaSeparatedDoc: ListeningV2Document = {
      ...full,
      taskGroups: {
        ...full.taskGroups,
        'g1-form': { ...formGroup, wordLimitRule: 'number-only' },
      },
      interactions: {
        ...full.interactions,
        i1: { ...full.interactions.i1!, scoringRule: { acceptedAnswers: ['123, 456'] } },
      },
    };
    expect(validateListeningV2Document(commaSeparatedDoc).blockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'answer-violates-word-limit', interactionId: 'i1' }),
      ]),
    );

    const trailingPunctDoc: ListeningV2Document = {
      ...commaSeparatedDoc,
      interactions: {
        ...commaSeparatedDoc.interactions,
        i1: { ...commaSeparatedDoc.interactions.i1!, scoringRule: { acceptedAnswers: ['87954 82361.'] } },
      },
    };
    expect(validateListeningV2Document(trailingPunctDoc).blockers.filter((b) => b.interactionId === 'i1')).toEqual([]);
  });
});
