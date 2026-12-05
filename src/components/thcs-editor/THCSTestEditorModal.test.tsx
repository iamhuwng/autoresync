import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '@testing-library/jest-dom';
import type { THCSTest } from '../../types/thcs-test.types';
import THCSTestEditorModal from './THCSTestEditorModal';

const {
    mockAuthState,
    mockNavigateTo,
    mockUpdateThcsTestInFirebase,
    mockPropagateTestMetadataToHomework,
    mockToastSuccess,
    mockToastError,
    mockToastWarning,
    mockPreviewProps,
} = vi.hoisted(() => ({
    mockAuthState: {
        user: { uid: 'teacher-1' } as { uid: string } | null,
        isAdmin: false,
    },
    mockNavigateTo: vi.fn(),
    mockUpdateThcsTestInFirebase: vi.fn(),
    mockPropagateTestMetadataToHomework: vi.fn(),
    mockToastSuccess: vi.fn(),
    mockToastError: vi.fn(),
    mockToastWarning: vi.fn(),
    mockPreviewProps: { lastProps: null as Record<string, unknown> | null },
}));

vi.mock('../../hooks/useAuth', () => ({
    useAuth: () => mockAuthState,
}));

vi.mock('../../contexts/AuthContext', () => ({
    useAuth: () => ({ ...mockAuthState, profile: null }),
}));

vi.mock('../../hooks/useNavigation', () => ({
    useNavigation: () => ({ navigateTo: mockNavigateTo }),
}));

vi.mock('../../hooks/useFeatureTracking', () => ({
    useFeatureTracking: () => ({ trackAction: vi.fn() }),
}));

vi.mock('../../services/thcsTestStorage', () => ({
    updateThcsTestInFirebase: (...args: unknown[]) => mockUpdateThcsTestInFirebase(...args),
}));

vi.mock('../../services/homeworkManager', () => ({
    propagateTestMetadataToHomework: (...args: unknown[]) => mockPropagateTestMetadataToHomework(...args),
}));

vi.mock('../modern/ToastNotification', () => ({
    toast: {
        success: (...args: unknown[]) => mockToastSuccess(...args),
        error: (...args: unknown[]) => mockToastError(...args),
        warning: (...args: unknown[]) => mockToastWarning(...args),
    },
    useDialogToastTarget: vi.fn(),
}));

vi.mock('./THCSPreviewOverlay', () => ({
    THCSPreviewOverlay: (props: { onClose: () => void; audioLimitationNote?: string }) => {
        mockPreviewProps.lastProps = props as unknown as Record<string, unknown>;
        return (
            <div data-testid="thcs-preview-overlay">
                {props.audioLimitationNote && <span>{props.audioLimitationNote}</span>}
                <button type="button" onClick={props.onClose}>Close Preview</button>
            </div>
        );
    },
}));

vi.mock('./THCSBulkPasteModal', () => ({ THCSBulkPasteModal: () => null }));
vi.mock('./THCSTemplatePicker', () => ({ THCSTemplatePicker: () => null }));

const makeTest = (overrides: Record<string, unknown> = {}): THCSTest => ({
    id: 'thcs-test-1',
    testType: 'THCS-THPT',
    ownerId: 'teacher-1',
    createdBy: 'teacher-1',
    isPublic: false,
    isComplete: true,
    createdAt: Date.now() - 86400_000,
    updatedAt: Date.now(),
    questionCount: 2,
    totalPoints: 2,
    metadata: {
        title: 'Midterm English 9',
        duration: 45,
        gradeLevel: 9,
        examType: 'giữa kì',
    },
    sections: [
        {
            id: 'sec-1',
            name: 'Grammar & Vocabulary',
            order: 0,
            totalPoints: 2,
            pointMode: 'auto',
            instructionText: 'Choose the best answer.',
            isCustomInstruction: false,
            layout: 'single-column',
            questions: [
                {
                    id: 'q-1',
                    questionNumber: 1,
                    type: 'mcq-grammar',
                    intent: 'mcq-grammar',
                    questionText: 'She ___ to school every day.',
                    options: ['go', 'goes', 'going', 'gone'],
                    correctAnswer: 'B',
                },
                {
                    id: 'q-2',
                    questionNumber: 2,
                    type: 'mcq-grammar',
                    intent: 'mcq-grammar',
                    questionText: 'They ___ playing football now.',
                    options: ['is', 'are', 'was', 'be'],
                    correctAnswer: 'B',
                },
            ],
        },
    ],
    ...overrides,
} as THCSTest);

