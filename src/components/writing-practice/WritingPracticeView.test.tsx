import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { IELTSWritingTest } from '../../types/ielts-writing.types';
import WritingPracticeView from './WritingPracticeView';

const { save, warning } = vi.hoisted(() => ({
    save: vi.fn().mockResolvedValue(undefined),
    warning: vi.fn(),
}));

vi.mock('../../services/firebase', () => ({ database: {} }));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'student' } }) }));
vi.mock('../../services/classManager', () => ({ getStudentClasses: async () => [] }));
vi.mock('../../services/homeworkManager', () => ({
    getHomeworkById: async () => ({ antiCheatConfig: { detectCopyPaste: true } }),
}));
vi.mock('../../services/userService', () => ({ getUserById: async () => ({ displayName: 'Teacher' }) }));
vi.mock('../../services/writingSubmissionService', () => ({}));
vi.mock('../../services/homeworkSubmissionService', () => ({}));
vi.mock('../../services/homeworkResultAuthorityClient', () => ({}));
vi.mock('../../services/notificationProducerClient', () => ({}));
vi.mock('../../services/studentResume.service', () => ({}));
vi.mock('../../hooks/useFeatureTracking', () => ({ useFeatureTracking: () => ({ trackAction: vi.fn() }) }));
vi.mock('../modern/ToastNotification', () => ({ toast: { warning } }));
vi.mock('../../services/writingProgress.service', () => ({
    readPendingWritingSubmission: async () => null,
    readWritingProgress: async () => ({ progress: null }),
    writeWritingProgress: save,
}));

const testData: IELTSWritingTest = {
    id: 'writing', testType: 'IELTS', skill: 'Writing',
    metadata: { format: 'task2-only', title: 'Writing', duration: 40 },
    tasks: [{
        taskNumber: 2, taskType: 'opinion', promptText: 'Write an essay about education.',
        recommendedTimeMinutes: 40, wordMinimum: 250, showModelAnswerToStudent: false,
    }],
    createdBy: 'teacher', ownerId: 'teacher', isPublic: true, createdAt: 1, updatedAt: 1,
};

describe('WritingPracticeView paste and IME behavior', () => {
    it.each(['self_study', 'course_material', 'homework'] as const)(
        'retains the full draft and only guards configured Homework in %s', async mode => {
            save.mockClear();
            warning.mockClear();
            const homework = mode === 'homework';
            render(
                <MemoryRouter>
                    <WritingPracticeView
                        materialId={testData.id}
                        testData={testData}
                        homeworkContext={homework ? {
                            homeworkId: 'homework', submissionId: 'attempt', teacherId: 'teacher', timerMinutes: null,
                        } : undefined}
                        practiceContext={homework ? undefined : mode === 'course_material'
                            ? { mode, courseId: 'course', moduleId: 'module' }
                            : { mode }}
                    />
                </MemoryRouter>,
            );
            await waitFor(() => expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled());
            const editor = screen.getByLabelText('Task 2 essay editor');
            const external = 'This is an external clipboard passage. ';
            const allowed = fireEvent.paste(editor, { clipboardData: { getData: () => external } });
            expect(allowed).toBe(!homework);
            expect(fireEvent.drop(editor)).toBe(!homework);
            // jsdom has no native text insertion, so perform the default action only if allowed.
            if (allowed) fireEvent.input(editor, { inputType: 'insertFromPaste', target: { value: external } });
            const first = (allowed ? external : '') + 'Tôi đang học tiếng Việt. ';
            fireEvent.input(editor, { inputType: 'insertText', target: { value: first } });
            expect(editor).toHaveValue(first);
            fireEvent.compositionStart(editor);
            const final = first + 'Đây là đoạn văn thứ hai.';
            fireEvent.input(editor, { inputType: 'insertCompositionText', target: { value: final } });
            fireEvent.compositionEnd(editor);
            expect(editor).toHaveValue(final);
            fireEvent(window, new Event('pagehide'));
            await waitFor(() => expect(save).toHaveBeenLastCalledWith(
                expect.objectContaining({ scopeContext: expect.objectContaining({ mode }) }),
                expect.objectContaining({ essays: { 1: '', 2: final }, pasteAttemptCount: homework ? 2 : undefined }),
            ));
            expect(warning).toHaveBeenCalledTimes(homework ? 2 : 0);
        },
    );
});
