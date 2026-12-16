import React from 'react';
import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AdminMaterialsWorkspace } from './AdminMaterialsWorkspace';

const mockGet = vi.fn();
const mockRef = vi.fn((_db: unknown, path?: string) => ({ path: path ?? '' }));
const mockSet = vi.fn();
const mockRemove = vi.fn();
const mockUpdate = vi.fn();
const mockGetAllUsersSecure = vi.fn();
const mockLogAuditEvent = vi.fn();
const mockDeleteTestFromFirebase = vi.fn();
const mockUpdateTestInFirebase = vi.fn();
const mockListPublicBookReviewQueue = vi.fn();
const mockApprovePublicBook = vi.fn();
const mockArchiveReadingV2PassageMaterial = vi.fn();
const mockRestoreReadingV2PassageMaterial = vi.fn();
const mockArchiveListeningV2MaterialViaWorker = vi.fn();
const mockRestoreListeningV2PartViaWorker = vi.fn();
const mockReturnPublicBookToPrivate = vi.fn();
const mockUpdateBookMetadata = vi.fn();

vi.mock('firebase/database', () => ({
    get: (...args: unknown[]) => mockGet(...args),
    ref: (...args: unknown[]) => mockRef(...(args as [unknown, string | undefined])),
    set: (...args: unknown[]) => mockSet(...args),
    remove: (...args: unknown[]) => mockRemove(...args),
    update: (...args: unknown[]) => mockUpdate(...args),
}));

vi.mock('../../services/firebase', () => ({
    database: { __mock: true },
}));

vi.mock('../../services/userService', () => ({
    getAllUsersSecure: (...args: unknown[]) => mockGetAllUsersSecure(...args),
}));

vi.mock('../../services/auditService', () => ({
    logAuditEvent: (...args: unknown[]) => mockLogAuditEvent(...args),
}));

vi.mock('../../services/testStorage', () => ({
    deleteTestFromFirebase: (...args: unknown[]) => mockDeleteTestFromFirebase(...args),
    updateTestInFirebase: (...args: unknown[]) => mockUpdateTestInFirebase(...args),
}));

vi.mock('../../services/materialCatalog/materialBooks.service', () => ({
    createMaterialBooksRepository: () => ({
        refreshPublicReadiness: vi.fn().mockResolvedValue(undefined),
        readBook: vi.fn().mockResolvedValue({ bookId: 'book-1', bookMode: 'materials' }),
        listBookNodes: vi.fn().mockResolvedValue([]),
    }),
    listPublicBookReviewQueue: (...args: unknown[]) => mockListPublicBookReviewQueue(...args),
    approvePublicBook: (...args: unknown[]) => mockApprovePublicBook(...args),
    rejectPublicBookReview: vi.fn(),
    returnPublicBookToPrivate: (...args: unknown[]) => mockReturnPublicBookToPrivate(...args),
    updateBookMetadata: (...args: unknown[]) => mockUpdateBookMetadata(...args),
    PublicBookReadinessRefreshError: class PublicBookReadinessRefreshError extends Error {},
}));

vi.mock('../../services/reading-v2/readingV2PassageArchive.service', () => ({
    archiveReadingV2PassageMaterial: (...args: unknown[]) =>
        mockArchiveReadingV2PassageMaterial(...args),
    restoreReadingV2PassageMaterial: (...args: unknown[]) =>
        mockRestoreReadingV2PassageMaterial(...args),
}));

vi.mock('../../services/listening-v2/listeningV2ArchiveClient', () => ({
    archiveListeningV2MaterialViaWorker: (...args: unknown[]) =>
        mockArchiveListeningV2MaterialViaWorker(...args),
    restoreListeningV2PartViaWorker: (...args: unknown[]) =>
        mockRestoreListeningV2PartViaWorker(...args),
}));

vi.mock('../../services/materialCatalog/testTypeConfig.service', () => ({
    DEFAULT_MATERIAL_TEST_TYPES: [],
    createMaterialTestTypeConfigRepository: () => ({
        listTestTypes: vi.fn().mockResolvedValue([]),
        writeTestType: vi.fn().mockResolvedValue(undefined),
    }),
    sortMaterialTestTypesByDisplayOrder: (list: unknown[]) => list,
    createTestType: vi.fn(),
    updateTestType: vi.fn(),
    deactivateTestType: vi.fn(),
}));

