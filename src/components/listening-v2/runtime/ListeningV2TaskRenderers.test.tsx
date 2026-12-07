import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ListeningV2Document } from '../../../types/listeningV2.types';
import { createCanonical40QuestionListeningV2Document } from '../../../services/listening-v2/fixtures/listeningV2CanonicalFixtures';
import {
  gradeListeningV2Submission,
  type ListeningV2RawAnswers,
} from '../../../services/listening-v2/listeningV2Grading.service';
import { buildListeningV2StudentProjection } from '../../../services/listening-v2/listeningV2Projection.service';
import { ListeningV2RuntimeShell } from './ListeningV2RuntimeShell';

const STRICT_POLICY = {
  allowReplay: false,
  allowSpeedControl: false,
  allowSkipSection: false,
  allowPauseAudio: false,
};

describe('ListeningV2TaskRenderers — All 13 Canonical Task Types', () => {
  it('answers all 40 questions across all 13 canonical task types through the UI and grades 40/40 (Band 9.0)', () => {
    const fixture = createCanonical40QuestionListeningV2Document();
    const projection = buildListeningV2StudentProjection(fixture);
    let submittedAnswers: ListeningV2RawAnswers = {};

    render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="solo"
        audioPolicy={STRICT_POLICY}
        skipSoundCheck
        onSubmit={({ answers }) => {
          submittedAnswers = answers;
        }}
      />,
    );

    // ── PART 1 (Q1-10): form-completion, table-completion, short-answer (single + multi-slot) ──
    fireEvent.change(screen.getByLabelText('Question 1'), { target: { value: 'Harrison' } });
    fireEvent.change(screen.getByLabelText('Question 2'), { target: { value: '48' } });
    fireEvent.change(screen.getByLabelText('Question 3'), { target: { value: 'October' } });
    fireEvent.change(screen.getByLabelText('Question 4'), { target: { value: '1500' } });
    fireEvent.change(screen.getByLabelText('Question 5'), { target: { value: 'Swimming' } });
    fireEvent.change(screen.getByLabelText('Question 6'), { target: { value: '18' } });
    fireEvent.change(screen.getByLabelText('Question 7'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Question 8'), { target: { value: 'library' } });
    fireEvent.change(screen.getByLabelText('Question 9'), { target: { value: 'passport' } });
    fireEvent.change(screen.getByLabelText('Question 10'), { target: { value: 'water bottle' } });

    // ── PART 2 (Q11-20): multiple-choice, multiple-select, visual-labelling (hotspot-drag), matching (drag-bank) ──
    fireEvent.click(screen.getByTestId('lisv2-part-tab-2'));
    const radioB = screen.getAllByDisplayValue('B').find((el) => el.getAttribute('name') === 'lisv2-mc-i11')!;
    fireEvent.click(radioB); // Q11 -> B
    // Q12 -> C (second radio group)
    const radioC = screen.getAllByDisplayValue('C').find((el) => el.getAttribute('name') === 'lisv2-mc-i12')!;
    fireEvent.click(radioC);

    // Q13-14 multiple-select (capped at 2)
    fireEvent.click(screen.getByLabelText(/Questions 13–14 option B/i));
    fireEvent.click(screen.getByLabelText(/Questions 13–14 option D/i));
    // Verify remaining unchecked option A is disabled at cap
    expect(screen.getByLabelText(/Questions 13–14 option A/i)).toBeDisabled();

    // Q15-17 visual-labelling (hotspot-drag): focus hotspot -> click option bank chip
    fireEvent.click(screen.getByLabelText(/Question 15 Visitor Centre hotspot/i));
    fireEvent.click(screen.getByRole('button', { name: /A.*North Gate/i }));
    fireEvent.click(screen.getByLabelText(/Question 16 Bird Hide hotspot/i));
    fireEvent.click(screen.getByRole('button', { name: /D.*Meadow Corner/i }));
    fireEvent.click(screen.getByLabelText(/Question 17 Picnic Shelter hotspot/i));
    fireEvent.click(screen.getByRole('button', { name: /E.*South Lawn/i }));

    // Q18-20 matching (drag-bank, allowReuse=false)
    const responsibilitiesBank = within(screen.getByLabelText('Responsibilities'));
    fireEvent.click(screen.getByLabelText(/Question 18 Green Team slot/i));
    fireEvent.click(responsibilitiesBank.getByRole('button', { name: /A.*Maintain trail signage/i }));
    // Option A is now marked used/disabled when allowReuse=false
    expect(responsibilitiesBank.getByRole('button', { name: /A.*Maintain trail signage/i })).toBeDisabled();

    fireEvent.click(screen.getByLabelText(/Question 19 River Watch slot/i));
    fireEvent.click(screen.getByRole('button', { name: /D.*Test river water quality/i }));
    fireEvent.click(screen.getByLabelText(/Question 20 Heritage Guides slot/i));
    fireEvent.click(screen.getByRole('button', { name: /C.*Lead weekend school tours/i }));

    // ── PART 3 (Q21-30): flowchart-text, flowchart-list, summary-list, sentence-completion ──
    fireEvent.click(screen.getByTestId('lisv2-part-tab-3'));
    fireEvent.change(screen.getByLabelText('Question 21'), { target: { value: 'digital sensors' } });
    fireEvent.change(screen.getByLabelText('Question 22'), { target: { value: 'shared database' } });

    fireEvent.click(screen.getByLabelText(/Question 23 slot/i));
    fireEvent.click(screen.getByRole('button', { name: /A.*Remove incomplete survey responses/i }));
    fireEvent.click(screen.getByLabelText(/Question 24 slot/i));
    fireEvent.click(screen.getByRole('button', { name: /B.*Cross-check coastal weather logs/i }));
    fireEvent.click(screen.getByLabelText(/Question 25 slot/i));
    fireEvent.click(screen.getByRole('button', { name: /D.*Draft visual comparison charts/i }));

    fireEvent.click(screen.getByLabelText(/Question 26 slot/i));
    fireEvent.click(screen.getByRole('button', { name: /B.*sample bias/i }));
    fireEvent.click(screen.getByLabelText(/Question 27 slot/i));
    fireEvent.click(screen.getByRole('button', { name: /C.*coastal erosion/i }));
    fireEvent.click(screen.getByLabelText(/Question 28 slot/i));
    fireEvent.click(screen.getByRole('button', { name: /F.*peer feedback/i }));

    fireEvent.change(screen.getByLabelText('Question 29'), { target: { value: 'Friday' } });
    fireEvent.change(screen.getByLabelText('Question 30'), { target: { value: '15' } });

    // ── PART 4 (Q31-40): note-completion, summary-completion-text ──
    fireEvent.click(screen.getByTestId('lisv2-part-tab-4'));
    fireEvent.change(screen.getByLabelText('Question 31'), { target: { value: 'asphalt' } });
    fireEvent.change(screen.getByLabelText('Question 32'), { target: { value: 'airflow' } });
    fireEvent.change(screen.getByLabelText('Question 33'), { target: { value: 'trees' } });
    fireEvent.change(screen.getByLabelText('Question 34'), { target: { value: 'roof' } });
    fireEvent.change(screen.getByLabelText('Question 35'), { target: { value: 'concrete' } });
    fireEvent.change(screen.getByLabelText('Question 36'), { target: { value: 'thermal' } });
    fireEvent.change(screen.getByLabelText('Question 37'), { target: { value: '1,200' } });
    fireEvent.change(screen.getByLabelText('Question 38'), { target: { value: '3.5' } });
    fireEvent.change(screen.getByLabelText('Question 39'), { target: { value: 'drainage' } });
    fireEvent.change(screen.getByLabelText('Question 40'), { target: { value: 'the hospitals' } });

    // Submit and grade via dedicated LisV2 grader
    fireEvent.click(screen.getByRole('button', { name: 'Finish test' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm submit' }));

    const graded = gradeListeningV2Submission(fixture, submittedAnswers);
    expect(graded.totalQuestions).toBe(40);
    expect(graded.correctCount).toBe(40);
    expect(graded.bandScore).toBe(9.0);
  });

  it('renders a form-completion blank placed in row.label as a real answer input and grades it', () => {
    const base = createCanonical40QuestionListeningV2Document();
    const form = base.taskGroups['g1-form']!;
    if (form.taskType !== 'form-completion') throw new Error('Expected form-completion');
    // Move Q1 from Column 2 (`template`) into Column 1 (`label`)
    const fixture: ListeningV2Document = {
      ...base,
      taskGroups: {
        ...base.taskGroups,
        'g1-form': {
          ...form,
          rows: form.rows.map((row) =>
            row.rowId === 'r1'
              ? { ...row, label: 'Surname {{i1}} (applicant)', template: 'as shown on passport' }
              : row,
          ),
        },
      },
    };
    const projection = buildListeningV2StudentProjection(fixture);
    let submittedAnswers: ListeningV2RawAnswers = {};

    const { container } = render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="solo"
        audioPolicy={STRICT_POLICY}
        skipSoundCheck
        onSubmit={({ answers }) => {
          submittedAnswers = answers;
        }}
      />,
    );

    // The label column hosts a real text input for Q1, surrounded by its plain label text (no hardcoded <strong> wrapper)
    const q1Input = screen.getByLabelText('Question 1') as HTMLInputElement;
    expect(q1Input.tagName).toBe('INPUT');
    expect(q1Input.closest('strong')).toBeNull();
    const labelCell = q1Input.closest('.lisv2-form-label');
    expect(labelCell).not.toBeNull();
    const q1Row = q1Input.closest('.lisv2-form-row') as HTMLElement;
    expect(labelCell!.textContent).toContain('Surname');
    expect(labelCell!.textContent).toContain('(applicant)');
    expect(q1Row.textContent).toContain('as shown on passport');
    expect(within(q1Row).getAllByRole('textbox')).toHaveLength(1);
    expect(container.textContent).not.toMatch(/\{\{[^}]+\}\}/);

    // Plain labels keep rendering neutrally beside a Column 2 input
    const q2Input = screen.getByLabelText('Question 2');
    expect(q2Input.closest('strong')).toBeNull();
    expect(q2Input.closest('.lisv2-form-row')!.querySelector('.lisv2-form-label')!.textContent).toBe('Street address');
    expect(q2Input.closest('.lisv2-form-row')!.querySelector('strong')).toBeNull();

    fireEvent.change(q1Input, { target: { value: 'Harrison' } });
    fireEvent.change(q2Input, { target: { value: '48' } });
    fireEvent.click(screen.getByRole('button', { name: 'Finish test' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm submit' }));

    expect(submittedAnswers.i1).toBe('Harrison');
    const graded = gradeListeningV2Submission(fixture, submittedAnswers);
    const byId = Object.fromEntries(graded.items.map((item) => [item.interactionId, item]));
    expect(byId.i1!.isCorrect).toBe(true);
    expect(byId.i1!.displayRange).toBe('1');
    expect(byId.i2!.isCorrect).toBe(true);
    expect(graded.correctCount).toBe(2);
  });

  it('supports visual-labelling split-matrix & text-entry and matching radio-matrix with allowReuse=true', () => {
    const base = createCanonical40QuestionListeningV2Document();
    const visual = base.taskGroups['g2-visual']!;
    const matching = base.taskGroups['g2-matching']!;
    if (visual.taskType !== 'visual-labelling' || matching.taskType !== 'matching') {
      throw new Error('Expected visual-labelling & matching groups');
    }

    // 1. Test split-matrix + matching radio-matrix with allowReuse=true
    const matrixDoc: ListeningV2Document = {
      ...base,
      taskGroups: {
        ...base.taskGroups,
        'g2-visual': { ...visual, presentation: 'split-matrix' },
        'g2-matching': { ...matching, layout: 'radio-matrix', allowReuse: true },
      },
    };
    const onAnswers = vi.fn();
    const { unmount } = render(
      <ListeningV2RuntimeShell
        projection={buildListeningV2StudentProjection(matrixDoc)}
        deliveryMode="preview"
        audioPolicy={STRICT_POLICY}
        skipSoundCheck
        onAnswersChange={onAnswers}
        onSubmit={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('lisv2-part-tab-2'));
    fireEvent.click(screen.getByLabelText('Question 15 Visitor Centre: A'));
    // allowReuse=true lets both Q18 and Q19 select A in radio-matrix
    fireEvent.click(screen.getByLabelText(/Question 18 Green Team: A/i));
    fireEvent.click(screen.getByLabelText(/Question 19 River Watch: A/i));

    const latest = onAnswers.mock.calls.at(-1)![0] as ListeningV2RawAnswers;
    expect(latest.i15).toBe('A');
    expect(latest.i18).toBe('A');
    expect(latest.i19).toBe('A');
    unmount();

    // 2. Test visual-labelling text-entry presentation
    const textVisDoc: ListeningV2Document = {
      ...base,
      taskGroups: {
        ...base.taskGroups,
        'g2-visual': { ...visual, presentation: 'text-entry' },
      },
    };
    render(
      <ListeningV2RuntimeShell
        projection={buildListeningV2StudentProjection(textVisDoc)}
        deliveryMode="preview"
        audioPolicy={STRICT_POLICY}
        skipSoundCheck
        onAnswersChange={onAnswers}
        onSubmit={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('lisv2-part-tab-2'));
    fireEvent.change(screen.getByLabelText('Question 15 Visitor Centre'), {
      target: { value: 'North Gate' },
    });
    expect((onAnswers.mock.calls.at(-1)![0] as ListeningV2RawAnswers).i15).toBe('North Gate');
  });

  it('preserves commas inside multi-slot short-answer string[] without splitting', () => {
    const projection = buildListeningV2StudentProjection(
      createCanonical40QuestionListeningV2Document(),
    );
    const onAnswers = vi.fn();

    render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="solo"
        audioPolicy={STRICT_POLICY}
        skipSoundCheck
        onAnswersChange={onAnswers}
        onSubmit={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Question 9'), { target: { value: '1,500' } });
    fireEvent.change(screen.getByLabelText('Question 10'), { target: { value: 'water bottle' } });

    const latest = onAnswers.mock.calls.at(-1)![0] as ListeningV2RawAnswers;
    expect(latest['i9-10']).toEqual(['1,500', 'water bottle']);
  });

  it('does not erase a filled desktop option slot on click, clears via explicit button or Backspace, and moves allowReuse=false matrix options without deadlock', () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const onAnswers = vi.fn();

    const { unmount } = render(
      <ListeningV2RuntimeShell
        projection={buildListeningV2StudentProjection(doc)}
        deliveryMode="solo"
        audioPolicy={STRICT_POLICY}
        skipSoundCheck
        onAnswersChange={onAnswers}
        onSubmit={vi.fn()}
      />,
    );

    // Part 2 drag-bank matching (Q18): assign A, then click filled slot again -> must NOT erase
    fireEvent.click(screen.getByTestId('lisv2-part-tab-2'));
    const q18Slot = screen.getByLabelText(/Question 18 Green Team slot/i);
    fireEvent.click(q18Slot);
    fireEvent.click(screen.getByRole('button', { name: /A.*Maintain trail signage/i }));
    expect((onAnswers.mock.calls.at(-1)![0] as ListeningV2RawAnswers).i18).toBe('A');

    // Re-click filled slot on desktop -> value stays 'A'
    fireEvent.click(screen.getByLabelText(/Question 18 Green Team slot/i));
    expect((onAnswers.mock.calls.at(-1)![0] as ListeningV2RawAnswers).i18).toBe('A');

    // Explicit clear button clears Q18
    fireEvent.click(screen.getByLabelText('Clear Question 18'));
    expect((onAnswers.mock.calls.at(-1)![0] as ListeningV2RawAnswers).i18).toBe('');

    // Re-assign A then clear with Backspace
    fireEvent.click(screen.getByLabelText(/Question 18 Green Team slot/i));
    fireEvent.click(screen.getByRole('button', { name: /A.*Maintain trail signage/i }));
    fireEvent.keyDown(screen.getByLabelText(/Question 18 Green Team slot/i), { key: 'Backspace' });
    expect((onAnswers.mock.calls.at(-1)![0] as ListeningV2RawAnswers).i18).toBe('');
    unmount();

    // allowReuse=false in radio-matrix & split-matrix: moving A from Q18 -> Q19 works without deadlock & announces move
    const visual = doc.taskGroups['g2-visual'];
    const matching = doc.taskGroups['g2-matching'];
    if (visual.taskType !== 'visual-labelling' || matching.taskType !== 'matching') {
      throw new Error('Expected visual-labelling & matching groups');
    }

    const matrixDoc = {
      ...doc,
      taskGroups: {
        ...doc.taskGroups,
        'g2-visual': { ...visual, presentation: 'split-matrix' as const, allowReuse: false },
        'g2-matching': { ...matching, layout: 'radio-matrix' as const, allowReuse: false },
      },
    };
    const onMatrixAnswers = vi.fn();
    render(
      <ListeningV2RuntimeShell
        projection={buildListeningV2StudentProjection(matrixDoc)}
        deliveryMode="solo"
        audioPolicy={STRICT_POLICY}
        skipSoundCheck
        onAnswersChange={onMatrixAnswers}
        onSubmit={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('lisv2-part-tab-2'));
    const q18RadioA = screen.getByLabelText(/Question 18 Green Team: A/i);
    const q19RadioA = screen.getByLabelText(/Question 19 River Watch: A/i);

    fireEvent.click(q18RadioA);
    expect(q19RadioA).not.toBeDisabled();

    // Clicking Q19:A moves A atomically from Q18 to Q19 and emits polite live announcement
    fireEvent.click(q19RadioA);
    const latestMatrix = onMatrixAnswers.mock.calls.at(-1)![0] as ListeningV2RawAnswers;
    expect(latestMatrix.i18).toBe('');
    expect(latestMatrix.i19).toBe('A');
    expect(screen.getByText('Moved A from Question 18 to Question 19')).toBeInTheDocument();

    // Same non-deadlocking move in visual-labelling split-matrix (Q15 -> Q16)
    fireEvent.click(screen.getByLabelText('Question 15 Visitor Centre: A'));
    const q16RadioA = screen.getByLabelText('Question 16 Bird Hide: A');
    expect(q16RadioA).not.toBeDisabled();
    fireEvent.click(q16RadioA);
    const latestVis = onMatrixAnswers.mock.calls.at(-1)![0] as ListeningV2RawAnswers;
    expect(latestVis.i15).toBe('');
    expect(latestVis.i16).toBe('A');
    expect(screen.getByText('Moved A from Question 15 to Question 16')).toBeInTheDocument();
  });

  it('renders note-completion heading hierarchy, rich inline formatting, alignment, and XSS-safe text in runtime', () => {
    const base = createCanonical40QuestionListeningV2Document();
    const noteGroup = Object.values(base.taskGroups).find((g) => g.taskType === 'note-completion');
    if (!noteGroup || noteGroup.taskType !== 'note-completion') throw new Error('Expected note-completion');
    const firstBlankId = noteGroup.interactionIds[0]!;
    const styledDoc: ListeningV2Document = {
      ...base,
      taskGroups: {
        ...base.taskGroups,
        [noteGroup.taskGroupId]: {
          ...noteGroup,
          notesTitle: '<p data-align="center"><span data-fs="xl"><strong>Marine renewable energy</strong></span></p>',
          blocks: [
            {
              blockId: 'nb1',
              kind: 'heading',
              indent: 0,
              template: '<u>Wave energy</u>',
            },
            {
              blockId: 'nb2',
              kind: 'subheading',
              indent: 1,
              template: '<em>Problems:</em>',
            },
            {
              blockId: 'nb3',
              kind: 'bullet',
              indent: 1,
              template: `<p data-align="right"><strong>Advantage:</strong> <s>old</s> <span data-fs="lg">waves</span> {{${firstBlankId}}} <script>alert(1)</script></p>`,
            },
          ],
          interactionIds: [firstBlankId],
        },
      },
    };

    const { container } = render(
      <ListeningV2RuntimeShell
        projection={buildListeningV2StudentProjection(styledDoc)}
        deliveryMode="solo"
        audioPolicy={STRICT_POLICY}
        skipSoundCheck
        onSubmit={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('lisv2-part-tab-4'));
    const noteSection = container.querySelector('[data-task-type="note-completion"]') as HTMLElement;
    expect(noteSection).not.toBeNull();

    // Title, heading, subheading, and bullet classes are explicitly applied (never flattened by CSS reset)
    const titleEl = noteSection.querySelector('h3.lisv2-completion-title')!;
    expect(titleEl).not.toBeNull();
    expect(titleEl.querySelector('.lisv2-rt-align-center')).not.toBeNull();
    expect(titleEl.querySelector('.lisv2-rt-fs-xl strong')?.textContent).toBe('Marine renewable energy');

    const headingEl = noteSection.querySelector('h4.lisv2-note-heading')!;
    expect(headingEl.querySelector('u')?.textContent).toBe('Wave energy');

    const subheadingEl = noteSection.querySelector('h5.lisv2-note-subheading')!;
    expect(subheadingEl.querySelector('em')?.textContent).toBe('Problems:');

    const bulletEl = noteSection.querySelector('.lisv2-note-bullet')!;
    expect(bulletEl.querySelector('.lisv2-rt-align-right')).not.toBeNull();
    expect(bulletEl.querySelector('strong')?.textContent).toBe('Advantage:');
    expect(bulletEl.querySelector('s')?.textContent).toBe('old');
    expect(bulletEl.querySelector('.lisv2-rt-fs-lg')?.textContent).toBe('waves');

    // Unsafe script tag is rendered purely as inert text, never as a DOM <script> element
    expect(noteSection.querySelector('script')).toBeNull();
    expect(bulletEl.textContent).toContain('<script>alert(1)</script>');
  });

  it('highlights exactly the selected characters across inline marks and aligned summary paragraphs', () => {
    const base = createCanonical40QuestionListeningV2Document();
    const group = Object.values(base.taskGroups).find((entry) => entry.taskType === 'summary-completion-text');
    if (!group) throw new Error('Expected a summary completion group');
    const doc: ListeningV2Document = {
      ...base,
      taskGroups: {
        ...base.taskGroups,
        [group.taskGroupId]: {
          ...group,
          paragraphs: [
            '<p data-align="right">repeat <strong>repeat</strong> <em>italic</em> plain</p>'
              + '<p data-align="center">other <u>underlined</u> text</p>',
          ],
        },
      },
    };
    const part = doc.parts.find((entry) => entry.partId === group.partId)!;
    const { container } = render(
      <ListeningV2RuntimeShell
        projection={buildListeningV2StudentProjection(doc)}
        deliveryMode="solo"
        audioPolicy={STRICT_POLICY}
        initialPartNumber={part.partNumber}
        skipSoundCheck
        onSubmit={vi.fn()}
      />,
    );
    const summary = container.querySelector('[data-task-type="summary-completion-text"]')!;
    const range = document.createRange();
    range.setStart(summary.querySelector('.lisv2-rt-align-right strong')!.firstChild!, 2);
    range.setEnd(summary.querySelector('.lisv2-rt-align-center u')!.firstChild!, 5);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);

    fireEvent.mouseUp(screen.getByTestId('lisv2-question-paper'));
    fireEvent.click(screen.getByRole('button', { name: /^highlight$/i }));

    expect(Array.from(summary.querySelectorAll('mark'), (mark) => mark.textContent).join('')).toBe('peat italic plainother under');
    expect(summary.querySelector('strong mark')?.textContent).toBe('peat');
    expect(summary.querySelector('em mark')?.textContent).toBe('italic');
    expect(summary.querySelector('u mark')?.textContent).toBe('under');
  });

  it('renders every column in the stacked visual and matching matrices, including the last answer choices', () => {
    const base = createCanonical40QuestionListeningV2Document();
    const visual = base.taskGroups['g2-visual']!;
    const matching = base.taskGroups['g2-matching']!;
    if (visual.taskType !== 'visual-labelling' || matching.taskType !== 'matching') {
      throw new Error('Expected visual-labelling & matching groups');
    }

    const nineLetters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'];
    const matchingLabels = [...nineLetters, 'J'];
    const wideVisualDoc: ListeningV2Document = {
      ...base,
      optionSets: {
        ...base.optionSets,
        [visual.optionSetId!]: {
          optionSetId: visual.optionSetId!,
          title: 'Map Labels A–I',
          items: nineLetters.map((label) => ({ label, text: `Location ${label}` })),
        },
        [matching.optionSetId]: {
          optionSetId: matching.optionSetId,
          title: 'Matching options',
          items: matchingLabels.map((label) => ({ label, text: `Option ${label}` })),
        },
      },
      taskGroups: {
        ...base.taskGroups,
        'g2-visual': { ...visual, presentation: 'split-matrix', allowReuse: false },
        'g2-matching': { ...matching, layout: 'radio-matrix', allowReuse: true },
      },
    };

    const { container } = render(
      <ListeningV2RuntimeShell
        projection={buildListeningV2StudentProjection(wideVisualDoc)}
        deliveryMode="preview"
        audioPolicy={STRICT_POLICY}
        skipSoundCheck
        onSubmit={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('lisv2-part-tab-2'));

    const visualSection = container.querySelector('[data-task-type="visual-labelling"]') as HTMLElement;
    expect(visualSection).not.toBeNull();
    // Must use stacked full-width matrix layout instead of cramped side-by-side .lisv2-split
    expect(visualSection.querySelector('.lisv2-split')).toBeNull();
    expect(visualSection.querySelector('.lisv2-visual-matrix-layout[data-layout="stacked-matrix"]')).not.toBeNull();

    const visualTable = within(visualSection).getByRole('table');
    expect(visualTable).toHaveClass('lisv2-matrix-table');
    expect(within(visualTable).getByRole('columnheader', { name: 'A' })).toHaveStyle({ fontWeight: '700' });
    const colHeaders = Array.from(visualTable.querySelectorAll('thead th[scope="col"]'), (th) => th.textContent?.trim());
    expect(colHeaders).toEqual(['Location', ...nineLetters]);
    expect(visualTable.querySelectorAll('tbody th[scope="row"]').length).toBe(visual.items.length);
    const finalVisualChoice = within(visualTable).getByRole('radio', { name: 'Question 15 Visitor Centre: I' });
    expect(finalVisualChoice).toHaveAttribute('aria-description', 'Location I');
    fireEvent.click(finalVisualChoice);
    expect(finalVisualChoice).toBeChecked();

    // Matching radio-matrix also uses the full-width compact matrix layout & semantic headers
    const matchingSection = container.querySelector('[data-task-type="matching"]') as HTMLElement;
    expect(matchingSection.querySelector('.lisv2-matching-matrix-layout[data-layout="radio-matrix"]')).not.toBeNull();
    const matchingTable = within(matchingSection).getByRole('table');
    expect(matchingTable).toHaveClass('lisv2-matrix-table');
    expect(within(matchingTable).getByRole('columnheader', { name: 'A' })).toHaveStyle({ fontWeight: '700' });
    expect(within(matchingTable).getAllByRole('columnheader').map((header) => header.textContent?.trim()))
      .toEqual(['Item', ...matchingLabels]);
    expect(matchingTable.querySelectorAll('tbody th[scope="row"]').length).toBe(matching.items.length);
    const finalMatchingChoice = within(matchingTable).getByRole('radio', { name: /Question 18 .*: J Option J/ });
    fireEvent.click(finalMatchingChoice);
    expect(finalMatchingChoice).toBeChecked();
  });

  it('renders unformatted completion fields neutrally and applies explicit rich formatting markers when authored', () => {
    const base = createCanonical40QuestionListeningV2Document();
    const form = base.taskGroups['g1-form']!;
    if (form.taskType !== 'form-completion') throw new Error('Expected form-completion');
    const fixture: ListeningV2Document = {
      ...base,
      taskGroups: {
        ...base.taskGroups,
        'g1-form': {
          ...form,
          exampleRow: { label: 'Example label', value: 'Example value' },
          formTitle: '<p data-align="center"><span data-fs="xl"><strong>Oakwood Form</strong></span></p>',
          rows: form.rows.map((row) =>
            row.rowId === 'r1'
              ? {
                  ...row,
                  label: '<strong>Applicant</strong> <em>surname</em>',
                  template: '<u>Full</u> <s>old</s> <span data-fs="sm">note</span> {{i1}}',
                }
              : row,
          ),
        },
      },
    };
    const projection = buildListeningV2StudentProjection(fixture);
    const { container } = render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="solo"
        audioPolicy={STRICT_POLICY}
        skipSoundCheck
        onSubmit={vi.fn()}
      />,
    );

    const formCard = container.querySelector('.lisv2-form-card') as HTMLElement;
    expect(formCard.querySelector('.lisv2-rt-align-center')).not.toBeNull();
    expect(formCard.querySelector('.lisv2-rt-fs-xl')).not.toBeNull();
    expect(formCard.querySelector('.lisv2-form-title strong')?.textContent).toBe('Oakwood Form');
    const exampleLabel = within(formCard).getByText('Example label');
    expect(exampleLabel).toHaveClass('lisv2-form-label');
    expect(exampleLabel).toHaveStyle({ fontWeight: '400' });
    expect(screen.getAllByRole('columnheader')[0]).toHaveStyle({ fontWeight: '400' });

    // Row 1 has explicit author formatting
    const rows = Array.from(formCard.querySelectorAll('.lisv2-form-row:not([data-example-row="true"])'));
    expect(rows[0]!.querySelector('.lisv2-form-label strong')?.textContent).toBe('Applicant');
    expect(rows[0]!.querySelector('.lisv2-form-label em')?.textContent).toBe('surname');
    expect(rows[0]!.querySelector('u')?.textContent).toBe('Full');
    expect(rows[0]!.querySelector('s')?.textContent).toBe('old');
    expect(rows[0]!.querySelector('.lisv2-rt-fs-sm')?.textContent).toBe('note');

    // Row 2 has NO author formatting -> rendered neutrally with no hardcoded <strong>
    expect(rows[1]!.querySelector('.lisv2-form-label strong')).toBeNull();
    expect(rows[1]!.querySelector('.lisv2-form-label')?.textContent).toBe('Street address');
  });
});
