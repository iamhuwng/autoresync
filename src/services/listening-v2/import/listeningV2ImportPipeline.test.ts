import { describe, expect, it } from 'vitest';
import { createEmptyListeningV2Document } from '../../../types/listeningV2.types';
import {
  LISTENING_V2_CANONICAL_TASK_TYPES,
  LISTENING_V2_WORD_LIMIT_SPECS,
} from '../../../types/listeningV2Taxonomy';
import { deriveListeningV2Numbers } from '../listeningV2Numbering.service';
import { swapListeningV2PartSlots } from '../listeningV2PartAssembly.service';
import { applyImportToListeningV2Document } from './listeningV2ImportCompiler';
import {
  parseListeningV2ImportJson,
  parseListeningV2TranscriptImportJson,
} from './listeningV2ImportParser';
import {
  buildListeningV2ImportPrompt,
  buildListeningV2TranscriptPrompt,
} from './listeningV2ImportPrompt';
import { sanitizeStudentRichTemplate } from './listeningV2ImportTextHygiene';
import { buildListeningV2FixPrompt } from './listeningV2ImportFixPrompt';
import type { ListeningV2ImportIRv1 } from './listeningV2Import.types';

function buildAll13Types40QuestionPayload() {
  return {
    schema: 'lisv2-import-v1',
    title: 'Cambridge Practice Full Listening',
    difficulty: 'Intermediate',
    durationMinutes: 32,
    parts: [
      {
        partNumber: 1,
        title: 'Part 1: Sports Club Registration',
        groups: [
          {
            taskType: 'form-completion',
            instructions: 'Complete the form below. Write ONE WORD AND/OR A NUMBER.',
            wordLimitRule: 'one-word-and-or-number',
            formTitle: 'Membership Form',
            exampleRow: { label: 'Club', value: 'Westside' },
            rows: [
              { label: 'Name', template: 'Sarah {{1}}' },
              { label: 'Postcode', template: '{{2}}' },
            ],
          },
          {
            taskType: 'note-completion',
            instructions: 'Complete the notes below. Write ONE WORD AND/OR A NUMBER.',
            wordLimitRule: 'one-word-and-or-number',
            notesTitle: 'Facilities',
            blocks: [
              { kind: 'heading', indent: 0, template: 'Swimming Pool' },
              { kind: 'bullet', indent: 1, template: 'Opens at {{3}} am' },
              { kind: 'bullet', indent: 1, template: 'Bring a {{4}}' },
            ],
          },
          {
            taskType: 'table-completion',
            instructions: 'Complete the table below. Write ONE WORD ONLY.',
            wordLimitRule: 'one-word-only',
            tableTitle: 'Class Schedule',
            rows: [
              [
                { role: 'header', template: 'Day' },
                { role: 'header', template: 'Activity' },
              ],
              [
                { role: 'body', rowSpan: 1, colSpan: 1, template: 'Monday' },
                { role: 'body', template: '{{5}} class' },
              ],
              [
                { role: 'body', template: 'Friday' },
                { role: 'body', template: '{{6}} session' },
              ],
            ],
          },
          {
            taskType: 'sentence-completion',
            instructions: 'Complete the sentences below. Write ONE WORD ONLY.',
            wordLimitRule: 'one-word-only',
            items: [
              { questionNumber: 7, template: 'Members receive a free {{7}} on joining.' },
              { questionNumber: 8, template: 'Parking is available behind the {{8}}.' },
            ],
          },
          {
            taskType: 'short-answer',
            instructions: 'Answer the questions below. Write NO MORE THAN THREE WORDS.',
            wordLimitRule: 'three-words-only',
            items: [
              { questionNumbers: [9, 10], prompt: 'List TWO items you must bring to induction.' },
            ],
          },
        ],
      },
      {
        partNumber: 2,
        title: 'Part 2: Museum Tour',
        groups: [
          {
            taskType: 'multiple-choice',
            instructions: 'Choose the correct letter, A, B or C.',
            items: [
              {
                questionNumber: 11,
                prompt: 'When was the museum renovated?',
                options: [
                  { label: 'A', text: '2018' },
                  { label: 'B', text: '2020' },
                  { label: 'C', text: '2022' },
                ],
              },
              {
                questionNumber: 12,
                prompt: 'Which gallery is closed today?',
                options: [
                  { label: 'A', text: 'Sculpture' },
                  { label: 'B', text: 'Textiles' },
                  { label: 'C', text: 'Ceramics' },
                ],
              },
            ],
          },
          {
            taskType: 'multiple-select',
            instructions: 'Choose TWO letters, A–E.',
            questionNumbers: [13, 14],
            selectionLimit: 2,
            prompt: 'Which TWO facilities are free for visitors?',
            options: [
              { label: 'A', text: 'Audio guide' },
              { label: 'B', text: 'Cloakroom' },
              { label: 'C', text: 'Cafe' },
              { label: 'D', text: 'Map' },
              { label: 'E', text: 'Parking' },
            ],
          },
          {
            taskType: 'matching',
            instructions: 'Match each exhibit with the correct floor.',
            layout: 'drag-bank',
            allowReuse: false,
            optionBankTitle: 'Floors',
            options: [
              { label: 'A', text: 'Basement' },
              { label: 'B', text: 'Ground' },
              { label: 'C', text: 'First' },
              { label: 'D', text: 'Second' },
            ],
            items: [
              { questionNumber: 15, prompt: 'Ancient coins' },
              { questionNumber: 16, prompt: 'Maritime maps' },
            ],
          },
          {
            taskType: 'visual-labelling',
            instructions: 'Label the map below. Write the correct letter, A–F.',
            visualKind: 'map',
            presentation: 'split-matrix',
            imageAlt: 'Ground floor museum map',
            allowReuse: false,
            options: [
              { label: 'A', text: 'North Wing' },
              { label: 'B', text: 'East Wing' },
              { label: 'C', text: 'South Wing' },
              { label: 'D', text: 'West Wing' },
            ],
            items: [
              { questionNumber: 17, label: 'Gift shop' },
              { questionNumber: 18, label: 'Ticket desk' },
            ],
          },
          {
            taskType: 'visual-labelling',
            instructions: 'Label the diagram below. Write ONE WORD ONLY.',
            visualKind: 'diagram',
            presentation: 'text-entry',
            imageAlt: 'Water wheel mechanism',
            wordLimitRule: 'one-word-only',
            items: [
              { questionNumber: 19, label: 'Top channel' },
              { questionNumber: 20, label: 'Wooden paddle' },
            ],
          },
        ],
      },
      {
        partNumber: 3,
        title: 'Part 3: Research Project',
        groups: [
          {
            taskType: 'summary-completion-text',
            instructions: 'Complete the summary below. Write ONE WORD ONLY.',
            wordLimitRule: 'one-word-only',
            summaryTitle: 'Fieldwork Summary',
            paragraphs: [
              'The students collected {{21}} samples near the river and recorded {{22}} levels daily.',
              'They noticed a sharp drop in {{23}} after the storm.',
            ],
          },
          {
            taskType: 'summary-completion-list',
            instructions: 'Complete the summary using the list of words, A–F.',
            summaryTitle: 'Analysis Method',
            paragraphs: ['First, the team used {{24}} to filter noise, then applied {{25}} for validation.'],
            allowReuse: false,
            options: [
              { label: 'A', text: 'calibration' },
              { label: 'B', text: 'sampling' },
              { label: 'C', text: 'regression' },
              { label: 'D', text: 'archiving' },
            ],
          },
          {
            taskType: 'flowchart-completion-text',
            instructions: 'Complete the flow-chart below. Write ONE WORD ONLY.',
            wordLimitRule: 'one-word-only',
            flowchartTitle: 'Lab Procedure',
            steps: [
              { isContextOnly: true, template: 'Collect water sample in sterile jar' },
              { isContextOnly: false, template: 'Measure {{26}} with digital probe' },
              { isContextOnly: false, template: 'Store in {{27}} cabinet overnight' },
            ],
          },
          {
            taskType: 'flowchart-completion-list',
            instructions: 'Complete the flow-chart using the list of options, A–E.',
            flowchartTitle: 'Publication Workflow',
            allowReuse: false,
            options: [
              { label: 'A', text: 'peer review' },
              { label: 'B', text: 'formatting' },
              { label: 'C', text: 'submission' },
              { label: 'D', text: 'indexing' },
            ],
            steps: [
              { isContextOnly: true, template: 'Draft manuscript' },
              { isContextOnly: false, template: 'Send for {{28}}' },
              { isContextOnly: false, template: 'Complete final {{29}} and {{30}}' },
            ],
          },
        ],
      },
      {
        partNumber: 4,
        title: 'Part 4: Urban Forestry Lecture',
        groups: [
          {
            taskType: 'note-completion',
            instructions: 'Complete the notes below. Write ONE WORD ONLY.',
            wordLimitRule: 'one-word-only',
            notesTitle: 'Urban Canopy Benefits',
            blocks: Array.from({ length: 10 }, (_, idx) => ({
              kind: 'bullet' as const,
              indent: 1 as const,
              template: `Point ${idx + 1}: reduces {{${31 + idx}}}`,
            })),
          },
        ],
      },
    ],
    answerKey: {
      '1': { accepted: ['Miller'] },
      '2': { accepted: ['SW14'] },
      '3': { accepted: ['6'] },
      '4': { accepted: ['towel'] },
      '5': { accepted: ['yoga'] },
      '6': { accepted: ['pilates'] },
      '7': { accepted: ['bottle'] },
      '8': { accepted: ['library'] },
      '9-10': { groups: [['passport', '(a) photo ID'], ['water bottle', 'bottle']] },
      '11': { accepted: ['B'] },
      '12': { accepted: ['C'] },
      '13-14': { accepted: ['A', 'D'] },
      '15': { accepted: ['A'] },
      '16': { accepted: ['C'] },
      '17': { accepted: ['B'] },
      '18': { accepted: ['D'] },
      '19': { accepted: ['valve'] },
      '20': { accepted: ['gear'] },
      '21': { accepted: ['soil'] },
      '22': { accepted: ['oxygen'] },
      '23': { accepted: ['clarity'] },
      '24': { accepted: ['A'] },
      '25': { accepted: ['C'] },
      '26': { accepted: ['acidity'] },
      '27': { accepted: ['cold'] },
      '28': { accepted: ['A'] },
      '29': { accepted: ['B'] },
      '30': { accepted: ['D'] },
      '31': { accepted: ['heat'] },
      '32': { accepted: ['noise'] },
      '33': { accepted: ['runoff'] },
      '34': { accepted: ['dust'] },
      '35': { accepted: ['stress'] },
      '36': { accepted: ['wind'] },
      '37': { accepted: ['glare'] },
      '38': { accepted: ['erosion'] },
      '39': { accepted: ['smog'] },
      '40': { accepted: ['energy'] },
    },
  };
}

