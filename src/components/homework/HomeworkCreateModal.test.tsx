import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HomeworkCreateModal } from './HomeworkCreateModal';
import { createBookRecoveryStore } from './bookRecoveryStore';
import { HomeworkModalShell } from './HomeworkModalShell';
import { createHomework } from '../../services/homeworkManager';
import { createBookHomeworkAssignmentViaWorker, createHomeworkAssignmentViaWorker } from '../../services/homeworkAssignmentClient';
import type { BookHomeworkPreviewSource } from '../../services/book-homework/bookHomeworkPreview.service';
import { toast } from '../modern/ToastNotification';

const mockGetAllTests = vi.fn();
const mockGetClasses = vi.fn();
const mockGetClass = vi.fn();
const mockLoadBookHomeworkPreviewSource = vi.fn();
const mockTrackAction = vi.fn();
const mockDatabaseGet = vi.fn();
const mockDatabaseRef = vi.fn((_db: unknown, path: string) => ({ path }));

const bookPreviewSource: BookHomeworkPreviewSource = {
    delivery: {
        schemaVersion: 1,
        projectionKind: 'book-runtime-delivery',
        bindingId: 'binding-book-preview',
        bindingRevision: 1,
        recipientId: 'student-1',
        context: { contextId: 'homework-book-1', kind: 'homework', entitlementBasis: 'assignment' },
        book: {
            bookId: 'book-1',
            bookMode: 'pdf',
            bookRevision: 1,
            manifestVersionId: 'manifest-1',
            publicationId: 'publication-1',
            publicationRevision: 1,
            publicationStatus: 'published',
        },
        scope: { kind: 'subtree', nodeKeys: ['unit-1'], placementIds: ['placement-1'] },
        outline: [{ nodeKey: 'unit-1', parentNodeKey: null, nodeType: 'unit', order: 1, titleSnapshot: 'Unit 1' }],
        sourceSet: {
            strategy: 'full_pdf',
            sources: [{
                sourceKey: 'full-pdf',
                sourceVersionId: 'source-1',
                lifecycle: 'verified-usable',
                localPageScope: { kind: 'all', pages: [] },
            }],
        },
        documentRequests: [],
        activities: [{
            placementId: 'placement-1',
            activityId: 'activity-1',
            activityVersion: 1,
            activityVersionId: 'activity-1-v1',
            nodeKey: 'unit-1',
            order: 1,
            titleSnapshot: 'Activity 1',
            contextMode: 'none',
            sourceContext: { available: false, description: 'No source required.', pageGroupKeys: [], sourcePageScopes: [] },
        }],
        actionFlags: { canAutosave: false, canSubmit: true, canReview: false },
        provenance: {
            publicationId: 'publication-1',
            publicationRevision: 1,
            bindingId: 'binding-book-preview',
            bindingRevision: 1,
        },
    },
    studentDocument: {
        sourceVersionId: 'source-1',
        descriptorRevision: 1,
        sha256Hex: 'a'.repeat(64),
    },
    targetPreview: {
        fingerprint: 'preview-fingerprint',
        rows: [{ placementId: 'placement-1', activityId: 'activity-1', nodeKey: 'unit-1', state: 'included' }],
        includedCount: 1,
        excludedCount: 0,
        excludedReasonCounts: {},
    },
    identity: {
        manifestVersionId: 'manifest-1',
        ownerId: 'teacher-1',
        createdByCommandId: 'command-1',
        createdAt: '2026-07-28T00:00:00.000Z',
        bindingRevision: 1,
    },
    bookTitle: 'Book Preview Fixture',
};

const bookPreviewWorkerSource = {
    ...bookPreviewSource,
    classId: 'class-1',
};

vi.mock('../../contexts/AuthContext', () => ({
    useAuth: () => ({
        user: {
            uid: 'teacher-1',
            email: 'teacher@test.com',
        },
        profile: { role: 'teacher' },
    }),
}));

vi.mock('../../hooks/useHomeworkTags', () => ({
    useHomeworkTags: () => ({
        tags: [],
    }),
}));

vi.mock('../../hooks/useFeatureTracking', () => ({
    useFeatureTracking: () => ({ trackAction: mockTrackAction }),
}));

vi.mock('../../services/homeworkManager', () => ({
    createHomework: vi.fn(),
}));

vi.mock('../../services/homeworkAssignmentClient', () => ({
    createBookHomeworkAssignmentViaWorker: vi.fn(),
    createHomeworkAssignmentViaWorker: vi.fn(),
    createBookHomeworkPreviewSource: (...args: any[]) => mockLoadBookHomeworkPreviewSource(...args),
}));

vi.mock('../../services/homeworkTemplateService', () => ({
    createTemplate: vi.fn(),
    getTemplatesByTeacher: vi.fn(async () => []),
}));

vi.mock('../../services/firebaseQueryOptimizer', () => ({
    default: {
        getAllTests: () => mockGetAllTests(),
    },
}));

vi.mock('../../services/classManager', () => ({
    getClasses: (...args: any[]) => mockGetClasses(...args),
    getClass: (...args: any[]) => mockGetClass(...args),
}));

vi.mock('./HomeworkConfigPanel', () => ({
    HomeworkConfigPanel: () => <div>Homework config panel</div>,
}));

vi.mock('./HomeworkTagChips', () => ({
    HomeworkTagChips: () => <div>Homework tag chips</div>,
}));

vi.mock('./StudentGroupSelector', () => ({
    StudentGroupSelector: ({
        availableStudents = [],
        selectedStudentIds = [],
        onSelectionChange,
    }: {
        availableStudents?: Array<{ id: string; name: string }>;
        selectedStudentIds?: string[];
        onSelectionChange?: (ids: string[]) => void;
    }) => (
        <div data-testid="inline-student-selector">
            <input aria-label="Search students" type="search" placeholder="Search students by name or email" />
            {availableStudents.map((s) => (
                <label key={s.id}>
                    <input
                        type="checkbox"
                        checked={selectedStudentIds.includes(s.id)}
                        onChange={() =>
                            onSelectionChange?.(
                                selectedStudentIds.includes(s.id)
                                    ? selectedStudentIds.filter((id) => id !== s.id)
                                    : [...selectedStudentIds, s.id],
                            )
                        }
                    />
                    {s.name}
                </label>
            ))}
        </div>
    ),
}));

vi.mock('./AntiCheatConfigSection', () => ({
    AntiCheatConfigSection: () => <div>Anti cheat config</div>,
    summarizeAntiCheatConfig: () => 'Standard',
}));

vi.mock('./TemplateSaveModal', () => ({
    default: () => null,
}));

vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { uid: 'teacher-1' } }) }));
vi.mock('../../services/notificationProducerClient', () => ({ notifyCommittedEvent: vi.fn() }));
vi.mock('../../services/firebase', () => ({ database: {} }));
vi.mock('firebase/database', () => ({
    ref: (...args: any[]) => mockDatabaseRef(...(args as [unknown, string])),
    get: (...args: any[]) => mockDatabaseGet(...args),
}));

vi.mock('../modern/ToastNotification', () => ({
    default: () => null,
    toast: {
        info: vi.fn(),
        success: vi.fn(),
        warning: vi.fn(),
        error: vi.fn(),
    },
}));

