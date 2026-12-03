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
});