vi.mock('../../services/courseTypeService', () => ({
    getCourseTypes: vi.fn().mockResolvedValue([]),
    getPendingTypeRequests: vi.fn().mockResolvedValue([]),
    approveCourseType: vi.fn().mockResolvedValue(undefined),
    rejectCourseType: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../hooks/useAuth', () => ({
    useAuth: () => ({
        user: { uid: 'admin-1', getIdToken: vi.fn().mockResolvedValue('token') },
        profile: { role: 'super_admin', displayName: 'Super Admin' },
    }),
}));

vi.mock('../../hooks/useSecureService', () => ({
    useSecureService: () => ({
        authContext: { userId: 'admin-1', userRole: 'super_admin', activeRole: 'super_admin', roles: ['super_admin'] },
    }),
}));

vi.mock('../../components/modern/ToastNotification', () => ({
    toast: {
        success: vi.fn(),
        error: vi.fn(),
        warning: vi.fn(),
        info: vi.fn(),
    },
}));

beforeAll(() => {
    if (!HTMLDialogElement.prototype.showModal) {
        HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
            this.setAttribute('open', '');
        };
    }
    if (!HTMLDialogElement.prototype.close) {
        HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
            this.removeAttribute('open');
        };
    }
    if (!HTMLElement.prototype.scrollIntoView) {
        HTMLElement.prototype.scrollIntoView = vi.fn();
    }
});

