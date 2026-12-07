import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { THCSSection, THCSTestMetadata } from '../../types/thcs-test.types';
import { THCSPreviewOverlay } from './THCSPreviewOverlay';

vi.mock('../../services/thcsAutoMarking.service', () => ({ markThcsTest: vi.fn(), thcsResultToTestMarkingResult: vi.fn() }));
vi.mock('./previewLogCollector', () => ({ plog: vi.fn() }));
vi.mock('../results/SavedSectionAudio', () => ({ SavedSectionAudio: () => null }));
vi.mock('../thcs-student/THCSQuestionRenderer', () => ({ default: () => <div>Structured question renderer</div> }));
vi.mock('../thcs-student/THCSPassagePanel', () => ({ default: () => null }));
afterEach(cleanup);

it('previews preserved source through the student raw text renderer', () => {
    const sections = [{ id: 'raw', name: 'Source', totalPoints: 1, isRawTextFallback: true,
        rawText: 'Reviewed source text', questions: [{ id: 'q', type: 'raw-text-fallback', questionNumber: 1,
            questionText: 'Reviewed source text', correctAnswer: '' }],
    }] as THCSSection[];
    render(<THCSPreviewOverlay sections={sections}
        metadata={{ title: 'Preview', duration: 30, gradeLevel: 8 } as THCSTestMetadata} onClose={vi.fn()} />);
    expect(screen.getByText('Reviewed source text')).toBeVisible();
    expect(screen.queryByText('Structured question renderer')).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Type your answer here...')).toBeDisabled();
});

it('displays explicit audioLimitationNote when previewing published audio tests', () => {
    const sections = [{ id: 's1', name: 'Listening', totalPoints: 1,
        questions: [{ id: 'q1', type: 'mcq-grammar', questionNumber: 1,
            questionText: 'Q1', options: ['A', 'B', 'C', 'D'], correctAnswer: 'A' }],
    }] as THCSSection[];
    render(
        <THCSPreviewOverlay
            sections={sections}
            metadata={{ title: 'Listening Preview', duration: 30, gradeLevel: 9 } as THCSTestMetadata}
            onClose={vi.fn()}
            audioLimitationNote="Audio recordings are verified inside THCS Studio."
        />,
    );
    expect(screen.getByText('Audio recordings are verified inside THCS Studio.')).toBeVisible();
});