const renderModal = (test: THCSTest, props: Partial<{ show: boolean; handleClose: () => void }> = {}) => {
    const handleClose = props.handleClose ?? vi.fn();
    return {
        handleClose,
        ...render(
            <MemoryRouter>
                <THCSTestEditorModal
                    test={test}
                    show={props.show ?? true}
                    handleClose={handleClose}
                />
            </MemoryRouter>,
        ),
    };
};

beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.user = { uid: 'teacher-1' };
    mockAuthState.isAdmin = false;
    mockPreviewProps.lastProps = null;
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () {
        this.open = false;
        this.dispatchEvent(new Event('close'));
    };
});

afterEach(() => {
    cleanup();
});

describe('THCSTestEditorModal', () => {
    it('renders the 3 honest tabs, saves edits, and propagates renamed title to homework', async () => {
        mockUpdateThcsTestInFirebase.mockResolvedValueOnce({ success: true });
        const { handleClose } = renderModal(makeTest());

        expect(screen.getByRole('tab', { name: /Build Test/i })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByRole('tab', { name: /Answer Key/i })).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: /Settings & Metadata/i })).toBeInTheDocument();
        expect(screen.queryByRole('tab', { name: /History/i })).not.toBeInTheDocument();

        const titleInput = screen.getByRole('textbox', { name: 'Test title' });
        fireEvent.change(titleInput, { target: { value: 'Final English 9' } });

        fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

        await waitFor(() => expect(mockUpdateThcsTestInFirebase).toHaveBeenCalledTimes(1));
        expect(mockUpdateThcsTestInFirebase).toHaveBeenCalledWith(
            'thcs-test-1',
            expect.objectContaining({
                metadata: expect.objectContaining({ title: 'Final English 9' }),
                questionCount: 2,
                totalPoints: 2,
            }),
        );
        expect(mockToastSuccess).toHaveBeenCalledWith('Saved test changes.');
        expect(mockPropagateTestMetadataToHomework).toHaveBeenCalledWith('thcs-test-1', {
            materialTitle: 'Final English 9',
        });
        expect(handleClose).toHaveBeenCalledOnce();
    });

    it('keeps local edits open and announces error toast when save fails', async () => {
        mockUpdateThcsTestInFirebase.mockResolvedValueOnce({ success: false, error: 'Permission denied' });
        const { handleClose } = renderModal(makeTest());

        fireEvent.change(screen.getByRole('textbox', { name: 'Test title' }), {
            target: { value: 'Unsaved Renamed Test' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

        await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('Failed to save: Permission denied'));
        expect(handleClose).not.toHaveBeenCalled();
        expect(screen.getByRole('textbox', { name: 'Test title' })).toHaveValue('Unsaved Renamed Test');
    });

    it('locks protected audio tests into read-only mode with Open in THCS Studio handoff', () => {
        const audioTest = makeTest({
            externalAudioVersionId: 'audio-ver-1',
            sourceDraftId: 'draft-audio-42',
        });
        const { handleClose } = renderModal(audioTest);

        expect(screen.getByText(/protected audio recordings/i)).toBeInTheDocument();
        expect(screen.getByRole('textbox', { name: 'Test title' })).toBeDisabled();
        expect(screen.queryByRole('button', { name: 'Save Changes' })).not.toBeInTheDocument();

        // Preview passes explicit audioLimitationNote for published audio tests
        fireEvent.click(screen.getByRole('button', { name: /Preview/i }));
        expect(screen.getByTestId('thcs-preview-overlay')).toHaveTextContent(
            /Audio recordings are verified inside THCS Studio/i,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Close Preview' }));

        // Open in THCS Studio closes modal and navigates via centralized route
        fireEvent.click(screen.getByRole('button', { name: /Open in THCS Studio/i }));
        expect(handleClose).toHaveBeenCalledOnce();
        expect(mockNavigateTo).toHaveBeenCalledWith(
            'TEACHER_THCS_EDIT',
            { draftId: 'draft-audio-42' },
            { reason: 'thcs_locked_test_studio_handoff' },
        );
    });

    it('locks frozen test versions into read-only mode even for admins', () => {
        mockAuthState.isAdmin = true;
        const frozenTest = makeTest({
            authoringVersioning: { frozen: true },
            sourceDraftId: 'draft-frozen-7',
        });
        renderModal(frozenTest);

        expect(screen.getByText(/version is frozen/i)).toBeInTheDocument();
        expect(screen.getByRole('textbox', { name: 'Test title' })).toBeDisabled();
        expect(screen.queryByRole('button', { name: 'Save Changes' })).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Open in THCS Studio/i })).toBeInTheDocument();
    });

    it('enforces read-only mode for non-owners without showing Save Changes', () => {
        mockAuthState.user = { uid: 'other-teacher' };
        renderModal(makeTest());

        expect(screen.getByText(/you do not own this test/i)).toBeInTheDocument();
        expect(screen.getByRole('textbox', { name: 'Test title' })).toBeDisabled();
        expect(screen.queryByRole('button', { name: 'Save Changes' })).not.toBeInTheDocument();
    });

    it('opens a native discard confirmation dialog when closing with unsaved edits', () => {
        const { handleClose } = renderModal(makeTest());

        // Closing cleanly does not prompt
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(handleClose).toHaveBeenCalledOnce();
        handleClose.mockClear();

        // Make a real change -> closing opens native discard dialog
        fireEvent.change(screen.getByRole('textbox', { name: 'Test title' }), {
            target: { value: 'Edited Title' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(handleClose).not.toHaveBeenCalled();

        const discardDialog = screen.getByRole('dialog', { name: 'Discard unsaved changes?' });
        expect(discardDialog).toHaveAttribute('open');

        fireEvent.click(screen.getByRole('button', { name: 'Keep Editing' }));
        expect(handleClose).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        fireEvent.click(screen.getByRole('button', { name: 'Discard Changes' }));
        expect(handleClose).toHaveBeenCalledOnce();
    });

    it('switches to Answer Key and Settings & Metadata tabs cleanly', () => {
        renderModal(makeTest());

        fireEvent.click(screen.getByRole('tab', { name: /Answer Key/i }));
        expect(screen.getByRole('tab', { name: /Answer Key/i })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByText(/2\/2 answers completed/i)).toBeInTheDocument();

        fireEvent.click(screen.getByRole('tab', { name: /Settings & Metadata/i }));
        expect(screen.getByRole('tab', { name: /Settings & Metadata/i })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByText(/thcs-test-1/)).toBeInTheDocument();
    });

    it('keeps the parent editing modal open when Escape dismisses Preview', () => {
        const { handleClose } = renderModal(makeTest());

        fireEvent.click(screen.getByRole('button', { name: /Preview/i }));
        expect(screen.getByTestId('thcs-preview-overlay')).toBeInTheDocument();

        // Simulate Preview closing right before a native dialog cancel event fires
        fireEvent.click(screen.getByRole('button', { name: 'Close Preview' }));
        const modal = screen.getByRole('dialog', { name: /Edit Midterm English 9/i });
        fireEvent(modal, new Event('cancel', { cancelable: true }));

        expect(handleClose).not.toHaveBeenCalled();
        expect(screen.queryByTestId('thcs-preview-overlay')).not.toBeInTheDocument();
    });

    it('blocks saving after clearing MCQ answer keys while still allowing metadata edits on legacy incomplete tests', async () => {
        renderModal(makeTest());

        fireEvent.click(screen.getByRole('tab', { name: /Answer Key/i }));
        fireEvent.click(screen.getByRole('button', { name: 'Clear MCQ answers' }));

        expect(screen.getByRole('button', { name: 'Save Changes' })).toBeDisabled();
        expect(screen.getByRole('button', { name: /2 questions missing answer keys/i })).toBeInTheDocument();
        expect(mockUpdateThcsTestInFirebase).not.toHaveBeenCalled();
        cleanup();

        // Legacy published test with a pre-existing missing key still allows fixing the title
        mockUpdateThcsTestInFirebase.mockResolvedValueOnce({ success: true });
        const legacyTest = makeTest();
        legacyTest.sections[0]!.questions[0]!.correctAnswer = '' as any;
        const { handleClose } = renderModal(legacyTest);

        fireEvent.change(screen.getByRole('textbox', { name: 'Test title' }), {
            target: { value: 'Fixed Legacy Title' },
        });
        expect(screen.getByRole('button', { name: 'Save Changes' })).toBeEnabled();
        fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
        await waitFor(() => expect(mockUpdateThcsTestInFirebase).toHaveBeenCalledTimes(1));
        expect(handleClose).toHaveBeenCalledOnce();
    });
});