describe('HomeworkCreateModal', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        mockDatabaseGet.mockResolvedValue({ exists: () => false, val: () => null });
        mockGetClasses.mockResolvedValue([]);
        mockGetClass.mockResolvedValue(null);
        mockGetAllTests.mockResolvedValue([
            {
                id: 'owned-test',
                title: 'Owned Private Test',
                ownerId: 'teacher-1',
                type: 'test',
                skill: 'reading',
                questions: [{ id: 'q1' }],
            },
            {
                id: 'public-test',
                title: 'Shared Public Test',
                ownerId: 'teacher-2',
                createdBy: 'teacher-2',
                isPublic: true,
                type: 'test',
                skill: 'listening',
                questions: [{ id: 'q1' }, { id: 'q2' }],
            },
            {
                id: 'foreign-private',
                title: 'Other Private Test',
                ownerId: 'teacher-3',
                createdBy: 'teacher-3',
                type: 'test',
                skill: 'reading',
                questions: [{ id: 'q1' }],
            },
        ]);
    });

    it('includes public library materials from other teachers in the material list', async () => {
        render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
            />
        );

        expect(await screen.findByText('Owned Private Test')).toBeInTheDocument();
        expect(await screen.findByText('Shared Public Test')).toBeInTheDocument();

        await waitFor(() => {
            expect(screen.queryByText('Other Private Test')).not.toBeInTheDocument();
        });

        expect(screen.getByText(/Public Library/)).toBeInTheDocument();
    });

    it('uses the trusted Listening assignment path with only public audio QA enabled', async () => {
        vi.stubEnv('DEV', true);
        vi.stubEnv('VITE_EXTERNAL_AUDIO_LOCAL_QA', 'enabled');
        vi.stubEnv('VITE_EXTERNAL_AUDIO_AUTHORING_LOCAL_QA', 'enabled');
        vi.stubEnv('VITE_EXTERNAL_AUDIO_PRIVATE_HOMEWORK_LOCAL_QA', 'disabled');
        vi.stubEnv('VITE_EXTERNAL_AUDIO_PUBLIC_LISTENING_LOCAL_QA', 'enabled');
        vi.stubEnv('VITE_FIREBASE_LOCAL_ONLY', 'true');
        vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'demo-luyentap-local');
        vi.stubEnv('VITE_R2_UPLOAD_WORKER_URL', 'http://localhost:8787');
        vi.stubEnv('VITE_BACKUP_WORKER_URL', 'http://localhost:8787');
        vi.mocked(createHomeworkAssignmentViaWorker).mockResolvedValueOnce('homework-public-listening');

        try {
            render(
                <HomeworkCreateModal
                    isOpen
                    onClose={vi.fn()}
                    onSuccess={vi.fn()}
                    preselectedTarget={{ type: 'students', studentIds: ['student-1'] }}
                    skipTargetSelection
                    preselectedMaterial={{
                        id: 'public-listening',
                        title: 'Public Listening test',
                        type: 'test',
                        skill: 'listening',
                        isPublicLibrary: true,
                        listeningVersionId: 'version-1',
                    }}
                />
            );

            fireEvent.click(await screen.findByRole('button', { name: '+1 week' }));
            fireEvent.click(screen.getByRole('button', { name: 'Assign Homework' }));

            await waitFor(() => {
                expect(createHomeworkAssignmentViaWorker).toHaveBeenCalledWith(expect.objectContaining({
                    contentRef: {
                        contentKind: 'ielts_listening',
                        contentId: 'public-listening',
                        version: 'version-1',
                        title: 'Public Listening test',
                    },
                    target: expect.objectContaining({ type: 'students', studentIds: ['student-1'] }),
                }));
            });
            expect(createHomework).not.toHaveBeenCalled();
        } finally {
            vi.unstubAllEnvs();
        }
    });

    it('uses a direct preselected Teacher Lobby material and normalized Worker writer', async () => {
        const createHomeworkAssignment = vi.fn(async () => 'homework-worker-1');

        render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                preselectedTarget={{
                    type: 'class',
                    classId: 'class-1',
                    className: 'IELTS Class',
                }}
                preselectedMaterial={{
                    id: 'reading-v2-master-1',
                    title: 'Reading V2 Master',
                    type: 'test',
                    skill: 'reading',
                    questionCount: 40,
                }}
                preselectedContentRef={{
                    contentKind: 'ielts_reading',
                    contentId: 'reading-v2-master-1',
                    version: 'composition-version-1',
                    source: 'reading-v2',
                }}
                createHomeworkAssignment={createHomeworkAssignment}
            />
        );

        expect(mockGetAllTests).not.toHaveBeenCalled();
        fireEvent.click(await screen.findByRole('button', { name: '+1 week' }));
        fireEvent.click(screen.getByRole('button', { name: 'Assign Homework' }));
        expect(mockTrackAction).toHaveBeenCalledWith('confirmHomeworkTarget', { targetType: 'class' });
        expect(mockTrackAction).toHaveBeenCalledWith('configureHomework', { materialType: 'test' });

        await waitFor(() => {
            expect(createHomeworkAssignment).toHaveBeenCalledWith(expect.objectContaining({
                materialId: 'reading-v2-master-1',
                materialTitle: 'Reading V2 Master',
                materialType: 'test',
                materialSkill: 'reading',
                contentRef: {
                    contentKind: 'ielts_reading',
                    contentId: 'reading-v2-master-1',
                    version: 'composition-version-1',
                    source: 'reading-v2',
                },
            }));
        });
        expect(createHomework).not.toHaveBeenCalled();
    });

    it('uses a preselected target without reopening target selection', async () => {
        let finishAssignment: (id: string) => void = () => undefined;
        const createHomeworkAssignment = vi.fn(() => new Promise<string>((resolve) => { finishAssignment = resolve; }));
        const onClose = vi.fn();

        const { container } = render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={onClose}
                onSuccess={vi.fn()}
                preselectedTarget={{
                    type: 'class',
                    classId: 'class-1',
                    className: 'IELTS Class',
                }}
                skipTargetSelection
                preselectedMaterial={{
                    id: 'batch-writing-1',
                    title: 'Batch Writing',
                    type: 'test',
                    skill: 'writing',
                    questionCount: 2,
                }}
                preselectedContentRef={{
                    contentKind: 'ielts_writing',
                    contentId: 'batch-writing-1',
                    source: 'ielts',
                }}
                createHomeworkAssignment={createHomeworkAssignment}
            />
        );

        expect(screen.queryByText(/Select Target/)).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Back/ })).not.toBeInTheDocument();
        fireEvent.click(await screen.findByRole('button', { name: '+1 week' }));
        fireEvent.click(screen.getByRole('button', { name: 'Assign Homework' }));
        fireEvent.click(container.querySelector('.homework-create-modal-overlay')!);
        expect(onClose).not.toHaveBeenCalled();

        await waitFor(() => {
            expect(createHomeworkAssignment).toHaveBeenCalledWith(expect.objectContaining({
                target: {
                    type: 'class',
                    classId: 'class-1',
                    className: 'IELTS Class',
                },
            }));
        });
        finishAssignment('homework-worker-batch');
        await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    });

    it('reviews embedded THCS settings before creating and preserves them when going back', async () => {
        const onClose = vi.fn();
        const onConfigureNext = vi.fn(async () => false);
        const onSubmitHomework = vi.fn(async () => undefined);

        render(
            <HomeworkCreateModal
                isOpen
                onClose={onClose}
                onSuccess={vi.fn()}
                preselectedTarget={{ type: 'class', classId: 'class-1', className: 'Class' }}
                skipTargetSelection
                preselectedMaterial={{ id: 'thcs-1', title: 'THCS Batch', type: 'thcs-test', skill: 'reading', questionCount: 1 }}
                preselectedContentRef={{ contentKind: 'thcs_test', contentId: 'thcs-1', source: 'thcs' }}
                onConfigureNext={onConfigureNext}
                onSubmitHomework={onSubmitHomework}
            />
        );

        const next = screen.getByRole('button', { name: 'Next →' });
        expect(next).toBeDisabled();
        fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
        fireEvent.click(screen.getByRole('button', { name: /^1 / }));
        expect(next).toBeEnabled();
        expect(onConfigureNext).not.toHaveBeenCalled();
        expect(onClose).not.toHaveBeenCalled();
        fireEvent.change(screen.getByPlaceholderText('Special instructions or notes for this assignment...'), { target: { value: 'Read carefully' } });
        fireEvent.click(next);
        expect(await screen.findByText('Review Assignment', { exact: false })).toBeInTheDocument();
        expect(mockTrackAction).toHaveBeenCalledWith('configureHomework', { materialType: 'thcs-test' });
        expect(onSubmitHomework).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: /Back/ }));
        expect(screen.getByPlaceholderText('Special instructions or notes for this assignment...')).toHaveValue('Read carefully');
        expect(screen.queryByRole('button', { name: /Back/ })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Next →' }));
        fireEvent.click(await screen.findByRole('button', { name: /Create Homework/ }));
        await waitFor(() => expect(onSubmitHomework).toHaveBeenCalledWith(expect.objectContaining({
            materialId: 'thcs-1', instructions: 'Read carefully',
            thcsConfig: expect.objectContaining({ instructions: 'Read carefully' }),
        })));
    });

    it('preserves a preselected student target for the next material', async () => {
        const createHomeworkAssignment = vi.fn(async () => 'homework-worker-students');

        render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                preselectedTarget={{
                    type: 'students',
                    studentIds: ['student-1'],
                    studentNames: ['Student One'],
                }}
                skipTargetSelection
                preselectedMaterial={{
                    id: 'batch-writing-students-1',
                    title: 'Batch Writing for Student',
                    type: 'test',
                    skill: 'writing',
                    questionCount: 1,
                }}
                preselectedContentRef={{
                    contentKind: 'ielts_writing',
                    contentId: 'batch-writing-students-1',
                    source: 'ielts',
                }}
                createHomeworkAssignment={createHomeworkAssignment}
            />
        );

        fireEvent.click(await screen.findByRole('button', { name: '+1 week' }));
        fireEvent.click(screen.getByRole('button', { name: 'Assign Homework' }));

        await waitFor(() => expect(createHomeworkAssignment).toHaveBeenCalledWith(expect.objectContaining({
            target: {
                type: 'students',
                studentIds: ['student-1'],
                studentNames: ['Student One'],
            },
        })));
    });

    it('advances from configured material settings without submitting the first homework', async () => {
        const onConfigureNext = vi.fn(async () => true);

        render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                preselectedTarget={{ type: 'class', classId: 'class-1', className: 'IELTS Class' }}
                skipTargetSelection
                nextButtonLabel="Next material →"
                onConfigureNext={onConfigureNext}
                preselectedMaterial={{
                    id: 'batch-reading-1',
                    title: 'Batch Reading',
                    type: 'test',
                    skill: 'reading',
                    questionCount: 13,
                }}
                preselectedContentRef={{
                    contentKind: 'ielts_reading',
                    contentId: 'batch-reading-1',
                    source: 'ielts',
                }}
            />
        );

        fireEvent.click(await screen.findByRole('button', { name: '+1 week' }));
        fireEvent.click(screen.getByRole('button', { name: 'Next material →' }));

        await waitFor(() => {
            expect(onConfigureNext).toHaveBeenCalledWith(expect.objectContaining({
                materialId: 'batch-reading-1',
                materialTitle: 'Batch Reading',
                target: expect.objectContaining({ classId: 'class-1' }),
            }));
        });
    });

    it('shows Worker rejection details when normalized homework assignment fails', async () => {
        const createHomeworkAssignment = vi.fn(async () => {
            throw new Error('Content is missing a safe delivery projection.');
        });

        render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                preselectedTarget={{
                    type: 'class',
                    classId: 'class-1',
                    className: 'IELTS Class',
                }}
                preselectedMaterial={{
                    id: 'ielts-reading-1',
                    title: 'IELTS Reading',
                    type: 'test',
                    skill: 'reading',
                    questionCount: 40,
                }}
                preselectedContentRef={{
                    contentKind: 'ielts_reading',
                    contentId: 'ielts-reading-1',
                }}
                createHomeworkAssignment={createHomeworkAssignment}
            />
        );

        fireEvent.click(await screen.findByRole('button', { name: '+1 week' }));
        fireEvent.click(screen.getByRole('button', { name: 'Assign Homework' }));

        expect(await screen.findByText(/Content is missing a safe delivery projection/i)).toBeInTheDocument();
    });

    it('opens a preselected Reading Passage without broad material scans and creates typed homework', async () => {
        vi.mocked(createHomework).mockResolvedValue('homework-1');
        const onSuccess = vi.fn();

        render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={onSuccess}
                preselectedTarget={{
                    type: 'class',
                    classId: 'class-1',
                    className: 'IELTS Class',
                }}
                preselectedReadingPassage={{
                    materialId: 'passage-1',
                    title: 'Making Time for Science',
                    questionCount: 13,
                    testTypeIds: ['ielts'],
                    sourceOrderDisplay: 'Passage 1',
                    sourceFullTestTitle: 'British Council Practice Test 01',
                    publishedSnapshotVersionId: 'snapshot-1',
                    hasStudentSafeProjection: true,
                    accessible: true,
                    archived: false,
                }}
            />
        );

        expect(mockGetAllTests).not.toHaveBeenCalled();
        fireEvent.click(await screen.findByRole('button', { name: '+1 week' }));
        fireEvent.click(screen.getByRole('button', { name: 'Assign Homework' }));

        await waitFor(() => {
            expect(createHomework).toHaveBeenCalledWith(expect.objectContaining({
                materialId: 'passage-1',
                materialTitle: 'Making Time for Science',
                materialType: 'reading-passage',
                materialSkill: 'reading',
                readingPassageSnapshot: expect.objectContaining({
                    passageMaterialId: 'passage-1',
                    snapshotVersionId: 'snapshot-1',
                    sourceOrderDisplay: 'Passage 1',
                }),
            }));
        });
        expect(onSuccess).toHaveBeenCalledWith('homework-1');
    });

    it('normalizes a stale Reading V2 full-test content ref to the selected Reading Passage identity', async () => {
        const createHomeworkAssignment = vi.fn(async () => 'homework-worker-1');

        render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                preselectedTarget={{
                    type: 'class',
                    classId: 'class-1',
                    className: 'IELTS Class',
                }}
                preselectedReadingPassage={{
                    materialId: 'passage-normalized',
                    title: 'Canonical Passage',
                    questionCount: 14,
                    testTypeIds: ['ielts'],
                    publishedSnapshotVersionId: 'snapshot-passage',
                    hasStudentSafeProjection: true,
                    accessible: true,
                    archived: false,
                }}
                preselectedContentRef={{
                    contentKind: 'ielts_reading',
                    contentId: 'passage-normalized',
                    version: 'snapshot-passage',
                    title: 'Canonical Passage',
                    source: 'reading-v2',
                }}
                createHomeworkAssignment={createHomeworkAssignment}
            />
        );

        fireEvent.click(await screen.findByRole('button', { name: '+1 week' }));
        fireEvent.click(screen.getByRole('button', { name: 'Assign Homework' }));

        await waitFor(() => {
            expect(createHomeworkAssignment).toHaveBeenCalledWith(expect.objectContaining({
                materialId: 'passage-normalized',
                materialType: 'reading-passage',
                contentRef: {
                    contentKind: 'reading_passage',
                    contentId: 'passage-normalized',
                    version: 'snapshot-passage',
                    title: 'Canonical Passage',
                    source: 'reading-v2',
                },
            }));
        });
    });

    it('shows exact denial reason for unpublished preselected Reading Passage homework', async () => {
        render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                preselectedTarget={{
                    type: 'class',
                    classId: 'class-1',
                    className: 'IELTS Class',
                }}
                preselectedReadingPassage={{
                    materialId: 'passage-unpublished',
                    title: 'Unpublished Passage',
                    questionCount: 13,
                    testTypeIds: ['ielts'],
                    hasStudentSafeProjection: false,
                    accessible: false,
                    archived: false,
                }}
            />
        );

        expect(await screen.findByText(/Reading Passage passage-unpublished requires a published snapshot before assignment\./))
            .toBeInTheDocument();
        expect(createHomework).not.toHaveBeenCalled();
    });

    it('opens Book Homework preview without generic scans or Homework writes', async () => {
        const onClose = vi.fn();
        const onSuccess = vi.fn();
        const onBookHomeworkConfirm = vi.fn();

        render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={onClose}
                onSuccess={onSuccess}
                preselectedBookHomework={bookPreviewWorkerSource}
                onBookHomeworkConfirm={onBookHomeworkConfirm}
            />
        );

        expect(screen.getByText('Book Preview Fixture')).toBeInTheDocument();
        expect(mockGetAllTests).not.toHaveBeenCalled();
        expect(mockGetClasses).not.toHaveBeenCalled();

        fireEvent.change(screen.getByLabelText('Due Date'), {
            target: { value: '2026-08-01T12:00' },
        });
        fireEvent.click(screen.getByRole('button', { name: /confirm preview/i }));

        await waitFor(() => {
            expect(onBookHomeworkConfirm).toHaveBeenCalledWith(expect.objectContaining({
                manifest: expect.objectContaining({ assignmentKind: 'book_activity_bundle' }),
            }));
        });
        expect(createHomework).not.toHaveBeenCalled();
        expect(onSuccess).toHaveBeenCalled();
    });

    it('submits the bounded intent through the canonical Worker by default', async () => {
        vi.mocked(createBookHomeworkAssignmentViaWorker).mockResolvedValue({
            status: 'committed',
            assignmentId: 'assignment-1',
            operationId: '00000000-0000-4000-8000-000000000001',
            state: 'committed',
            visibility: 'committed',
            recipientCount: 1,
            committedRecipientCount: 1,
            revision: 1,
        });
        const onSuccess = vi.fn();

        render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={onSuccess}
                preselectedBookHomework={bookPreviewWorkerSource}
            />
        );

        fireEvent.change(screen.getByLabelText('Due Date'), {
            target: { value: '2026-08-01T12:00' },
        });
        fireEvent.click(screen.getByRole('button', { name: /confirm preview/i }));

        await waitFor(() => {
            expect(createBookHomeworkAssignmentViaWorker).toHaveBeenCalledWith(expect.objectContaining({
                selectedRecipientIds: ['student-1'],
                intent: expect.objectContaining({
                    bookId: 'book-1',
                    target: { kind: 'book', bookId: 'book-1', classId: 'class-1' },
                    expectedPublication: {
                        publicationId: 'publication-1',
                        publicationRevision: 1,
                        manifestVersionId: 'manifest-1',
                    },
                }),
            }));
        });
        const command = vi.mocked(createBookHomeworkAssignmentViaWorker).mock.calls[0]?.[0];
        expect(command).not.toHaveProperty('ownerId');
        expect(command).not.toHaveProperty('createdAt');
        expect(command).not.toHaveProperty('manifest');
        expect(command?.intent.expectedStudentDocument).toEqual({
            sourceVersionId: 'source-1',
            descriptorRevision: 1,
            sha256Hex: 'a'.repeat(64),
        });
        expect(JSON.stringify(command)).not.toContain('provider');
        expect(JSON.stringify(command)).not.toContain('objectKey');
        expect(onSuccess).toHaveBeenCalled();
    });

    it('reuses Book Homework command identity after an ambiguous failure', async () => {
        vi.mocked(createBookHomeworkAssignmentViaWorker)
            .mockRejectedValueOnce(new Error('Request outcome is unknown.'))
            .mockResolvedValueOnce({
                status: 'committed',
                assignmentId: 'assignment-1',
                operationId: '00000000-0000-4000-8000-000000000001',
                state: 'committed',
                visibility: 'committed',
                recipientCount: 1,
                committedRecipientCount: 1,
                revision: 1,
            });

        render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                preselectedBookHomework={bookPreviewWorkerSource}
            />
        );

        fireEvent.change(screen.getByLabelText('Due Date'), {
            target: { value: '2026-08-01T12:00' },
        });
        fireEvent.click(screen.getByRole('button', { name: /confirm preview/i }));
        expect(await screen.findByText(/Request outcome is unknown\./)).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /confirm preview/i }));
        await waitFor(() => expect(createBookHomeworkAssignmentViaWorker).toHaveBeenCalledTimes(2));

        const first = vi.mocked(createBookHomeworkAssignmentViaWorker).mock.calls[0]?.[0];
        const retry = vi.mocked(createBookHomeworkAssignmentViaWorker).mock.calls[1]?.[0];
        expect(retry).toMatchObject({
            assignmentId: first?.assignmentId,
            operationId: first?.operationId,
            idempotencyKey: first?.idempotencyKey,
        });
    });

    it('preserves command identity across close, reopen, and network retry', async () => {
        vi.mocked(createBookHomeworkAssignmentViaWorker)
            .mockRejectedValueOnce(new Error('Network request failed.'))
            .mockResolvedValueOnce({
                status: 'committed',
                assignmentId: 'assignment-retried',
                operationId: '00000000-0000-4000-8000-000000000003',
                state: 'committed',
                visibility: 'committed',
                recipientCount: 1,
                committedRecipientCount: 1,
                revision: 1,
            });
        const onClose = vi.fn();
        const props = {
            isOpen: true,
            onClose,
            onSuccess: vi.fn(),
            preselectedBookHomework: bookPreviewWorkerSource,
        };
        const { rerender } = render(<HomeworkCreateModal {...props} />);

        fireEvent.change(screen.getByLabelText('Due Date'), {
            target: { value: '2026-08-01T12:00' },
        });
        fireEvent.click(screen.getByRole('button', { name: /confirm preview/i }));
        expect(await screen.findByText(/Network request failed\./)).toBeInTheDocument();
        const first = vi.mocked(createBookHomeworkAssignmentViaWorker).mock.calls[0]?.[0];

        fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
        expect(onClose).toHaveBeenCalledTimes(1);
        rerender(<HomeworkCreateModal {...props} isOpen={false} />);
        rerender(<HomeworkCreateModal {...props} isOpen={true} />);
        fireEvent.change(screen.getByLabelText('Due Date'), {
            target: { value: '2026-08-01T12:00' },
        });
        fireEvent.click(screen.getByRole('button', { name: /confirm preview/i }));

        await waitFor(() => expect(createBookHomeworkAssignmentViaWorker).toHaveBeenCalledTimes(2));
        expect(vi.mocked(createBookHomeworkAssignmentViaWorker).mock.calls[1]?.[0]).toMatchObject({
            assignmentId: first?.assignmentId,
            operationId: first?.operationId,
            idempotencyKey: first?.idempotencyKey,
        });
    });

    it('retries the exact custom schedule command after an ambiguous close and reopen', async () => {
        vi.mocked(createBookHomeworkAssignmentViaWorker)
            .mockRejectedValueOnce(new Error('Network request failed.'))
            .mockResolvedValueOnce({
                status: 'committed',
                assignmentId: 'assignment-custom-retry',
                operationId: '00000000-0000-4000-8000-000000000005',
                state: 'committed',
                visibility: 'committed',
                recipientCount: 1,
                committedRecipientCount: 1,
                revision: 1,
            });
        const onClose = vi.fn();
        const props = {
            isOpen: true,
            onClose,
            onSuccess: vi.fn(),
            preselectedBookHomework: bookPreviewWorkerSource,
        };
        const { rerender } = render(<HomeworkCreateModal {...props} />);

        fireEvent.change(screen.getByLabelText('Due Date'), {
            target: { value: '2026-08-01T12:00' },
        });
        fireEvent.change(screen.getByLabelText('Deadline override for Unit 1'), {
            target: { value: '2026-07-31T12:00' },
        });
        fireEvent.click(screen.getByRole('button', { name: /confirm preview/i }));
        expect(await screen.findByText(/Network request failed\./)).toBeInTheDocument();
        const firstCommand = vi.mocked(createBookHomeworkAssignmentViaWorker).mock.calls[0]?.[0];

        fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
        rerender(<HomeworkCreateModal {...props} isOpen={false} />);
        rerender(<HomeworkCreateModal {...props} isOpen={true} />);
        fireEvent.click(await screen.findByRole('button', { name: 'Retry exact assignment' }));

        await waitFor(() => expect(createBookHomeworkAssignmentViaWorker).toHaveBeenCalledTimes(2));
        expect(vi.mocked(createBookHomeworkAssignmentViaWorker).mock.calls[1]?.[0]).toEqual(firstCommand);
    });

    it.each(['pending', 'ambiguous', 'committed_projection_pending'] as const)(
        'keeps %s Book Homework recovery across the parent conditional remount', async (outcome) => {
        if (outcome === 'pending') {
            vi.mocked(createBookHomeworkAssignmentViaWorker).mockImplementationOnce(() => new Promise(() => undefined));
        } else if (outcome === 'ambiguous') {
            vi.mocked(createBookHomeworkAssignmentViaWorker).mockRejectedValueOnce(new Error('Request outcome is unknown.'));
        } else {
            vi.mocked(createBookHomeworkAssignmentViaWorker).mockResolvedValueOnce({
                status: 'committed_projection_pending',
                assignmentId: 'assignment-projection-pending',
                operationId: '00000000-0000-4000-8000-000000000006',
                state: 'committed',
                visibility: 'committed',
                recipientCount: 1,
                committedRecipientCount: 1,
                revision: 1,
            });
        }
        vi.mocked(createBookHomeworkAssignmentViaWorker).mockResolvedValueOnce({
            status: 'committed',
            assignmentId: outcome === 'committed_projection_pending'
                ? 'assignment-projection-pending'
                : 'assignment-retried-after-remount',
            operationId: outcome === 'committed_projection_pending'
                ? '00000000-0000-4000-8000-000000000006'
                : '00000000-0000-4000-8000-000000000007',
            state: 'committed',
            visibility: 'committed',
            recipientCount: 1,
            committedRecipientCount: 1,
            revision: 2,
        });
        const onSuccess = vi.fn();
        const ParentConditionalMount = () => {
            const [isOpen, setIsOpen] = useState(true);
            const [store] = useState(() => createBookRecoveryStore());
            return <>
                {isOpen && <HomeworkCreateModal
                    isOpen={isOpen}
                    onClose={() => setIsOpen(false)}
                    onSuccess={onSuccess}
                    preselectedBookHomework={bookPreviewWorkerSource}
                    bookRecoveryStore={store}
                />}
                <button type="button" onClick={() => setIsOpen(false)}>Force unmount Book Homework</button>
                <button type="button" onClick={() => setIsOpen(true)}>Reopen Book Homework</button>
            </>;
        };

        render(<ParentConditionalMount />);
        fireEvent.change(screen.getByLabelText('Due Date'), { target: { value: '2026-08-01T12:00' } });
        fireEvent.click(screen.getByRole('button', { name: /confirm preview/i }));
        if (outcome === 'ambiguous') {
            expect(await screen.findByText(/Request outcome is unknown\./)).toBeInTheDocument();
        } else if (outcome === 'committed_projection_pending') {
            expect((await screen.findAllByText(/committed, delivery sync pending/i)).length).toBeGreaterThan(0);
        } else {
            await waitFor(() => expect(createBookHomeworkAssignmentViaWorker).toHaveBeenCalledTimes(1));
        }
        expect(onSuccess).not.toHaveBeenCalled();
        const firstCommand = vi.mocked(createBookHomeworkAssignmentViaWorker).mock.calls[0]?.[0];

        fireEvent.click(screen.getByRole('button', { name: 'Force unmount Book Homework' }));
        expect(screen.queryByText('Book Preview Fixture')).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Reopen Book Homework' }));
        const retry = await screen.findByRole('button', {
            name: outcome === 'committed_projection_pending'
                ? /Retry delivery synchronization/i
                : /Retry exact assignment/i,
        });
        expect(retry).not.toBeDisabled();
        fireEvent.click(retry);

        await waitFor(() => expect(createBookHomeworkAssignmentViaWorker).toHaveBeenCalledTimes(2));
        expect(vi.mocked(createBookHomeworkAssignmentViaWorker).mock.calls[1]?.[0]).toEqual(firstCommand);
        await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
        },
    );

    it('keeps unresolved command identity after an ambiguous retry returns 4xx', async () => {
        vi.mocked(createBookHomeworkAssignmentViaWorker)
            .mockRejectedValueOnce(new Error('Request outcome is unknown.'))
            .mockRejectedValueOnce(Object.assign(new Error('Command conflict.'), { status: 409 }))
            .mockResolvedValueOnce({
                status: 'committed',
                assignmentId: 'assignment-retried-after-conflict',
                operationId: '00000000-0000-4000-8000-000000000004',
                state: 'committed',
                visibility: 'committed',
                recipientCount: 1,
                committedRecipientCount: 1,
                revision: 1,
            });

        render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                preselectedBookHomework={bookPreviewWorkerSource}
            />
        );

        const setDueDate = (value: string) => fireEvent.change(screen.getByLabelText('Due Date'), {
            target: { value },
        });
        setDueDate('2026-08-01T12:00');
        fireEvent.click(screen.getByRole('button', { name: /confirm preview/i }));
        expect(await screen.findByText(/Request outcome is unknown\./)).toBeInTheDocument();
        const first = vi.mocked(createBookHomeworkAssignmentViaWorker).mock.calls[0]?.[0];

        fireEvent.click(screen.getByRole('button', { name: /confirm preview/i }));
        expect(await screen.findByText(/Command conflict\./)).toBeInTheDocument();
        expect(vi.mocked(createBookHomeworkAssignmentViaWorker).mock.calls[1]?.[0]).toMatchObject({
            assignmentId: first?.assignmentId,
            operationId: first?.operationId,
            idempotencyKey: first?.idempotencyKey,
        });

        setDueDate('2026-08-02T12:00');
        fireEvent.click(screen.getByRole('button', { name: /confirm preview/i }));
        expect(await screen.findByText(/previous Book Homework assignment outcome is uncertain/i)).toBeInTheDocument();
        expect(createBookHomeworkAssignmentViaWorker).toHaveBeenCalledTimes(2);

        setDueDate('2026-08-01T12:00');
        fireEvent.click(screen.getByRole('button', { name: /confirm preview/i }));
        await waitFor(() => expect(createBookHomeworkAssignmentViaWorker).toHaveBeenCalledTimes(3));
        expect(vi.mocked(createBookHomeworkAssignmentViaWorker).mock.calls[2]?.[0]).toMatchObject({
            assignmentId: first?.assignmentId,
            operationId: first?.operationId,
            idempotencyKey: first?.idempotencyKey,
        });
    });

    it('allocates fresh command identity after a definitive rejection and intent change', async () => {
        vi.mocked(createBookHomeworkAssignmentViaWorker)
            .mockRejectedValueOnce(Object.assign(new Error('Schedule was rejected.'), { status: 422 }))
            .mockResolvedValueOnce({
                status: 'committed',
                assignmentId: 'assignment-2',
                operationId: '00000000-0000-4000-8000-000000000002',
                state: 'committed',
                visibility: 'committed',
                recipientCount: 1,
                committedRecipientCount: 1,
                revision: 1,
            });

        render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                preselectedBookHomework={bookPreviewWorkerSource}
            />
        );

        fireEvent.change(screen.getByLabelText('Due Date'), {
            target: { value: '2026-08-01T12:00' },
        });
        fireEvent.click(screen.getByRole('button', { name: /confirm preview/i }));
        expect(await screen.findByText(/Schedule was rejected\./)).toBeInTheDocument();

        fireEvent.change(screen.getByLabelText('Due Date'), {
            target: { value: '2026-08-02T12:00' },
        });
        fireEvent.click(screen.getByRole('button', { name: /confirm preview/i }));
        await waitFor(() => expect(createBookHomeworkAssignmentViaWorker).toHaveBeenCalledTimes(2));

        const first = vi.mocked(createBookHomeworkAssignmentViaWorker).mock.calls[0]?.[0];
        const second = vi.mocked(createBookHomeworkAssignmentViaWorker).mock.calls[1]?.[0];
        expect(second?.assignmentId).not.toBe(first?.assignmentId);
        expect(second?.operationId).not.toBe(first?.operationId);
        expect(second?.idempotencyKey).not.toBe(first?.idempotencyKey);
    });

    it('blocks a changed intent after an uncertain command outcome', async () => {
        vi.mocked(createBookHomeworkAssignmentViaWorker).mockRejectedValueOnce(new Error('Request outcome is unknown.'));

        render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                preselectedBookHomework={bookPreviewWorkerSource}
            />
        );

        fireEvent.change(screen.getByLabelText('Due Date'), {
            target: { value: '2026-08-01T12:00' },
        });
        fireEvent.click(screen.getByRole('button', { name: /confirm preview/i }));
        expect(await screen.findByText(/Request outcome is unknown\./)).toBeInTheDocument();

        fireEvent.change(screen.getByLabelText('Due Date'), {
            target: { value: '2026-08-02T12:00' },
        });
        fireEvent.click(screen.getByRole('button', { name: /confirm preview/i }));

        expect(await screen.findByText(/previous Book Homework assignment outcome is uncertain/i)).toBeInTheDocument();
        expect(createBookHomeworkAssignmentViaWorker).toHaveBeenCalledTimes(1);
    });

    it('ignores duplicate confirm and cancellation while Book assignment is in flight', async () => {
        let rejectSubmit: (reason?: unknown) => void = () => undefined;
        vi.mocked(createBookHomeworkAssignmentViaWorker).mockImplementationOnce(() => new Promise((_, reject) => {
            rejectSubmit = reject;
        }));
        const onClose = vi.fn();
        const { container } = render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={onClose}
                onSuccess={vi.fn()}
                preselectedBookHomework={bookPreviewWorkerSource}
            />
        );

        fireEvent.change(screen.getByLabelText('Due Date'), {
            target: { value: '2026-08-01T12:00' },
        });
        const confirm = screen.getByRole('button', { name: /confirm preview/i });
        fireEvent.click(confirm);
        await waitFor(() => expect(createBookHomeworkAssignmentViaWorker).toHaveBeenCalledTimes(1));
        expect(screen.getByRole('button', { name: 'Close dialog' })).toBeDisabled();

        fireEvent.click(confirm);
        fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
        fireEvent.click(container.querySelector('.homework-create-modal-overlay')!);
        expect(createBookHomeworkAssignmentViaWorker).toHaveBeenCalledTimes(1);
        expect(onClose).not.toHaveBeenCalled();

        rejectSubmit(new Error('Request outcome is unknown.'));
        expect(await screen.findByText(/Request outcome is unknown\./)).toBeInTheDocument();
    });

    it('loads a trusted Book Homework preview for the selected class and active students', async () => {
        mockGetClasses.mockResolvedValue([{ id: 'class-1', name: 'Book Class', studentCount: 2 }]);
        mockGetClass.mockResolvedValue({
            students: {
                'student-1': { id: 'student-1', name: 'Ada', email: 'ada@test.com', status: 'active' },
                'student-removed': { id: 'student-removed', name: 'Removed', status: 'removed' },
            },
        });
        mockLoadBookHomeworkPreviewSource.mockResolvedValue(bookPreviewWorkerSource);

        render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                bookHomeworkHandoff={{ bookId: 'book-1', unitKey: 'unit-1', bookTitle: 'Book Preview Fixture' }}
            />
        );

        expect(await screen.findByRole('combobox', { name: 'Book Homework class' })).toBeInTheDocument();
        expect(mockGetClasses).toHaveBeenCalledWith('teacher-1');
        fireEvent.change(screen.getByRole('combobox', { name: 'Book Homework class' }), {
            target: { value: 'class-1' },
        });
        const student = await screen.findByRole('checkbox', { name: 'Ada' });
        expect(screen.queryByRole('checkbox', { name: 'Removed' })).not.toBeInTheDocument();
        fireEvent.click(student);
        fireEvent.click(screen.getByRole('button', { name: /Load Preview/i }));

        await waitFor(() => expect(mockLoadBookHomeworkPreviewSource).toHaveBeenCalledWith({
            bookId: 'book-1',
            target: { kind: 'unit', bookId: 'book-1', nodeKey: 'unit-1' },
            classId: 'class-1',
            selectedRecipientIds: ['student-1'],
            title: 'Book Preview Fixture',
        }));
        expect(await screen.findByText('Book Preview Fixture')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Load Preview/i })).not.toBeInTheDocument();
    });

    it('keeps the latest Book Homework class roster when an older response resolves later', async () => {
        let resolveFirst: (value: unknown) => void = () => undefined;
        let resolveSecond: (value: unknown) => void = () => undefined;
        mockGetClasses.mockResolvedValue([
            { id: 'class-1', name: 'First Class' },
            { id: 'class-2', name: 'Second Class' },
        ]);
        mockGetClass.mockImplementation((classId: string) => new Promise((resolve) => {
            if (classId === 'class-1') resolveFirst = resolve;
            else resolveSecond = resolve;
        }));

        render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                bookHomeworkHandoff={{ bookId: 'book-1', unitKey: 'unit-1', bookTitle: 'Book Preview Fixture' }}
            />
        );

        const classSelect = await screen.findByRole('combobox', { name: 'Book Homework class' });
        fireEvent.change(classSelect, { target: { value: 'class-1' } });
        await waitFor(() => expect(mockGetClass).toHaveBeenCalledWith('class-1'));
        fireEvent.change(classSelect, { target: { value: 'class-2' } });
        await waitFor(() => expect(mockGetClass).toHaveBeenCalledWith('class-2'));

        resolveSecond({ students: { 'student-2': { id: 'student-2', name: 'Second Student', status: 'active' } } });
        expect(await screen.findByRole('checkbox', { name: 'Second Student' })).toBeInTheDocument();
        resolveFirst({ students: { 'student-1': { id: 'student-1', name: 'First Student', status: 'active' } } });

        await waitFor(() => {
            expect(screen.queryByRole('checkbox', { name: 'First Student' })).not.toBeInTheDocument();
        });
        expect(screen.getByRole('checkbox', { name: 'Second Student' })).toBeInTheDocument();
    });

    it('ignores a Book Homework preview that resolves after recipient intent changes', async () => {
        let resolvePreview: (value: unknown) => void = () => undefined;
        mockGetClasses.mockResolvedValue([{ id: 'class-1', name: 'Book Class' }]);
        mockGetClass.mockResolvedValue({
            students: {
                'student-1': { id: 'student-1', name: 'Ada', status: 'active' },
                'student-2': { id: 'student-2', name: 'Grace', status: 'active' },
            },
        });
        mockLoadBookHomeworkPreviewSource.mockImplementationOnce(() => new Promise((resolve) => {
            resolvePreview = resolve;
        }));

        render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                bookHomeworkHandoff={{ bookId: 'book-1', unitKey: 'unit-1', bookTitle: 'Book Preview Fixture' }}
            />
        );

        const classSelect = await screen.findByRole('combobox', { name: 'Book Homework class' });
        fireEvent.change(classSelect, { target: { value: 'class-1' } });
        const firstStudent = await screen.findByRole('checkbox', { name: 'Ada' });
        fireEvent.click(firstStudent);
        fireEvent.click(screen.getByRole('button', { name: /Load Preview/i }));
        await waitFor(() => expect(mockLoadBookHomeworkPreviewSource).toHaveBeenCalledTimes(1));

        fireEvent.click(firstStudent);
        resolvePreview(bookPreviewWorkerSource);

        await waitFor(() => {
            expect(screen.queryByRole('button', { name: /confirm preview/i })).not.toBeInTheDocument();
        });
        expect(screen.getByRole('button', { name: /Load Preview/i })).toBeInTheDocument();
    });

    it('ignores a Book Homework preview that resolves after the modal context changes', async () => {
        let resolvePreview: (value: unknown) => void = () => undefined;
        mockGetClasses.mockResolvedValue([{ id: 'class-1', name: 'Book Class' }]);
        mockGetClass.mockResolvedValue({
            students: { 'student-1': { id: 'student-1', name: 'Ada', status: 'active' } },
        });
        mockLoadBookHomeworkPreviewSource.mockImplementationOnce(() => new Promise((resolve) => {
            resolvePreview = resolve;
        }));

        const { rerender } = render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                bookHomeworkHandoff={{ bookId: 'book-1', unitKey: 'unit-1', bookTitle: 'Book Preview Fixture' }}
            />
        );

        const classSelect = await screen.findByRole('combobox', { name: 'Book Homework class' });
        fireEvent.change(classSelect, { target: { value: 'class-1' } });
        fireEvent.click(await screen.findByRole('checkbox', { name: 'Ada' }));
        fireEvent.click(screen.getByRole('button', { name: /Load Preview/i }));
        await waitFor(() => expect(mockLoadBookHomeworkPreviewSource).toHaveBeenCalledTimes(1));

        rerender(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                bookHomeworkHandoff={{ bookId: 'book-1', unitKey: 'unit-2', bookTitle: 'Book Preview Fixture' }}
            />
        );
        resolvePreview(bookPreviewWorkerSource);

        await waitFor(() => {
            expect(screen.queryByRole('button', { name: /confirm preview/i })).not.toBeInTheDocument();
        });
    });

    it('shows the full active roster while capping selected Book Homework students at 30', async () => {
        const students = Object.fromEntries(Array.from({ length: 35 }, (_, index) => {
            const number = index + 1;
            return [`student-${number}`, { id: `student-${number}`, name: `Student ${number}`, status: 'active' }];
        }));
        mockGetClasses.mockResolvedValue([{ id: 'class-1', name: 'Book Class' }]);
        mockGetClass.mockResolvedValue({ students });
        mockLoadBookHomeworkPreviewSource.mockResolvedValue(bookPreviewWorkerSource);

        render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                bookHomeworkHandoff={{ bookId: 'book-1', unitKey: 'unit-1', bookTitle: 'Book Preview Fixture' }}
            />
        );

        const classSelect = await screen.findByRole('combobox', { name: 'Book Homework class' });
        fireEvent.change(classSelect, { target: { value: 'class-1' } });
        const checkboxes = await screen.findAllByRole('checkbox');
        expect(checkboxes).toHaveLength(35);
        checkboxes.slice(0, 30).forEach((checkbox) => fireEvent.click(checkbox));

        const thirtyFirst = checkboxes[30];
        expect(thirtyFirst).toBeDisabled();
        fireEvent.click(thirtyFirst);
        fireEvent.click(screen.getByRole('button', { name: /Load Preview/i }));

        await waitFor(() => expect(mockLoadBookHomeworkPreviewSource).toHaveBeenCalledWith(expect.objectContaining({
            selectedRecipientIds: Array.from({ length: 30 }, (_, index) => `student-${index + 1}`),
        })));
    });

    it('cancels Book Homework handoff before preview without assigning', async () => {
        const onClose = vi.fn();
        mockGetClasses.mockResolvedValue([{ id: 'class-1', name: 'Book Class' }]);

        render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={onClose}
                onSuccess={vi.fn()}
                bookHomeworkHandoff={{ bookId: 'book-1', unitKey: 'unit-1', bookTitle: 'Book Preview Fixture' }}
            />
        );

        fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));

        expect(onClose).toHaveBeenCalled();
        expect(mockLoadBookHomeworkPreviewSource).not.toHaveBeenCalled();
        expect(createBookHomeworkAssignmentViaWorker).not.toHaveBeenCalled();
    });

    it('creates a Reading Passage set from selected passage summaries', async () => {
        vi.mocked(createHomework).mockResolvedValue('homework-set-1');

        render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                preselectedTarget={{
                    type: 'class',
                    classId: 'class-1',
                    className: 'IELTS Class',
                }}
                preselectedReadingPassageSet={{
                    title: 'Selected Reading Passages',
                    passages: [
                        {
                            materialId: 'passage-1',
                            title: 'Passage One',
                            questionCount: 13,
                            testTypeIds: ['ielts'],
                            publishedSnapshotVersionId: 'snapshot-1',
                            hasStudentSafeProjection: true,
                        },
                        {
                            materialId: 'passage-2',
                            title: 'Passage Two',
                            questionCount: 13,
                            testTypeIds: ['ielts'],
                            publishedSnapshotVersionId: 'snapshot-2',
                            hasStudentSafeProjection: true,
                        },
                    ],
                }}
            />
        );

        expect(mockGetAllTests).not.toHaveBeenCalled();
        fireEvent.click(await screen.findByRole('button', { name: '+1 week' }));
        fireEvent.click(screen.getByRole('button', { name: 'Assign Homework' }));

        await waitFor(() => {
            expect(createHomework).toHaveBeenCalledWith(expect.objectContaining({
                materialTitle: 'Selected Reading Passages',
                materialType: 'reading-passage-set',
                    readingPassageSet: {
                    titleSnapshot: 'Selected Reading Passages',
                    items: [
                        expect.objectContaining({ order: 1, passageMaterialId: 'passage-1' }),
                        expect.objectContaining({ order: 2, passageMaterialId: 'passage-2' }),
                    ],
                },
            }));
        });
    });

    it('hides the Books filter when Book rollout flags are disabled', async () => {
        vi.stubEnv('VITE_MATERIAL_BOOKS', 'disabled');
        vi.stubEnv('VITE_BOOK_ACTIVITY_ASSIGN_PLACE_PRESENTATION', 'disabled');

        render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
            />,
        );

        expect(await screen.findByText('Owned Private Test')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Books' })).not.toBeInTheDocument();
        expect(mockDatabaseGet).not.toHaveBeenCalled();
    });

    it('lists owned PDF books under the Books filter and blocks unpublished selections cleanly', async () => {
        vi.stubEnv('VITE_MATERIAL_BOOKS', 'enabled');
        vi.stubEnv('VITE_BOOK_ACTIVITY_ASSIGN_PLACE_PRESENTATION', 'enabled');
        mockDatabaseGet.mockResolvedValue({
            exists: () => true,
            val: () => ({
                'book-draft': { bookId: 'book-draft', bookMode: 'pdf', title: 'Draft PDF Book', status: 'draft-empty' },
                'book-legacy': { bookId: 'book-legacy', bookMode: 'legacy', title: 'Legacy Book', status: 'published' },
                'book-archived': { bookId: 'book-archived', bookMode: 'pdf', title: 'Archived PDF Book', status: 'archived' },
            }),
        });
        const readBookCurrentPublication = vi.fn().mockResolvedValue(null);

        render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                readBookCurrentPublication={readBookCurrentPublication}
            />,
        );

        const booksBtn = await screen.findByRole('button', { name: 'Books' });
        fireEvent.click(booksBtn);
        expect(await screen.findByText('Draft PDF Book')).toBeInTheDocument();
        expect(screen.getByText('PDF Book')).toBeInTheDocument();
        expect(screen.queryByText('Legacy Book')).not.toBeInTheDocument();
        expect(screen.queryByText('Archived PDF Book')).not.toBeInTheDocument();

        fireEvent.click(screen.getByText('Draft PDF Book'));
        fireEvent.click(screen.getByRole('button', { name: /Next/i }));

        await waitFor(() => {
            expect(readBookCurrentPublication).toHaveBeenCalledWith('book-draft');
            expect(toast.warning).toHaveBeenCalledWith(
                'Publish at least one Unit in this Book before assigning it as homework.',
            );
        });
        expect(screen.queryByRole('heading', { name: 'Assign Book Homework' })).not.toBeInTheDocument();
    });

    it('enters Book Homework handoff from a published PDF book, switches units, and supports returning to materials', async () => {
        vi.stubEnv('VITE_MATERIAL_BOOKS', 'enabled');
        vi.stubEnv('VITE_BOOK_ACTIVITY_ASSIGN_PLACE_PRESENTATION', 'enabled');
        mockDatabaseGet.mockResolvedValue({
            exists: () => true,
            val: () => ({
                'book-1': { bookId: 'book-1', bookMode: 'pdf', title: 'Book Preview Fixture', status: 'published' },
            }),
        });
        mockGetClasses.mockResolvedValue([{ id: 'class-1', name: 'Class 1', studentCount: 1 }]);
        mockGetClass.mockResolvedValue({
            id: 'class-1',
            name: 'Class 1',
            students: { 'student-1': { id: 'student-1', name: 'Student 1', status: 'active' } },
        });
        mockLoadBookHomeworkPreviewSource.mockResolvedValue(bookPreviewWorkerSource);
        const readBookCurrentPublication = vi.fn().mockResolvedValue({
            pointer: {
                publicationId: 'publication-1',
                publicationRevision: 1,
                manifestVersionId: 'manifest-1',
                bookRevision: 1,
                sourceSetRevision: 1,
                inputFingerprint: 'fp-1',
                updatedAt: '2026-10-01T00:00:00.000Z',
                updatedByCommandId: 'cmd-1',
            },
            units: [
                { unitKey: 'unit-1', activitySlots: [], pageGroups: [] },
                { unitKey: 'unit-2', activitySlots: [], pageGroups: [] },
            ],
        });

        const firstModal = render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                readBookCurrentPublication={readBookCurrentPublication}
            />,
        );

        fireEvent.click(await screen.findByRole('button', { name: 'Books' }));
        fireEvent.click(await screen.findByText('Book Preview Fixture'));
        fireEvent.click(screen.getByRole('button', { name: /Next/i }));

        expect(await screen.findByRole('heading', { name: 'Assign Book Homework' })).toBeInTheDocument();
        expect(mockTrackAction).toHaveBeenCalledWith('selectBookHomeworkMaterial', {
            bookId: 'book-1',
            unitCount: 2,
        });

        const unitSelect = screen.getByLabelText('Published unit');
        expect(unitSelect).toHaveValue('unit-1');
        fireEvent.change(unitSelect, { target: { value: 'unit-2' } });
        expect(unitSelect).toHaveValue('unit-2');

        fireEvent.change(screen.getByLabelText('Book Homework class'), { target: { value: 'class-1' } });
        fireEvent.click(await screen.findByLabelText('Student 1'));
        fireEvent.click(screen.getByRole('button', { name: /Load Preview/i }));

        await waitFor(() => {
            expect(mockLoadBookHomeworkPreviewSource).toHaveBeenCalledWith(expect.objectContaining({
                bookId: 'book-1',
                target: { kind: 'unit', bookId: 'book-1', nodeKey: 'unit-2' },
                classId: 'class-1',
                selectedRecipientIds: ['student-1'],
            }));
        });

        fireEvent.click(screen.getByRole('button', { name: 'Cancel preview' }));
        expect(toast.info).toHaveBeenCalled();
        firstModal.unmount();

        render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                readBookCurrentPublication={readBookCurrentPublication}
            />,
        );
        fireEvent.click(await screen.findByRole('button', { name: 'Books' }));
        fireEvent.click(await screen.findByText('Book Preview Fixture'));
        fireEvent.click(screen.getByRole('button', { name: /Next/i }));
        expect(await screen.findByRole('heading', { name: 'Assign Book Homework' })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /Back to materials/i }));
        expect(await screen.findByRole('heading', { name: 'Select Material' })).toBeInTheDocument();
    });

    it('falls back to all materials when preselectedMaterialFilter is book while Books picker is disabled', async () => {
        vi.stubEnv('VITE_MATERIAL_BOOKS', 'disabled');
        vi.stubEnv('VITE_BOOK_ACTIVITY_ASSIGN_PLACE_PRESENTATION', 'disabled');

        render(
            <HomeworkCreateModal
                isOpen={true}
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                preselectedMaterialFilter="book"
            />,
        );

        expect(await screen.findByText('Owned Private Test')).toBeInTheDocument();
        expect(screen.getByText('Shared Public Test')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Books' })).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'All' })).toHaveClass('is-active');
    });

    it('adapts the progress stepper when material is preselected and removes dead Writing controls', async () => {
        render(
            <HomeworkCreateModal
                isOpen
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                preselectedTarget={{ type: 'class', classId: 'class-1', className: 'IELTS Writing' }}
                skipTargetSelection
                batchProgress={{ current: 2, total: 3 }}
                preselectedMaterial={{
                    id: 'writing-1',
                    title: 'IELTS Writing Task 1 & 2',
                    type: 'test',
                    skill: 'writing',
                    questionCount: 2,
                }}
            />,
        );

        expect(await screen.findByText(/Material 2 of 3/)).toBeInTheDocument();
        const nav = screen.getByRole('navigation', { name: 'Assignment progress' });
        expect(within(nav).queryByText('Material')).not.toBeInTheDocument();
        expect(within(nav).queryByText('Target')).not.toBeInTheDocument();
        expect(within(nav).getByText('Configure')).toBeInTheDocument();
        expect(within(nav).getByText('Review')).toBeInTheDocument();

        // Dead Writing word-minimum toggle is removed
        expect(screen.queryByText(/Enforce word minimum/i)).not.toBeInTheDocument();

        // One-click due-date preset enables Next immediately
        fireEvent.click(screen.getByRole('button', { name: '+3 days' }));
        fireEvent.click(screen.getByRole('button', { name: 'Next →' }));

        expect(await screen.findByRole('heading', { name: 'Review Assignment' })).toBeInTheDocument();
        // Writing Review hides Feedback Timing
        expect(screen.queryByText('Feedback')).not.toBeInTheDocument();
    });

    it('runs THCS assignment in-shell without stacking a second modal overlay', async () => {
        mockGetClasses.mockResolvedValue([{ id: 'class-1', name: 'Grade 9A', studentCount: 20 }]);
        mockGetAllTests.mockResolvedValue([
            {
                id: 'thcs-in-shell',
                testType: 'THCS-THPT',
                ownerId: 'teacher-1',
                metadata: { title: 'Midterm Grade 9', gradeLevel: 9, duration: 45 },
                sections: [{ questions: [{ id: 'q1' }] }],
            },
        ]);

        render(
            <HomeworkCreateModal
                isOpen
                onClose={vi.fn()}
                onSuccess={vi.fn()}
            />,
        );

        fireEvent.click(await screen.findByText('Midterm Grade 9'));
        fireEvent.click(screen.getByRole('button', { name: 'Next →' }));

        // Single modal dialog remains — Split Desk shows Audience + Schedule + THCS Optional settings together
        expect(screen.getAllByRole('dialog')).toHaveLength(1);
        expect(await screen.findByText('Grade 9A')).toBeInTheDocument();
        expect(await screen.findByText('Timer Mode')).toBeInTheDocument();
        expect(screen.getAllByRole('dialog')).toHaveLength(1);
    });

    it('hides the embedded THCS form CSS rule cleanly when [hidden] is set during Review', () => {
        const css = readFileSync(resolve(__dirname, './HomeworkCreateModal.css'), 'utf8');
        expect(css).toMatch(/\.hw-step-content\[hidden\]\s*\{[^}]*display:\s*none;/);
    });

    it('closes only the topmost nested HomeworkModalShell when pressing Escape', () => {
        const onParentClose = vi.fn();
        const onChildClose = vi.fn();

        const { rerender } = render(
            <>
                <HomeworkModalShell isOpen={true} onClose={onParentClose} title="Parent Modal">
                    <button type="button">Parent Action</button>
                </HomeworkModalShell>
                <HomeworkModalShell isOpen={true} onClose={onChildClose} title="Child Modal">
                    <button type="button">Child Action</button>
                </HomeworkModalShell>
            </>,
        );

        fireEvent.keyDown(window, { key: 'Escape' });
        expect(onChildClose).toHaveBeenCalledTimes(1);
        expect(onParentClose).not.toHaveBeenCalled();

        rerender(
            <>
                <HomeworkModalShell isOpen={true} onClose={onParentClose} title="Parent Modal">
                    <button type="button">Parent Action</button>
                </HomeworkModalShell>
                <HomeworkModalShell isOpen={false} onClose={onChildClose} title="Child Modal">
                    <button type="button">Child Action</button>
                </HomeworkModalShell>
            </>,
        );

        fireEvent.keyDown(window, { key: 'Escape' });
        expect(onParentClose).toHaveBeenCalledTimes(1);
    });

    it('shows aggregate bulk review list, Create N Assignments CTA, per-row Edit, and Previous material back navigation', async () => {
        const onPreviousMaterial = vi.fn();
        const onEditBatchItem = vi.fn();
        const priorDue = Date.parse('2026-09-10T16:59:00.000Z');

        render(
            <HomeworkCreateModal
                isOpen
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                preselectedTarget={{ type: 'class', classId: 'class-1', className: 'IELTS 6.5' }}
                skipTargetSelection
                batchProgress={{ current: 2, total: 2 }}
                batchCurrentIndex={1}
                onPreviousMaterial={onPreviousMaterial}
                onEditBatchItem={onEditBatchItem}
                configuredBatchItems={[
                    {
                        materialId: 'test-1',
                        materialTitle: 'Cambridge 18 Reading Test 1',
                        materialType: 'test',
                        materialSkill: 'reading',
                        target: { type: 'class', classId: 'class-1', className: 'IELTS 6.5' },
                        dueDate: new Date(priorDue),
                        config: {
                            timerMinutes: 60,
                            maxAttempts: 2,
                            feedbackTiming: 'after_completion',
                            lateSubmissionAllowed: false,
                        },
                    },
                ]}
                preselectedMaterial={{
                    id: 'test-2',
                    title: 'Cambridge 18 Listening Test 2',
                    type: 'test',
                    skill: 'listening',
                    questionCount: 40,
                }}
            />,
        );

        const prevBtn = await screen.findByRole('button', { name: /Previous material/i });
        fireEvent.click(prevBtn);
        expect(onPreviousMaterial).toHaveBeenCalledTimes(1);

        fireEvent.click(screen.getByRole('button', { name: '+3 days' }));
        fireEvent.click(screen.getByRole('button', { name: 'Next →' }));

        expect(await screen.findByRole('heading', { name: 'Review 2 Assignments' })).toBeInTheDocument();
        expect(screen.getByText('Cambridge 18 Reading Test 1')).toBeInTheDocument();
        expect(screen.getAllByText('Cambridge 18 Listening Test 2').length).toBeGreaterThanOrEqual(1);
        expect(screen.getByRole('button', { name: 'Create 2 Assignments' })).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Edit Cambridge 18 Reading Test 1' }));
        expect(onEditBatchItem).toHaveBeenCalledWith(
            0,
            expect.objectContaining({ materialId: 'test-2' }),
        );
    });

    it('supports returning from Book preview back to Recipients without clearing selected students', async () => {
        mockGetClasses.mockResolvedValue([{ id: 'class-1', name: 'Book Class', studentCount: 2 }]);
        mockGetClass.mockResolvedValue({
            students: {
                'student-1': { id: 'student-1', name: 'Ada', email: 'ada@test.com', status: 'active' },
                'student-2': { id: 'student-2', name: 'Lin', email: 'lin@test.com', status: 'active' },
            },
        });
        mockLoadBookHomeworkPreviewSource.mockResolvedValue(bookPreviewSource);

        render(
            <HomeworkCreateModal
                isOpen
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                bookHomeworkHandoff={{
                    bookId: 'book-1',
                    unitKey: 'unit-1',
                    bookTitle: 'Book Preview Fixture',
                }}
                loadBookHomeworkPreviewSource={mockLoadBookHomeworkPreviewSource}
            />,
        );

        fireEvent.change(await screen.findByLabelText('Book Homework class'), { target: { value: 'class-1' } });
        fireEvent.click(await screen.findByLabelText(/Ada/i));
        fireEvent.click(screen.getByRole('button', { name: /Load Preview/i }));

        const backToRecipients = await screen.findByRole('button', { name: '← Recipients' });
        expect(backToRecipients.closest('.hw-modal-footer')).not.toBeNull();
        expect(document.querySelector('.book-homework-preview__actions')).toBeNull();
        fireEvent.click(backToRecipients);

        expect(await screen.findByLabelText(/Ada/i)).toBeChecked();
        expect(screen.getByRole('button', { name: /Load Preview/i })).toBeEnabled();
    });

    it('defaults Available From to 00:00 on future dates and Due Date to 23:59 on the open range calendar', async () => {
        render(
            <HomeworkCreateModal
                isOpen
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                preselectedTarget={{ type: 'class', classId: 'class-1', className: 'IELTS 7.0' }}
                skipTargetSelection
                preselectedMaterial={{
                    id: 'reading-default-time',
                    title: 'Reading Time Defaults',
                    type: 'test',
                    skill: 'reading',
                    questionCount: 10,
                }}
            />,
        );

        // Start is preselected to Now; retargeting Available From to a future date defaults to 00:00
        fireEvent.click(await screen.findByRole('button', { name: /Available From/i }));
        fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
        fireEvent.click(screen.getByRole('button', { name: /^10 / }));
        expect(screen.getByLabelText('Available From time')).toHaveValue('00:00');

        // Next click immediately sets Due Date at 23:59 and highlights the range
        fireEvent.click(screen.getByRole('button', { name: /^15 / }));
        expect(screen.getByLabelText('Due Date time')).toHaveValue('23:59');
        expect(screen.getByRole('button', { name: /^12 .*\(Within assignment window\)/ })).toHaveClass('is-in-range');
    });

    it('shows footer readiness hints without untouched red alerts and locks rapid double-click Next', async () => {
        let resolveConfigure: ((value: boolean) => void) | undefined;
        const onConfigureNext = vi.fn(
            () =>
                new Promise<boolean>((resolve) => {
                    resolveConfigure = resolve;
                }),
        );

        render(
            <HomeworkCreateModal
                isOpen
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                preselectedTarget={{ type: 'class', classId: 'class-1', className: 'IELTS 7.0' }}
                skipTargetSelection
                nextButtonLabel="Next material →"
                onConfigureNext={onConfigureNext}
                preselectedMaterial={{
                    id: 'writing-hint-lock',
                    title: 'Writing Hint & Lock Test',
                    type: 'test',
                    skill: 'writing',
                    questionCount: 2,
                }}
            />,
        );

        // Untouched Config step shows subtle footer readiness hint, NOT a red role="alert" error banner
        expect(await screen.findByRole('status')).toHaveTextContent('Due date is required.');
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Next material →' })).toBeDisabled();

        // Invalid numeric draft shows inline field alert and keeps Next disabled
        fireEvent.click(screen.getByRole('button', { name: '+3 days' }));
        fireEvent.change(screen.getByLabelText(/Time Limit/i), { target: { value: '12.5' } });
        expect(screen.getByRole('alert')).toHaveTextContent(/positive whole number/i);
        expect(screen.getByRole('button', { name: 'Next material →' })).toBeDisabled();

        // Clearing invalid numeric input enables Next and clears readiness hint
        fireEvent.change(screen.getByLabelText(/Time Limit/i), { target: { value: '45' } });
        const nextBtn = screen.getByRole('button', { name: 'Next material →' });
        expect(nextBtn).toBeEnabled();

        // Rapid double-click invokes onConfigureNext only once while in flight
        fireEvent.click(nextBtn);
        fireEvent.click(nextBtn);
        expect(onConfigureNext).toHaveBeenCalledTimes(1);

        resolveConfigure?.(true);
        await waitFor(() => expect(screen.getByRole('button', { name: 'Next material →' })).toBeEnabled());
    });

    it('resets embedded THCS settings on material switch without losing the selected target', async () => {
        mockGetAllTests.mockResolvedValue([
            {
                id: 'thcs-a',
                title: 'THCS Test A',
                testType: 'THCS-THPT',
                ownerId: 'teacher-1',
                questions: [{ id: 'q1' }],
                metadata: { duration: 45, gradeLevel: 9 },
            },
            {
                id: 'thcs-b',
                title: 'THCS Test B',
                testType: 'THCS-THPT',
                ownerId: 'teacher-1',
                questions: [{ id: 'q1' }],
                metadata: { duration: 60, gradeLevel: 10 },
            },
        ]);
        mockGetClasses.mockResolvedValue([{ id: 'class-1', name: 'Grade 9A', studentCount: 25 }]);

        render(<HomeworkCreateModal isOpen onClose={vi.fn()} onSuccess={vi.fn()} />);

        // Pick THCS Test A -> Split Desk (single class auto-selected)
        fireEvent.click(await screen.findByText('THCS Test A'));
        fireEvent.click(screen.getByRole('button', { name: 'Next →' }));

        // No untouched red error banner on THCS Split Desk; footer shows readiness hint
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.getByRole('status')).toHaveTextContent('Due date is required.');

        const instructionsBox = await screen.findByLabelText(/Instructions for Students/i);
        fireEvent.change(instructionsBox, { target: { value: 'Custom note for Test A' } });
        expect(instructionsBox).toHaveValue('Custom note for Test A');

        // Go back to Material via stepper, pick THCS Test B, return to Split Desk
        fireEvent.click(screen.getByRole('button', { name: /Material/i }));
        fireEvent.click(await screen.findByText('THCS Test B'));
        fireEvent.click(screen.getByRole('button', { name: 'Next →' }));

        // Test A's stale instructions were reset, AND Class 1 target stayed intact (no target deadlock)
        const resetInstructionsBox = await screen.findByLabelText(/Instructions for Students/i);
        expect(resetInstructionsBox).toHaveValue('');
        fireEvent.click(screen.getByRole('button', { name: '+3 days' }));
        await waitFor(() => expect(screen.getByRole('button', { name: 'Assign Homework' })).toBeEnabled());
    });

    it('includes position: fixed focusable controls inside HomeworkModalShell Tab trap', () => {
        render(
            <HomeworkModalShell isOpen onClose={vi.fn()} title="Fixed Trap Dialog">
                <button type="button">First Button</button>
                <button type="button" style={{ position: 'fixed', top: 20, left: 20 }}>
                    Fixed Control
                </button>
            </HomeworkModalShell>,
        );

        const closeBtn = screen.getByRole('button', { name: 'Close dialog' });
        const fixedBtn = screen.getByRole('button', { name: 'Fixed Control' });
        closeBtn.focus();

        // Shift+Tab from first focusable wraps to the last focusable (the fixed-position button)
        fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
        expect(document.activeElement).toBe(fixedBtn);
    });

    it('isolates lower stacked HomeworkModalShell overlays via aria-hidden and restores them on close', () => {
        const { rerender } = render(
            <>
                <HomeworkModalShell isOpen onClose={vi.fn()} title="Parent Dialog" overlayClassName="parent-shell">
                    <p>Parent body</p>
                </HomeworkModalShell>
                <HomeworkModalShell isOpen onClose={vi.fn()} title="Child Dialog" overlayClassName="child-shell">
                    <p>Child body</p>
                </HomeworkModalShell>
            </>,
        );

        const parentOverlay = document.querySelector('.parent-shell') as HTMLElement;
        const childOverlay = document.querySelector('.child-shell') as HTMLElement;
        expect(parentOverlay).toHaveAttribute('aria-hidden', 'true');
        expect(childOverlay).not.toHaveAttribute('aria-hidden');

        rerender(
            <>
                <HomeworkModalShell isOpen onClose={vi.fn()} title="Parent Dialog" overlayClassName="parent-shell">
                    <p>Parent body</p>
                </HomeworkModalShell>
                <HomeworkModalShell isOpen={false} onClose={vi.fn()} title="Child Dialog" overlayClassName="child-shell">
                    <p>Child body</p>
                </HomeworkModalShell>
            </>,
        );

        expect(parentOverlay).not.toHaveAttribute('aria-hidden');
    });

    it('preserves standard anti-cheat preset when carried into an embedded THCS bulk material', async () => {
        render(
            <HomeworkCreateModal
                isOpen
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                preselectedMaterialId="thcs-carry-1"
                preselectedMaterialFilter="thcs-test"
                preselectedMaterial={{
                    id: 'thcs-carry-1',
                    title: 'THCS Carry Test',
                    type: 'thcs-test',
                    gradeLevel: 9,
                    questionCount: 1,
                }}
                preselectedContentRef={{
                    contentKind: 'thcs_test',
                    contentId: 'thcs-carry-1',
                    title: 'THCS Carry Test',
                }}
                preselectedTarget={{ type: 'class', classId: 'class-1', className: 'Class 1' }}
                skipTargetSelection
                initialDraft={{
                    dueDate: new Date('2026-12-10T23:59:00'),
                    antiCheatConfig: {
                        preset: 'standard',
                        detectTabSwitch: true,
                        detectCopyPaste: true,
                        detectRightClick: true,
                        detectFullscreenExit: false,
                        detectKeyboardShortcuts: true,
                        enableStudentWarnings: true,
                        enableAutoSubmit: true,
                        autoSubmitThreshold: 5,
                        requireFullscreen: false,
                        shuffleQuestions: true,
                        shuffleOptions: true,
                        nullifyRemainingAttempts: false,
                    },
                }}
            />,
        );

        const antiCheatSelect = await screen.findByLabelText(/Anti-Cheat Preset/i);
        expect(antiCheatSelect).toHaveValue('standard');
        expect(screen.getByText(/1 question/)).toBeInTheDocument();
    });

    it('opens inline student search immediately without an intermediate Select Students step and assigns directly from Split Desk', async () => {
        const createHomeworkAssignment = vi.fn(async () => 'homework-inline-students');
        mockGetClasses.mockResolvedValue([{ id: 'class-1', name: 'IELTS 6.5', studentCount: 2 }]);
        mockGetClass.mockResolvedValue({
            id: 'class-1',
            name: 'IELTS 6.5',
            students: {
                'student-1': { uid: 'student-1', name: 'Nguyen Minh Anh', email: 'minhanh@school.edu' },
                'student-2': { uid: 'student-2', name: 'Tran Bao Long', email: 'baolong@school.edu' },
            },
        });

        render(
            <HomeworkCreateModal
                isOpen
                onClose={vi.fn()}
                onSuccess={vi.fn()}
                preselectedMaterial={{
                    id: 'reading-inline-1',
                    title: 'Cambridge 18 Reading 1',
                    type: 'test',
                    skill: 'reading',
                    questionCount: 40,
                }}
                createHomeworkAssignment={createHomeworkAssignment}
            />,
        );

        // Optional settings starts collapsed with live summary readout
        const optionalSummary = await screen.findByText('Optional settings');
        const detailsEl = optionalSummary.closest('details');
        expect(detailsEl).not.toBeNull();
        expect(detailsEl).not.toHaveAttribute('open');

        // Switching to Students immediately renders inline search box (no intermediate Select Students button)
        fireEvent.click(screen.getByLabelText(/Students/i));
        expect(screen.queryByRole('button', { name: /Select Students/i })).not.toBeInTheDocument();
        expect(screen.getByLabelText('Search students')).toBeInTheDocument();

        fireEvent.click(await screen.findByLabelText('Nguyen Minh Anh'));
        fireEvent.click(screen.getByRole('button', { name: '+1 week' }));
        fireEvent.click(screen.getByRole('button', { name: 'Assign Homework' }));

        await waitFor(() => {
            expect(createHomeworkAssignment).toHaveBeenCalledWith(
                expect.objectContaining({
                    materialId: 'reading-inline-1',
                    target: {
                        type: 'students',
                        studentIds: ['student-1'],
                        studentNames: ['Nguyen Minh Anh'],
                    },
                }),
            );
        });
    });

    it('settles Book Homework recovery via scoped bookRecoveryStore even when modal unmounts mid-flight', async () => {
        let rejectInFlight!: (err: Error) => void;
        vi.mocked(createBookHomeworkAssignmentViaWorker)
            .mockImplementationOnce(
                () =>
                    new Promise((_resolve, reject) => {
                        rejectInFlight = reject;
                    }),
            )
            .mockResolvedValueOnce({
                status: 'committed',
                assignmentId: 'assignment-store-retried',
                operationId: '00000000-0000-4000-8000-000000000099',
                state: 'committed',
                visibility: 'committed',
                recipientCount: 1,
                committedRecipientCount: 1,
                revision: 2,
            });

        const store = createBookRecoveryStore();
        const onSuccess = vi.fn();
        const Host = () => {
            const [open, setOpen] = useState(true);
            return (
                <>
                    {open ? (
                        <HomeworkCreateModal
                            isOpen
                            onClose={() => setOpen(false)}
                            onSuccess={onSuccess}
                            preselectedBookHomework={bookPreviewWorkerSource}
                            bookRecoveryStore={store}
                        />
                    ) : null}
                    <button type="button" onClick={() => setOpen(false)}>Unmount modal</button>
                    <button type="button" onClick={() => setOpen(true)}>Remount modal</button>
                </>
            );
        };

        render(<Host />);
        fireEvent.change(screen.getByLabelText('Due Date'), { target: { value: '2026-08-01T12:00' } });
        fireEvent.click(screen.getByRole('button', { name: /confirm preview/i }));
        await waitFor(() => expect(store.getState()?.outcome).toBe('pending'));
        const submittedAssignmentId = store.getState()!.assignmentId;

        // Unmount modal while Worker call is still pending
        fireEvent.click(screen.getByRole('button', { name: 'Unmount modal' }));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

        // Worker fails after unmount -> store still settles pending -> ambiguous
        rejectInFlight(new Error('Network interrupted after unmount'));
        await waitFor(() => expect(store.getState()?.outcome).toBe('ambiguous'));
        expect(store.getState()?.assignmentId).toBe(submittedAssignmentId);

        // Remount modal -> picks up settled ambiguous recovery and retries exact command identity
        fireEvent.click(screen.getByRole('button', { name: 'Remount modal' }));
        fireEvent.click(await screen.findByRole('button', { name: /Retry exact assignment/i }));

        await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
        expect(onSuccess).toHaveBeenCalledWith(submittedAssignmentId);
        expect(store.getState()).toBeNull();
        expect(vi.mocked(createBookHomeworkAssignmentViaWorker)).toHaveBeenCalledTimes(2);
        const firstCmd = vi.mocked(createBookHomeworkAssignmentViaWorker).mock.calls[0][0];
        const secondCmd = vi.mocked(createBookHomeworkAssignmentViaWorker).mock.calls[1][0];
        expect(secondCmd.assignmentId).toBe(firstCmd.assignmentId);
    });

    it('clears handoff recovery preview on Back to Recipients and allocates a fresh command for changed recipients', async () => {
        mockGetClasses.mockResolvedValue([{ id: 'class-1', name: 'Book Class', studentCount: 2 }]);
        mockGetClass.mockResolvedValue({
            students: {
                'student-1': { id: 'student-1', name: 'Ada', email: 'ada@test.com', status: 'active' },
                'student-2': { id: 'student-2', name: 'Lin', email: 'lin@test.com', status: 'active' },
            },
        });
        mockLoadBookHomeworkPreviewSource.mockImplementation(async ({ classId, selectedRecipientIds }) => ({
            ...bookPreviewWorkerSource,
            classId,
            selectedRecipientIds,
        }));
        vi.mocked(createBookHomeworkAssignmentViaWorker)
            .mockRejectedValueOnce(new Error('Network interrupted'))
            .mockResolvedValueOnce({
                status: 'committed',
                assignmentId: 'assignment-new-recipients',
                operationId: '00000000-0000-4000-8000-000000000099',
                state: 'committed',
                visibility: 'committed',
                recipientCount: 2,
                committedRecipientCount: 2,
                revision: 1,
            });

        const store = createBookRecoveryStore();
        const onSuccess = vi.fn();

        render(
            <HomeworkCreateModal
                isOpen
                onClose={vi.fn()}
                onSuccess={onSuccess}
                bookHomeworkHandoff={{
                    bookId: 'book-1',
                    unitKey: 'unit-1',
                    bookTitle: 'Book Preview Fixture',
                }}
                bookRecoveryStore={store}
                loadBookHomeworkPreviewSource={mockLoadBookHomeworkPreviewSource}
            />,
        );

        fireEvent.change(await screen.findByLabelText('Book Homework class'), { target: { value: 'class-1' } });
        fireEvent.click(await screen.findByLabelText(/Ada/i));
        fireEvent.click(screen.getByRole('button', { name: /Load Preview/i }));

        fireEvent.change(await screen.findByLabelText('Due Date'), { target: { value: '2026-08-01T12:00' } });
        fireEvent.click(screen.getByRole('button', { name: /confirm preview/i }));
        expect(await screen.findByRole('button', { name: /Retry exact assignment/i })).toBeInTheDocument();
        const firstCmd = vi.mocked(createBookHomeworkAssignmentViaWorker).mock.calls[0][0];

        // Returning to Recipients invalidates the preview and hides the stale recovery banner
        fireEvent.click(screen.getByRole('button', { name: '← Recipients' }));
        expect(await screen.findByLabelText(/Lin/i)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Retry exact assignment/i })).not.toBeInTheDocument();

        // Changing recipients and loading a fresh preview allocates a new command identity
        fireEvent.click(screen.getByLabelText(/Lin/i));
        fireEvent.click(screen.getByRole('button', { name: /Load Preview/i }));
        fireEvent.change(await screen.findByLabelText('Due Date'), { target: { value: '2026-08-01T12:00' } });
        expect(screen.queryByRole('button', { name: /Retry exact assignment/i })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /confirm preview/i }));

        await waitFor(() => expect(createBookHomeworkAssignmentViaWorker).toHaveBeenCalledTimes(2));
        const secondCmd = vi.mocked(createBookHomeworkAssignmentViaWorker).mock.calls[1][0];
        expect(secondCmd.assignmentId).not.toBe(firstCmd.assignmentId);
        await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(secondCmd.assignmentId));
    });
});
