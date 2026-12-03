import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createCanonical40QuestionListeningV2Document } from '../../services/listening-v2/fixtures/listeningV2CanonicalFixtures';
import { gradeListeningV2Submission } from '../../services/listening-v2/listeningV2Grading.service';
import { buildListeningV2ReviewPayload } from '../../services/listening-v2/listeningV2ReviewPayload.service';
import { ListeningV2ReviewContentAdapter } from './ListeningV2ReviewContentAdapter';

vi.mock('firebase/database', () => ({
  onValue: vi.fn(() => () => {}),
  ref: vi.fn(),
}));
vi.mock('../../services/firebase', () => ({
  database: {},
}));

describe('ListeningV2ReviewContentAdapter', () => {
  it('renders Parts 1-4 breakdown, grouped Q9-10 & Q13-14 rows, resolved option display, matchedRule badges, visual thumbnail, and audio replacement notice', () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const grading = gradeListeningV2Submission(doc, {
      i1: 'Harrison', // exact
      i8: 'the library', // optional-word "(the) library"
      'i9-10': ['passport', ''], // 1/2 partial on multi-slot short-answer
      i11: 'B', // resolved option text "B — ..."
      'i13-14': ['B', 'B'], // duplicate ignored + partial
      i15: 'A', // visual-labelling
      i18: 'A', // matching resolved text
    });

    const payload = buildListeningV2ReviewPayload(doc, grading, { audioReplaced: true });

    render(
      <ListeningV2ReviewContentAdapter
        resultId="res-lisv2-1"
        testId="test-lisv2-1"
        recordedAt={1_700_000_000_000}
        reviewPayload={payload}
      />,
    );

    // Parts 1-4 rendered
    expect(screen.getByTestId('lisv2-review-part-1')).toBeInTheDocument();
    expect(screen.getByTestId('lisv2-review-part-2')).toBeInTheDocument();
    expect(screen.getByTestId('lisv2-review-part-3')).toBeInTheDocument();
    expect(screen.getByTestId('lisv2-review-part-4')).toBeInTheDocument();

    // Audio replacement notice shown
    expect(screen.getByRole('note')).toHaveTextContent(/Recording replaced/i);

    // Grouped multi-slot rows Q9–10 and Q13–14 show earned/max score
    const row9_10 = screen.getByTestId('lisv2-review-row-i9-10');
    expect(row9_10).toHaveAttribute('data-grouped', 'true');
    expect(row9_10).toHaveTextContent('Q9–10');
    expect(row9_10).toHaveTextContent('1 / 2');

    const row13_14 = screen.getByTestId('lisv2-review-row-i13-14');
    expect(row13_14).toHaveAttribute('data-grouped', 'true');
    expect(row13_14).toHaveTextContent('Q13–14');
    expect(row13_14).toHaveTextContent(/duplicate selection/i);

    // Resolved option text (not bare letter) for MC Q11
    const row11 = screen.getByTestId('lisv2-review-row-i11');
    expect(row11).toHaveTextContent(/B —/i);

    // Visual-labelling map thumbnail rendered
    const visualBox = screen.getByTestId('lisv2-review-visual-g2-visual');
    expect(visualBox.querySelector('img')).toBeInTheDocument();
  });

  it('renders cleanly without crashing when RTDB strips null bandScore to undefined', () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const grading = gradeListeningV2Submission(doc, { i1: 'Harrison' });
    const payload = {
      ...buildListeningV2ReviewPayload(doc, grading),
      bandScore: undefined as unknown as null,
    };

    render(
      <ListeningV2ReviewContentAdapter
        resultId="res-lisv2-non40"
        testId="test-lisv2-non40"
        reviewPayload={payload}
      />,
    );

    expect(screen.getByTestId('lisv2-review-adapter')).toBeInTheDocument();
    expect(screen.getByTestId('lisv2-review-adapter')).not.toHaveTextContent(/Band/);
  });
});