describe('AdminMaterialsWorkspace', () => {
    beforeEach(() => {
        vi.clearAllMocks();

        mockGet.mockImplementation(async (targetRef: { path: string }) => {
            if (targetRef.path === 'reading_v2/material_metadata') {
                return {
                    val: () => ({
                        'rv2-1': {
                            title: 'Cambridge Passage 1',
                            ownerId: 'teacher-1',
                            visibility: 'public',
                            materialKind: 'reading-passage',
                            state: 'published',
                            publishedSnapshotVersionId: 'snap-1',
                            materialRevision: 1,
                            updatedAt: 1730000000000,
                        },
                    }),
                };
            }
            if (targetRef.path === 'listening_v2/material_metadata') {
                return {
                    val: () => ({
                        'lv2-1': {
                            title: 'IELTS Listening Section 4',
                            ownerId: 'teacher-1',
                            visibility: 'private',
                            updatedAt: 1730001000000,
                        },
                    }),
                };
            }
            if (targetRef.path === 'material_catalog/books') {
                return {
                    val: () => ({
                        'book-1': {
                            metadata: {
                                title: 'Grammar Essentials Book',
                                ownerId: 'teacher-1',
                                visibility: 'public-library-published',
                                updatedAt: '2026-10-01T08:00:00.000Z',
                            },
                        },
                    }),
                };
            }
            if (targetRef.path === 'tests') {
                return {
                    val: () => ({
                        'writing-1': {
                            title: 'Task 2 Opinion Essay',
                            type: 'ielts',
                            skill: 'writing',
                            ownerId: 'teacher-1',
                            visibility: 'public',
                            updatedAt: 1730002000000,
                        },
                        'quiz-legacy-1': {
                            title: 'Retired Quiz Game',
                            type: 'quiz',
                            ownerId: 'teacher-1',
                            questions: [{ id: 'q1', text: '2+2?' }],
                        },
                    }),
                };
            }
            if (targetRef.path === 'course_materials') {
                return {
                    val: () => ({
                        cm1: { courseId: 'course-1', materialId: 'writing-1' },
                    }),
                };
            }
            return { val: () => null };
        });

        mockGetAllUsersSecure.mockResolvedValue([
            { uid: 'teacher-1', displayName: 'Ms. Linh', email: 'linh@school.edu', role: 'teacher' },
        ]);

        mockListPublicBookReviewQueue.mockResolvedValue([
            {
                id: 'book-review-1',
                bookId: 'book-review-1',
                bookMode: 'structured',
                ownerId: 'teacher-1',
                title: 'Vocabulary Builder Vol. 1',
                authors: ['Ms. Linh'],
                visibility: 'public-library-pending-review',
                status: 'ready',
                testTypeIds: ['ielts'],
                testTypes: [{ testTypeId: 'ielts', label: 'IELTS', shortLabel: 'IELTS', active: true }],
                tags: [],
                updatedAt: '2026-10-10T09:00:00.000Z',
                isOwner: false,
            },
        ]);

        mockApprovePublicBook.mockResolvedValue({ bookId: 'book-review-1' });
        mockUpdateTestInFirebase.mockResolvedValue({ success: true });
        mockArchiveReadingV2PassageMaterial.mockResolvedValue({
            changedPaths: ['reading_v2/material_metadata/rv2-1/state'],
        });
        mockRestoreReadingV2PassageMaterial.mockResolvedValue({
            changedPaths: [],
            title: 'Cambridge Passage 1',
        });
        mockArchiveListeningV2MaterialViaWorker.mockResolvedValue({
            materialId: 'lv2-1',
            materialKind: 'listening-v2-full-test',
            archivedAt: '2026-10-01T09:00:00.000Z',
            archivedDerivedPartIds: [],
        });
        mockReturnPublicBookToPrivate.mockResolvedValue({});
        mockUpdateBookMetadata.mockResolvedValue({});
    });

    it('renders multi-family catalog rows, filters by family, and blocks unsafe permanent delete when linked to a course', async () => {
        render(
            <MemoryRouter initialEntries={['/admin/materials?tab=catalog']}>
                <AdminMaterialsWorkspace />
            </MemoryRouter>
        );

        expect(await screen.findByText('Cambridge Passage 1')).toBeInTheDocument();
        expect(screen.getByText('IELTS Listening Section 4')).toBeInTheDocument();
        expect(screen.getByText('Grammar Essentials Book')).toBeInTheDocument();
        expect(screen.getByText('Task 2 Opinion Essay')).toBeInTheDocument();
        expect(screen.queryByText('Retired Quiz Game')).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Writing' }));
        expect(screen.getByText('Task 2 Opinion Essay')).toBeInTheDocument();
        expect(screen.queryByText('Cambridge Passage 1')).not.toBeInTheDocument();

        fireEvent.click(screen.getByText('Task 2 Opinion Essay'));

        const inspector = await screen.findByRole('dialog', { name: 'Task 2 Opinion Essay' });
        expect(
            within(inspector).getByText(/Permanent delete blocked by course dependencies/i)
        ).toBeInTheDocument();
        expect(
            within(inspector).getByRole('button', { name: /Delete Permanently/i })
        ).toBeDisabled();

        fireEvent.click(within(inspector).getByRole('button', { name: 'Archive' }));
        await waitFor(() => {
            expect(mockUpdateTestInFirebase).toHaveBeenCalledWith(
                'writing-1',
                expect.objectContaining({
                    isPublic: false,
                    isPublished: false,
                    state: 'archived',
                })
            );
        });
    });

    it('routes Reading V2 passage archive through archiveReadingV2PassageMaterial and disables permanent delete', async () => {
        render(
            <MemoryRouter initialEntries={['/admin/materials']}>
                <AdminMaterialsWorkspace />
            </MemoryRouter>
        );

        expect(await screen.findByText('Cambridge Passage 1')).toBeInTheDocument();
        fireEvent.click(screen.getByText('Cambridge Passage 1'));

        const inspector = await screen.findByRole('dialog', { name: 'Cambridge Passage 1' });
        expect(
            within(inspector).getByRole('button', { name: /Delete Permanently/i })
        ).toBeDisabled();

        fireEvent.click(within(inspector).getByRole('button', { name: 'Archive' }));
        await waitFor(() => {
            expect(mockArchiveReadingV2PassageMaterial).toHaveBeenCalledWith(
                expect.objectContaining({
                    actorRole: 'super_admin',
                    passage: expect.objectContaining({
                        materialId: 'rv2-1',
                        materialKind: 'reading-passage',
                    }),
                })
            );
        });
        expect(mockRemove).not.toHaveBeenCalled();
    });

    it('renders Public Book Review Inspector with a single decision selector and single reason textarea', async () => {
        render(
            <MemoryRouter initialEntries={['/admin/materials?tab=reviews']}>
                <AdminMaterialsWorkspace />
            </MemoryRouter>
        );

        expect(await screen.findByText('Vocabulary Builder Vol. 1')).toBeInTheDocument();
        expect(document.querySelectorAll('textarea')).toHaveLength(0);

        fireEvent.click(screen.getByText('Vocabulary Builder Vol. 1'));

        const inspector = await screen.findByRole('dialog', { name: 'Vocabulary Builder Vol. 1' });
        const textareas = inspector.querySelectorAll('textarea');
        expect(textareas).toHaveLength(1);

        fireEvent.change(within(inspector).getByLabelText('Review Reason'), {
            target: { value: 'Verified syllabus alignment and audio readiness.' },
        });
        fireEvent.click(within(inspector).getByRole('button', { name: /Submit decision/i }));

        await waitFor(() => {
            expect(mockApprovePublicBook).toHaveBeenCalledWith(
                'book-review-1',
                expect.anything(),
                expect.anything(),
                { reason: 'Verified syllabus alignment and audio readiness.' }
            );
        });
        expect(mockLogAuditEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'STATUS_CHANGE',
                target: 'public_book_review',
                targetId: 'book-review-1',
            }),
            expect.anything()
        );
    });

    it('renders Retired & Quarantine as a read-only governance boundary', async () => {
        render(
            <MemoryRouter initialEntries={['/admin/materials?tab=retired']}>
                <AdminMaterialsWorkspace />
            </MemoryRouter>
        );

        expect(await screen.findByText('Retired Quiz Game')).toBeInTheDocument();
        expect(screen.getByText(/npm run materials:purge-retired/i)).toBeInTheDocument();
        expect(screen.getByText(/Answer Review/i)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Create|Launch|Delete/i })).not.toBeInTheDocument();
    });

    it('supports inline row quick Archive and bulk Archive Selected routed through family lifecycle services', async () => {
        render(
            <MemoryRouter initialEntries={['/admin/materials?tab=catalog']}>
                <AdminMaterialsWorkspace />
            </MemoryRouter>
        );

        const passageTitle = await screen.findByText('Cambridge Passage 1');
        const passageRow = passageTitle.closest('tr')!;

        // 1-click inline Archive on Reading V2 passage routes through archiveReadingV2PassageMaterial
        fireEvent.click(within(passageRow).getByRole('button', { name: 'Archive Cambridge Passage 1' }));
        await waitFor(() => {
            expect(mockArchiveReadingV2PassageMaterial).toHaveBeenCalledTimes(1);
        });

        // Bulk Archive Selected via TeacherBulkDock
        fireEvent.click(screen.getByLabelText('Select material Task 2 Opinion Essay'));
        const bulkDock = screen.getByRole('region', { name: 'Bulk material actions' });
        fireEvent.click(within(bulkDock).getByRole('button', { name: /Archive Selected \(1\)/i }));
        fireEvent.click(await screen.findByRole('button', { name: 'Archive 1 material' }));

        await waitFor(() => {
            expect(mockUpdateTestInFirebase).toHaveBeenCalledWith(
                'writing-1',
                expect.objectContaining({ state: 'archived', isPublished: false })
            );
        });
        expect(mockLogAuditEvent).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'STATUS_CHANGE',
                target: 'material',
                targetId: 'bulk_archive_materials',
            }),
            expect.anything()
        );

        // Inline Archive on a Book routes through canonical updateBookMetadata (never raw RTDB update)
        const bookRow = screen.getByText('Grammar Essentials Book').closest('tr')!;
        fireEvent.click(within(bookRow).getByRole('button', { name: 'Archive Grammar Essentials Book' }));
        await waitFor(() => {
            expect(mockUpdateBookMetadata).toHaveBeenCalledWith(
                'book-1',
                { status: 'archived' },
                expect.anything(),
                expect.objectContaining({ actorRole: 'super_admin' })
            );
        });
        expect(mockUpdate).not.toHaveBeenCalled();
    });
});