describe('Listening V2 P2A Import Pipeline', () => {
  it('generates unified prompts containing all 13 canonical task slugs and 7 word-limit slugs', () => {
    const prompt = buildListeningV2ImportPrompt({ mode: 'full-test' });
    for (const slug of LISTENING_V2_CANONICAL_TASK_TYPES) {
      expect(prompt).toContain(`"${slug}"`);
    }
    for (const rule of Object.keys(LISTENING_V2_WORD_LIMIT_SPECS)) {
      expect(prompt).toContain(`"${rule}"`);
    }
    const tPrompt = buildListeningV2TranscriptPrompt({ partNumber: 2 });
    expect(tPrompt).toContain('lisv2-transcript-v1');
    expect(tPrompt).toContain('Listening Part 2');
  });

  it('compiles all 13 canonical task types end-to-end into a 40Q full test with zero unexpected blockers', () => {
    const fenced = '```json\n' + JSON.stringify(buildAll13Types40QuestionPayload()) + '\n```';
    const parsed = parseListeningV2ImportJson(fenced);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const emptyDoc = createEmptyListeningV2Document({ documentId: 'doc-40q' });
    const applied = applyImportToListeningV2Document(emptyDoc, parsed.data, { mode: 'full-test' });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    expect(applied.summary.partCount).toBe(4);
    expect(applied.summary.questionCount).toBe(40);
    expect(applied.summary.missingAnswerCount).toBe(0);
    expect(deriveListeningV2Numbers(applied.document).totalQuestions).toBe(40);

    // Only expected blockers are missing-part-audio (4 parts) and missing-visual-image (2 visual groups)
    const unexpectedBlockers = applied.validation.blockers.filter(
      (b) => b.code !== 'missing-part-audio' && b.code !== 'missing-visual-image',
    );
    expect(unexpectedBlockers).toEqual([]);
    const unexpectedAssembly = applied.assemblyIssues.filter(
      (b) => b.code !== 'ASSEMBLY_INVALID_VISUAL_URL',
    );
    expect(unexpectedAssembly).toEqual([]);
  });

  it('compiles a form-completion blank placed in a row label exactly like one in the row template', () => {
    const payload = buildAll13Types40QuestionPayload();
    const form = payload.parts[0]!.groups[0]!;
    if (form.taskType !== 'form-completion') throw new Error('Expected form-completion');
    // Q1 moves from Column 2 into Column 1 (non-canonical `{{Q1}}` spelling on purpose)
    form.rows = [
      { label: 'Surname {{Q1}}', template: 'as shown on passport' },
      { label: 'Postcode', template: '{{2}}' },
    ];

    const parsed = parseListeningV2ImportJson(JSON.stringify(payload));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const applied = applyImportToListeningV2Document(
      createEmptyListeningV2Document({ documentId: 'doc-label-blank' }),
      parsed.data,
      { mode: 'full-test' },
    );
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    expect(applied.summary.questionCount).toBe(40);
    expect(applied.summary.missingAnswerCount).toBe(0);
    const unexpectedBlockers = applied.validation.blockers.filter(
      (b) => b.code !== 'missing-part-audio' && b.code !== 'missing-visual-image',
    );
    expect(unexpectedBlockers).toEqual([]);

    const compiledForm = Object.values(applied.document.taskGroups).find((g) => g.taskType === 'form-completion');
    if (compiledForm?.taskType !== 'form-completion') throw new Error('Expected compiled form-completion');
    const [q1Id, q2Id] = compiledForm.interactionIds;
    expect(compiledForm.rows[0]).toMatchObject({ label: `Surname {{${q1Id}}}`, template: 'as shown on passport' });
    expect(compiledForm.rows[1]).toMatchObject({ label: 'Postcode', template: `{{${q2Id}}}` });

    const numbers = deriveListeningV2Numbers(applied.document).byInteractionId;
    expect(numbers[q1Id!]!.displayRange).toBe('1');
    expect(numbers[q2Id!]!.displayRange).toBe('2');
    const original = buildAll13Types40QuestionPayload().answerKey['1'].accepted;
    expect(applied.document.interactions[q1Id!]!.scoringRule.acceptedAnswers).toEqual(original);

    // A question number claimed by a label cannot be claimed again by another field
    form.rows = [
      { label: 'Surname {{1}}', template: 'Sarah {{1}}' },
      { label: 'Postcode', template: '{{2}}' },
    ];
    const duplicate = parseListeningV2ImportJson(JSON.stringify(payload));
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) {
      expect(duplicate.errors.some((e) => e.code === 'duplicate_question_number')).toBe(true);
    }
  });

  it('handles standalone-part Part 3 (21-30) into parts[0] with runtime 1-10 and ieltsPartType: 3', () => {
    const full = buildAll13Types40QuestionPayload();
    const part3Only = {
      schema: 'lisv2-import-v1',
      title: 'Academic Research Discussion',
      parts: [full.parts[2]],
      answerKey: Object.fromEntries(
        Object.entries(full.answerKey).filter(([k]) => Number(k) >= 21 && Number(k) <= 30),
      ),
    };
    const parsed = parseListeningV2ImportJson(JSON.stringify(part3Only));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const applied = applyImportToListeningV2Document(
      createEmptyListeningV2Document(),
      parsed.data,
      { mode: 'standalone-part' },
    );
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    expect(applied.document.ieltsPartType).toBe(3);
    expect(applied.document.parts[0].partId).toBe('part-1');
    expect(applied.document.parts[0].partNumber).toBe(1);
    const numbering = deriveListeningV2Numbers(applied.document);
    expect(numbering.totalQuestions).toBe(10);
    expect(numbering.byPartId['part-1']?.start).toBe(1);
    expect(numbering.byPartId['part-1']?.end).toBe(10);
  });

  it('preserves audio and existing transcript on audio-first slot import and refuses populated or pinned slots', () => {
    const singlePart = {
      schema: 'lisv2-import-v1',
      parts: [buildAll13Types40QuestionPayload().parts[3]],
      answerKey: Object.fromEntries(
        Object.entries(buildAll13Types40QuestionPayload().answerKey).filter(([k]) => Number(k) >= 31),
      ),
    };
    const parsed = parseListeningV2ImportJson(JSON.stringify(singlePart));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const base = createEmptyListeningV2Document();
    const audioFirstDoc = {
      ...base,
      parts: base.parts.map((p) =>
        p.partNumber === 2
          ? {
              ...p,
              audio: { audioUrl: 'https://cdn.example.com/p2.mp3' },
              transcript: [{ segmentId: 'seg_1', startSeconds: 0, text: 'Existing line' }],
            }
          : p.partNumber === 3
            ? { ...p, libraryPin: { partMaterialId: 'mat-3', versionId: 'v1', versionNumber: 1 } }
            : p,
      ) as typeof base.parts,
    };

    // Audio-first empty Slot 2 succeeds & preserves audio + transcript
    const okSlot = applyImportToListeningV2Document(audioFirstDoc, parsed.data, {
      mode: 'slot',
      targetSlot: 2,
    });
    expect(okSlot.ok).toBe(true);
    if (!okSlot.ok) return;
    expect(okSlot.document.parts[1].audio?.audioUrl).toBe('https://cdn.example.com/p2.mp3');
    expect(okSlot.document.parts[1].transcript).toHaveLength(1);

    // Populated Slot 2 is refused
    const populatedRefusal = applyImportToListeningV2Document(okSlot.document, parsed.data, {
      mode: 'slot',
      targetSlot: 2,
    });
    expect(populatedRefusal.ok).toBe(false);
    if (!populatedRefusal.ok) {
      expect(populatedRefusal.errors[0]?.code).toBe('target_slot_not_empty');
    }

    // Library-pinned Slot 3 is refused
    const pinnedRefusal = applyImportToListeningV2Document(audioFirstDoc, parsed.data, {
      mode: 'slot',
      targetSlot: 3,
    });
    expect(pinnedRefusal.ok).toBe(false);
    if (!pinnedRefusal.ok) {
      expect(pinnedRefusal.errors[0]?.code).toBe('target_slot_pinned');
    }
  });

  it('prevents ID collisions after swapping Part 1 and Part 2 then importing into vacated Slot 1', () => {
    const part1Payload = {
      schema: 'lisv2-import-v1',
      parts: [buildAll13Types40QuestionPayload().parts[0]],
      answerKey: Object.fromEntries(
        Object.entries(buildAll13Types40QuestionPayload().answerKey).filter(([k]) => k === '9-10' || Number(k) <= 8),
      ),
    };
    const parsed = parseListeningV2ImportJson(JSON.stringify(part1Payload));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const firstApply = applyImportToListeningV2Document(createEmptyListeningV2Document(), parsed.data, {
      mode: 'slot',
      targetSlot: 1,
    });
    expect(firstApply.ok).toBe(true);
    if (!firstApply.ok) return;

    const swapped = swapListeningV2PartSlots(firstApply.document, 1, 2);
    const movedPart2GroupIds = [...swapped.parts[1].taskGroupIds];
    expect(movedPart2GroupIds.length).toBeGreaterThan(0);

    const secondApply = applyImportToListeningV2Document(swapped, parsed.data, {
      mode: 'slot',
      targetSlot: 1,
    });
    expect(secondApply.ok).toBe(true);
    if (!secondApply.ok) return;

    // Zero cross-part ID collisions and moved Part 2 groups remain intact!
    expect(secondApply.assemblyIssues).toEqual([]);
    for (const gid of movedPart2GroupIds) {
      expect(secondApply.document.taskGroups[gid]).toBeDefined();
      expect(secondApply.document.parts[0].taskGroupIds).not.toContain(gid);
    }
  });

  it('applies §3.3 two-tier answer policy for impossible keys (clears affected owners, emits located answerReviews & Studio blockers, never persists impossible keys)', () => {
    const base = buildAll13Types40QuestionPayload();

    // 1. allowReuse: false duplicate ("A" and "a") on matching KEEPS AI keys + emits answerReviews & duplicate-option-when-reuse-off blocker
    const dupMatch = {
      schema: 'lisv2-import-v1',
      parts: [{ partNumber: 2, groups: [base.parts[1]!.groups[2]] }],
      answerKey: { '15': { accepted: ['A'] }, '16': { accepted: ['a'] } },
    };
    const p1 = parseListeningV2ImportJson(JSON.stringify(dupMatch));
    expect(p1.ok).toBe(true);
    if (p1.ok) {
      const res = applyImportToListeningV2Document(createEmptyListeningV2Document(), p1.data, { mode: 'slot', targetSlot: 2 });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.answerReviews.some((r) => r.code === 'duplicate_non_reusable_option_answer')).toBe(true);
        expect(res.summary.missingAnswerCount).toBe(0);
        expect(Object.values(res.document.interactions).every((it) => it.scoringRule.acceptedAnswers[0] === 'A')).toBe(true);
        expect(res.validation.blockers.some((b) => b.code === 'duplicate-option-when-reuse-off')).toBe(true);
      }
    }

    // 2. Overlapping range "13-14" + individual "13" clears owner and reports review item
    const overlap = {
      schema: 'lisv2-import-v1',
      parts: [{ partNumber: 2, groups: [base.parts[1]!.groups[1]] }],
      answerKey: { '13-14': { accepted: ['A', 'D'] }, '13': { accepted: ['A'] } },
    };
    const p2 = parseListeningV2ImportJson(JSON.stringify(overlap));
    expect(p2.ok).toBe(true);
    if (p2.ok) {
      const res = applyImportToListeningV2Document(createEmptyListeningV2Document(), p2.data, { mode: 'slot', targetSlot: 2 });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.answerReviews.some((r) => r.code === 'overlapping_answer_key')).toBe(true);
        expect(res.summary.missingAnswerCount).toBe(1);
        expect(res.validation.blockers.some((b) => b.code === 'missing-answer-key')).toBe(true);
      }
    }

    // 3. Partial multi-slot keys ("13" without "14") clears owner and reports review item
    const partial = {
      schema: 'lisv2-import-v1',
      parts: [{ partNumber: 2, groups: [base.parts[1]!.groups[1]] }],
      answerKey: { '13': { accepted: ['A'] } },
    };
    const p3 = parseListeningV2ImportJson(JSON.stringify(partial));
    expect(p3.ok).toBe(true);
    if (p3.ok) {
      const res = applyImportToListeningV2Document(createEmptyListeningV2Document(), p3.data, { mode: 'slot', targetSlot: 2 });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.answerReviews.some((r) => r.code === 'partial_multislot_answer_key')).toBe(true);
        expect(res.summary.missingAnswerCount).toBe(1);
      }
    }

    // 4. Wrong multiple-select count & unknown option label clear owner and report review item
    const wrongCount = {
      schema: 'lisv2-import-v1',
      parts: [{ partNumber: 2, groups: [base.parts[1]!.groups[1]] }],
      answerKey: { '13-14': { accepted: ['A', 'a'] } },
    };
    const p4 = parseListeningV2ImportJson(JSON.stringify(wrongCount));
    expect(p4.ok).toBe(true);
    if (p4.ok) {
      const res = applyImportToListeningV2Document(createEmptyListeningV2Document(), p4.data, { mode: 'slot', targetSlot: 2 });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.answerReviews.some((r) => r.code === 'multi_select_answer_count_mismatch')).toBe(true);
        expect(res.summary.missingAnswerCount).toBe(1);
      }
    }

    const unknownOpt = {
      schema: 'lisv2-import-v1',
      parts: [{ partNumber: 2, groups: [base.parts[1]!.groups[0]] }],
      answerKey: { '11': { accepted: ['Z'] }, '12': { accepted: ['C'] } },
    };
    const p5 = parseListeningV2ImportJson(JSON.stringify(unknownOpt));
    expect(p5.ok).toBe(true);
    if (p5.ok) {
      const res = applyImportToListeningV2Document(createEmptyListeningV2Document(), p5.data, { mode: 'slot', targetSlot: 2 });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.answerReviews.some((r) => r.code === 'unknown_option_answer')).toBe(true);
        expect(res.summary.missingAnswerCount).toBe(1);
      }
    }
  });

  it('validates transcript JSON preserving startSeconds: 0 order, filtering blanks, and rejecting endSeconds < startSeconds', () => {
    const valid = parseListeningV2TranscriptImportJson(
      JSON.stringify({
        schema: 'lisv2-transcript-v1',
        segments: [
          { startSeconds: 0, speaker: 'A', text: 'First line' },
          { startSeconds: 0, speaker: 'B', text: '   ' },
          { startSeconds: 0, speaker: 'B', text: 'Second line' },
          { startSeconds: 12, endSeconds: 20, speaker: 'A', text: 'Third line' },
        ],
      }),
    );
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.data.segments.map((s) => s.text)).toEqual(['First line', 'Second line', 'Third line']);
    }

    const invalid = parseListeningV2TranscriptImportJson(
      JSON.stringify({
        schema: 'lisv2-transcript-v1',
        segments: [{ startSeconds: 15, endSeconds: 10, text: 'Bad range' }],
      }),
    );
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.errors[0]?.code).toBe('invalid_end_seconds');
    }
  });

  it('clears duplicate canonical keys, multi-option MC keys, and ungradable multi-slot synonym groups under two-tier policy while still rejecting coerced schema values', () => {
    const base = buildAll13Types40QuestionPayload();

    // 1. Equivalent answer-key rows ("1" + " 1 " in parser clears key with warning; "9" + "09" in compiler clears with review)
    const dupTrim = parseListeningV2ImportJson(
      '{"schema":"lisv2-import-v1","parts":[{"partNumber":1,"groups":[{"taskType":"sentence-completion","instructions":"Write one word.","items":[{"questionNumber":1,"template":"A {{1}}"}]}]}],"answerKey":{"1":{"accepted":["cat"]}," 1 ":{"accepted":["dog"]}}}',
    );
    expect(dupTrim.ok).toBe(true);
    expect(dupTrim.warnings.some((w) => w.code === 'duplicate_answer_key')).toBe(true);

    const dupZeroPad = parseListeningV2ImportJson(
      JSON.stringify({
        schema: 'lisv2-import-v1',
        parts: [{ partNumber: 1, groups: [base.parts[0]!.groups[4]] }],
        answerKey: { '9': { accepted: ['passport'] }, '09': { accepted: ['bottle'] } },
      }),
    );
    expect(dupZeroPad.ok).toBe(true);
    if (dupZeroPad.ok) {
      const res = applyImportToListeningV2Document(createEmptyListeningV2Document(), dupZeroPad.data, { mode: 'slot', targetSlot: 1 });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.answerReviews.some((r) => r.code === 'duplicate_answer_key')).toBe(true);
        expect(res.summary.missingAnswerCount).toBe(1);
      }
    }

    // 2. Multiple-choice with two options ["A", "B"] and incompatible groups field clear owners cleanly
    const mcTwo = parseListeningV2ImportJson(
      JSON.stringify({
        schema: 'lisv2-import-v1',
        parts: [{ partNumber: 2, groups: [base.parts[1]!.groups[0]] }],
        answerKey: { '11': { accepted: ['A', 'B'] }, '12': { groups: [['C']] } },
      }),
    );
    expect(mcTwo.ok).toBe(true);
    if (mcTwo.ok) {
      const res = applyImportToListeningV2Document(createEmptyListeningV2Document(), mcTwo.data, { mode: 'slot', targetSlot: 2 });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.answerReviews.some((r) => r.code === 'single_option_expected')).toBe(true);
        expect(res.answerReviews.some((r) => r.code === 'unexpected_groups_field')).toBe(true);
        expect(res.summary.missingAnswerCount).toBe(2);
      }
    }

    // 3. Multi-slot short-answer that cannot earn full credit clears owner & reports review
    for (const badGroups of [
      [['passport'], ['PASSPORT']],
      [['1,500'], ['1500']],
      [['part-time'], ['part time']],
    ]) {
      const parsed = parseListeningV2ImportJson(
        JSON.stringify({
          schema: 'lisv2-import-v1',
          parts: [{ partNumber: 1, groups: [base.parts[0]!.groups[4]] }],
          answerKey: { '9-10': { groups: badGroups } },
        }),
      );
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        const res = applyImportToListeningV2Document(createEmptyListeningV2Document(), parsed.data, { mode: 'slot', targetSlot: 1 });
        expect(res.ok).toBe(true);
        if (res.ok) {
          expect(res.answerReviews.some((r) => r.code === 'duplicate_multislot_synonym_groups')).toBe(true);
          expect(res.summary.missingAnswerCount).toBe(1);
        }
      }
    }

    // 4. Coerced schema values still fail structural parse; standalone blank transcript still fails
    const badSchema = parseListeningV2ImportJson(
      JSON.stringify({
        schema: 'lisv2-import-v1',
        parts: [
          {
            partNumber: 1,
            groups: [
              {
                taskType: 'note-completion',
                instructions: 'Complete notes.',
                wordLimitRule: 'constructor',
                notesTitle: 'Notes',
                blocks: [{ kind: ['bullet'], indent: null, template: 'Item {{1}}' }],
              },
            ],
          },
        ],
        answerKey: { '1': { accepted: ['test'] } },
      }),
    );
    expect(badSchema.ok).toBe(false);
    if (!badSchema.ok) {
      expect(badSchema.errors.some((e) => e.code === 'invalid_word_limit')).toBe(true);
      expect(badSchema.errors.some((e) => e.code === 'invalid_note_block')).toBe(true);
    }

    const emptyStandaloneTranscript = parseListeningV2TranscriptImportJson(
      JSON.stringify({
        schema: 'lisv2-transcript-v1',
        segments: [{ startSeconds: 0, text: '   ' }],
      }),
    );
    expect(emptyStandaloneTranscript.ok).toBe(false);
    if (!emptyStandaloneTranscript.ok) {
      expect(emptyStandaloneTranscript.errors.some((e) => e.code === 'empty_transcript')).toBe(true);
    }

    // 5. Optional Part transcript (`[]`, `null`, or blank-only) and `null` optional fields do NOT fail a Part
    const emptyPartTranscript = parseListeningV2ImportJson(
      JSON.stringify({
        schema: 'lisv2-import-v1',
        difficulty: null,
        durationMinutes: null,
        parts: [
          {
            partNumber: 1,
            transcript: [],
            groups: [
              {
                taskType: 'form-completion',
                instructions: 'Complete the form below.',
                wordLimitRule: null,
                formTitle: 'Booking',
                exampleRow: null,
                rows: [{ label: 'Name', template: '{{1}}' }],
              },
            ],
          },
          {
            partNumber: 2,
            transcript: null,
            groups: [
              {
                taskType: 'note-completion',
                instructions: 'Complete the notes below.',
                notesTitle: 'Notes',
                blocks: [{ kind: 'bullet', indent: 0, template: 'Item {{2}}' }],
              },
            ],
          },
          {
            partNumber: 3,
            transcript: [{ startSeconds: 0, text: '   ' }],
            groups: [
              {
                taskType: 'note-completion',
                instructions: 'Complete the notes below.',
                notesTitle: 'More Notes',
                blocks: [{ kind: 'bullet', indent: 0, template: 'Item {{3}}' }],
              },
            ],
          },
        ],
        answerKey: null,
      }),
    );
    expect(emptyPartTranscript.ok).toBe(true);
    if (emptyPartTranscript.ok) {
      expect(emptyPartTranscript.data.parts[0]!.transcript).toBeUndefined();
      expect(emptyPartTranscript.data.parts[1]!.transcript).toBeUndefined();
      expect(emptyPartTranscript.data.parts[2]!.transcript).toBeUndefined();
    }
  });

  it('isolates a single malformed Part in a 4-Part paste while keeping the other 3 Parts applyable (§3.4)', () => {
    const full = buildAll13Types40QuestionPayload();
    const brokenPart2 = {
      partNumber: 2,
      groups: [{ taskType: 'unknown-group-type', instructions: 'Bad group' }],
    };
    const payload = {
      ...full,
      parts: [full.parts[0], brokenPart2, full.parts[2], full.parts[3]],
    };
    const parsed = parseListeningV2ImportJson(JSON.stringify(payload));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.partResults).toHaveLength(4);
      expect(parsed.partResults?.filter((r) => r.ok).map((r) => r.partNumber)).toEqual([1, 3, 4]);
      expect(parsed.partResults?.[1]?.ok).toBe(false);
      expect(parsed.partialData?.parts.map((p) => p.partNumber)).toEqual([1, 3, 4]);
      const applied = applyImportToListeningV2Document(
        createEmptyListeningV2Document(),
        parsed.partialData!,
        { mode: 'full-test' },
      );
      expect(applied.ok).toBe(true);
      if (applied.ok) {
        expect(applied.summary.partCount).toBe(3);
        expect(applied.summary.targetSlots).toEqual([1, 3, 4]);
      }
    }
  });

  it('handles curly quotes inside valid JSON, prose braces before payload, non-object answerKey, huge malformed ranges, and 3-way allowReuse conflicts', () => {
    // P2-1: valid JSON with typographic curly quotes inside string values + earlier prose braces
    const withCurlyAndProse = [
      'Notes: placeholders look like {example} in raw text.',
      '```text',
      'not json',
      '```',
      '```json',
      JSON.stringify({
        schema: 'lisv2-import-v1',
        parts: [
          {
            partNumber: 1,
            title: 'The \u201CNorth\u201D Library',
            groups: [
              {
                taskType: 'sentence-completion',
                instructions: 'Write ONE WORD ONLY.',
                wordLimitRule: 'one-word-only',
                items: [{ questionNumber: 1, template: 'Visit the \u201CNorth\u201D {{1}}.' }],
              },
            ],
          },
        ],
        answerKey: { '1': { accepted: ['annex'] } },
      }),
      '```',
    ].join('\n');
    const parsedCurly = parseListeningV2ImportJson(withCurlyAndProse);
    expect(parsedCurly.ok).toBe(true);
    if (parsedCurly.ok) {
      expect(parsedCurly.data.parts[0]?.title).toBe('The \u201CNorth\u201D Library');
    }

    // P1-2: non-object answerKey (array) clears answers with warning instead of failing root
    const arrayKeyPayload = parseListeningV2ImportJson(
      JSON.stringify({
        schema: 'lisv2-import-v1',
        parts: [buildAll13Types40QuestionPayload().parts[0]],
        answerKey: ['bad'],
      }),
    );
    expect(arrayKeyPayload.ok).toBe(true);
    if (arrayKeyPayload.ok) {
      expect(arrayKeyPayload.data.answerKey).toEqual({});
      expect(arrayKeyPayload.warnings.some((w) => w.code === 'invalid_answer_key')).toBe(true);
    }

    // P1-4: huge malformed range completes immediately without hanging on parse OR compile
    const started = Date.now();
    const hugeRangePayload = parseListeningV2ImportJson(
      JSON.stringify({
        schema: 'lisv2-import-v1',
        parts: [buildAll13Types40QuestionPayload().parts[0]],
        answerKey: { '1-999999999': { accepted: ['x'] }, '1': { accepted: ['Miller'] } },
      }),
    );
    expect(hugeRangePayload.ok).toBe(true);
    if (hugeRangePayload.ok) {
      const compiledHuge = applyImportToListeningV2Document(
        createEmptyListeningV2Document(),
        hugeRangePayload.data,
        { mode: 'slot', targetSlot: 1 },
      );
      expect(Date.now() - started).toBeLessThan(1_000);
      expect(compiledHuge.ok).toBe(true);
      if (compiledHuge.ok) {
        expect(compiledHuge.warnings.some((w) => w.code === 'invalid_answer_key_format')).toBe(true);
      }
      expect(hugeRangePayload.data.answerKey['1']).toEqual({ accepted: ['Miller'] });
    }

    // P3: 3-way allowReuse:false conflict clears all 3 owners and emits exactly 1 review row per owner (3 total)
    const threeWayConflict = parseListeningV2ImportJson(
      JSON.stringify({
        schema: 'lisv2-import-v1',
        parts: [
          {
            partNumber: 2,
            groups: [
              {
                taskType: 'matching',
                instructions: 'Match each item.',
                layout: 'drag-bank',
                allowReuse: false,
                optionBankTitle: 'Floors',
                options: [
                  { label: 'A', text: 'Ground' },
                  { label: 'B', text: 'First' },
                  { label: 'C', text: 'Second' },
                ],
                items: [
                  { questionNumber: 11, prompt: 'Item 1' },
                  { questionNumber: 12, prompt: 'Item 2' },
                  { questionNumber: 13, prompt: 'Item 3' },
                ],
              },
            ],
          },
        ],
        answerKey: {
          '11': { accepted: ['A'] },
          '12': { accepted: ['a'] },
          '13': { accepted: ['A'] },
        },
      }),
    );
    expect(threeWayConflict.ok).toBe(true);
    if (threeWayConflict.ok) {
      const applied = applyImportToListeningV2Document(
        createEmptyListeningV2Document(),
        threeWayConflict.data,
        { mode: 'slot', targetSlot: 2 },
      );
      expect(applied.ok).toBe(true);
      if (applied.ok) {
        const dupRows = applied.answerReviews.filter((r) => r.code === 'duplicate_non_reusable_option_answer');
        expect(dupRows).toHaveLength(3);
        expect(new Set(dupRows.map((r) => r.message)).size).toBe(3);
        expect(applied.summary.missingAnswerCount).toBe(0);
        expect(applied.validation.blockers.some((b) => b.code === 'duplicate-option-when-reuse-off')).toBe(true);
      }
    }

    // Real IELTS 6-item, 3-option (A/B/C) matching where AI emitted allowReuse: false -> auto-enables allowReuse & keeps all 6 answers
    const sixItemsThreeOptions = parseListeningV2ImportJson(
      JSON.stringify({
        schema: 'lisv2-import-v1',
        parts: [
          {
            partNumber: 2,
            groups: [
              {
                taskType: 'matching',
                instructions: 'Write the correct letter, A, B or C, next to Questions 15-20.',
                layout: 'drag-bank',
                allowReuse: false,
                optionBankTitle: 'Decisions',
                options: [
                  { label: 'A', text: 'Will happen' },
                  { label: 'B', text: 'Might happen' },
                  { label: 'C', text: 'Will not happen' },
                ],
                items: [
                  { questionNumber: 15, prompt: 'Item 15' },
                  { questionNumber: 16, prompt: 'Item 16' },
                  { questionNumber: 17, prompt: 'Item 17' },
                  { questionNumber: 18, prompt: 'Item 18' },
                  { questionNumber: 19, prompt: 'Item 19' },
                  { questionNumber: 20, prompt: 'Item 20' },
                ],
              },
            ],
          },
        ],
        answerKey: {
          '15': { accepted: ['B'] },
          '16': { accepted: ['B'] },
          '17': { accepted: ['C'] },
          '18': { accepted: ['A'] },
          '19': { accepted: ['A'] },
          '20': { accepted: ['C'] },
        },
      }),
    );
    expect(sixItemsThreeOptions.ok).toBe(true);
    if (sixItemsThreeOptions.ok) {
      const applied = applyImportToListeningV2Document(
        createEmptyListeningV2Document(),
        sixItemsThreeOptions.data,
        { mode: 'slot', targetSlot: 2 },
      );
      expect(applied.ok).toBe(true);
      if (applied.ok) {
        expect(applied.summary.missingAnswerCount).toBe(0);
        expect(applied.answerReviews).toHaveLength(0);
        expect(applied.warnings.some((w) => w.code === 'allow_reuse_inferred')).toBe(true);
        const groupId = applied.document.parts[1]!.taskGroupIds[0]!;
        const group = applied.document.taskGroups[groupId]!;
        expect(group.taskType === 'matching' && group.allowReuse).toBe(true);
      }
    }
  });

  it('includes canonical rich-text formatting extraction rules in both external and worker AI import prompts', () => {
    for (const profile of ['external', 'worker'] as const) {
      const prompt = buildListeningV2ImportPrompt({ profile, mode: 'single-part', partNumber: 1 });
      expect(prompt).toContain('FORMATTING EXTRACTION');
      expect(prompt).toContain('<strong>...</strong>');
      expect(prompt).toContain('<em>...</em>');
      expect(prompt).toContain('<u>...</u>');
      expect(prompt).toContain('<s>...</s>');
      expect(prompt).toContain('<span data-fs="sm|lg|xl">...</span>');
      expect(prompt).toContain('<p data-align="center|right|justify">...</p>');
    }
  });

  it('sanitizeStudentRichTemplate preserves canonical markers, converts accidental Markdown, strips unsafe HTML, and preserves {{N}} blanks', () => {
    expect(
      sanitizeStudentRichTemplate(
        '<p data-align="center"><span data-fs="xl" style="color:red"><strong>Club Form</strong></span></p>',
      ),
    ).toBe('<p data-align="center"><span data-fs="xl"><strong>Club Form</strong></span></p>');

    expect(
      sanitizeStudentRichTemplate(
        '<script>alert(1)</script><img src="x" onerror="bad()"><h1>Heading</h1> **Bold** and <em>italic</em> <u>under</u> ~~old~~ {{ 1 }}',
      ),
    ).toBe('Heading <strong>Bold</strong> and <em>italic</em> <u>under</u> <s>old</s> {{1}}');

    // Unformatted strings remain plain text without unnecessary wrappers
    expect(sanitizeStudentRichTemplate('  Sarah   {{2}}  ')).toBe('Sarah {{2}}');
  });

  it('full import pipeline preserves rich formatting in completion titles/templates while keeping plain fields plain', () => {
    const raw = JSON.stringify({
      schema: 'lisv2-import-v1',
      title: 'Rich Format Import Test',
      parts: [
        {
          partNumber: 1,
          title: 'Part 1',
          groups: [
            {
              taskType: 'form-completion',
              instructions: '<strong>Complete</strong> the form below.',
              wordLimitRule: 'one-word-only',
              formTitle: '<p data-align="center"><span data-fs="lg"><strong>Booking Form</strong></span></p>',
              rows: [
                {
                  label: '<strong>Name</strong>',
                  template: '<script>evil()</script><em>Ms</em> {{1}}',
                },
              ],
            },
            {
              taskType: 'multiple-choice',
              instructions: 'Choose the correct letter.',
              items: [
                {
                  questionNumber: 2,
                  prompt: '<strong>What</strong> time does it open?',
                  options: [
                    { label: 'A', text: '<em>9 am</em>' },
                    { label: 'B', text: '10 am' },
                  ],
                },
              ],
            },
          ],
        },
      ],
      answerKey: {
        '1': { accepted: ['<strong>Taylor</strong>'] },
        '2': { accepted: ['<em>A</em>'] },
      },
    });

    const parsed = parseListeningV2ImportJson(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const applied = applyImportToListeningV2Document(
      createEmptyListeningV2Document(),
      parsed.data,
      { mode: 'slot', targetSlot: 1 },
    );
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    const [formGroupId, mcGroupId] = applied.document.parts[0]!.taskGroupIds;
    const formGroup = applied.document.taskGroups[formGroupId!]!;
    const mcGroup = applied.document.taskGroups[mcGroupId!]!;
    expect(Object.values(applied.document.interactions).map((i) => i.scoringRule.acceptedAnswers)).toEqual([
      ['Taylor'],
      ['A'],
    ]);

    expect(formGroup.taskType).toBe('form-completion');
    if (formGroup.taskType === 'form-completion') {
      expect(formGroup.instructions).toBe('Complete the form below.');
      expect(formGroup.formTitle).toBe(
        '<p data-align="center"><span data-fs="lg"><strong>Booking Form</strong></span></p>',
      );
      expect(formGroup.rows[0]!.label).toBe('<strong>Name</strong>');
      expect(formGroup.rows[0]!.template).toMatch(/^<em>Ms<\/em> \{\{imp_int_p1_\d+\}\}$/);
      expect(formGroup.rows[0]!.template).not.toContain('evil');
    }

    expect(mcGroup.taskType).toBe('multiple-choice');
    if (mcGroup.taskType === 'multiple-choice') {
      expect(mcGroup.items[0]!.prompt).toBe('What time does it open?');
      const optSet = applied.document.optionSets[mcGroup.items[0]!.optionSetId]!;
      expect(optSet.items[0]!.text).toBe('9 am');
    }
  });

  it('rejects invisible blanks and note headings with scored blanks before compilation', () => {
    const ir = (groups: ListeningV2ImportIRv1['parts'][number]['groups']): ListeningV2ImportIRv1 => ({
      schema: 'lisv2-import-v1',
      parts: [{ partNumber: 1, groups }],
      answerKey: {},
    });
    const hidden = ir([{
      taskType: 'form-completion',
      instructions: 'Complete the form below.',
      formTitle: 'Form',
      rows: [{ label: 'Item', template: '<strong title="{{1}}">Price</strong>' }],
    }]);
    const note = (kind: 'heading' | 'bullet') => ir([{
      taskType: 'note-completion',
      instructions: 'Complete the notes below.',
      notesTitle: 'Notes',
      blocks: [{ kind, indent: 0, template: '<strong>First</strong> {{1}}' }],
    }]);
    const parse = (value: ListeningV2ImportIRv1) => parseListeningV2ImportJson(JSON.stringify(value));
    const apply = (value: ListeningV2ImportIRv1) =>
      applyImportToListeningV2Document(createEmptyListeningV2Document(), value, { mode: 'slot', targetSlot: 1 });

    for (const [value, code] of [[hidden, 'hidden_template_blank'], [note('heading'), 'note_heading_has_blank']] as const) {
      expect(parse(value)).toMatchObject({ ok: false, errors: expect.arrayContaining([expect.objectContaining({ code })]) });
      expect(apply(value)).toMatchObject({ ok: false, errors: expect.arrayContaining([expect.objectContaining({ code })]) });
    }
    expect(parse(note('bullet'))).toMatchObject({ ok: true, partResults: [{ questionNumbers: [1] }] });
    expect(apply(note('bullet'))).toMatchObject({ ok: true, summary: { questionCount: 1 } });
  });

  it('preserves literal punctuation, aligned paragraphs, and tokens while removing non-content markup', () => {
    expect(sanitizeStudentRichTemplate('2 * 3 * 4, file_name, cost < $50 & > $10, **{{1}}**'))
      .toBe('2 * 3 * 4, file_name, cost < $50 & > $10, {{1}}');
    expect(sanitizeStudentRichTemplate('First line<p data-align="right">Right <u>{{1}} now</u></p>Last line'))
      .toBe('<p>First line</p>\n<p data-align="right">Right {{1}}<u> now</u></p>\n<p>Last line</p>');
    expect(sanitizeStudentRichTemplate('Start <!-- note --> <span data-fs="lg">large <span>still large</span> tail</span><style>editor metadata'))
      .toBe('Start <span data-fs="lg">large still large tail</span>');
    const literal = sanitizeStudentRichTemplate('&lt;label&gt; {{1}}');
    expect(literal).toBe('<p>&lt;label&gt; {{1}}</p>');
    expect(sanitizeStudentRichTemplate(literal)).toBe(literal);
  });

  it('instructs both prompt profiles and the fix prompt to use evidenced source formatting only', () => {
    for (const profile of ['external', 'worker'] as const) {
      const prompt = buildListeningV2ImportPrompt({ profile });
      expect(prompt).toContain('Keep plain extracted text neutral');
      expect(prompt).toContain('Put scored blanks only in bullet blocks.');
    }
    const fixPrompt = buildListeningV2FixPrompt({ issues: [], partNumber: 1 });
    expect(fixPrompt).toContain('Keep plain extracted text neutral');
    expect(fixPrompt).toContain('Headings and subheadings are unscored.');
  });
});
