import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildRoute } from '../../../constants/routes';
import type { ClassSummary } from '../../../types/class.types';
import TeacherClassesPage from '../../TeacherClassesPage';

const mockTrackAction = vi.fn();
const mockWriteText = vi.fn().mockResolvedValue(true);
const mockGetTeacherClassesWithMembers = vi.fn();
const mockUpdateClassStatus = vi.fn().mockResolvedValue(true);
const mockDeleteClass = vi.fn().mockResolvedValue(true);
const mockIsWorkerConfigured = vi.fn().mockReturnValue(false);
const mockRunClassLifecycle = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();

let latestLocation: { pathname: string; search: string; state: unknown } | null = null;

function LocationObserver() {
    const location = useLocation();
    latestLocation = { pathname: location.pathname, search: location.search, state: location.state };
    return null;
}

function renderTeacherClassesPage() {
    return render(
        <MemoryRouter initialEntries={['/teacher/classes']}>
            <TeacherClassesPage />
            <LocationObserver />
        </MemoryRouter>,
    );
}

vi.mock('../../../hooks/useAuth', () => ({
    useAuth: () => ({
        user: { uid: 'teacher-1' },
        profile: { role: 'teacher' },
        loading: false,
    }),
}));

vi.mock('../../../hooks/useFeatureTracking', () => ({
    useFeatureTracking: () => ({
        trackAction: mockTrackAction,
    }),
}));

vi.mock('../../../core/platform/hooks/useClipboard', () => ({
    useClipboard: () => ({
        writeText: mockWriteText,
    }),
}));

vi.mock('../../../services/classManager', () => ({
    classManager: {
        getClasses: vi.fn(),
        updateClassStatus: (...args: unknown[]) => mockUpdateClassStatus(...args),
        deleteClass: (...args: unknown[]) => mockDeleteClass(...args),
    },
    getTeacherClassesWithMembers: (...args: unknown[]) => mockGetTeacherClassesWithMembers(...args),
}));

vi.mock('../../../services/teacherSchedule.service', () => ({
    isTeacherScheduleWorkerConfigured: () => mockIsWorkerConfigured(),
}));

vi.mock('../../../services/classScheduleAttendance.service', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../services/classScheduleAttendance.service')>();
    return {
        ...actual,
        runClassLifecycle: (...args: unknown[]) => mockRunClassLifecycle(...args),
    };
});

vi.mock('../ReuseClassDialog', () => ({
    ReuseClassDialog: ({ open, sourceClassId }: { open: boolean; sourceClassId: string | null }) =>
        open ? <div data-testid="mock-reuse-dialog">Reuse {sourceClassId}</div> : null,
}));

vi.mock('../ExtendClassTermDialog', () => ({
    ExtendClassTermDialog: ({ open, classId }: { open: boolean; classId: string | null }) =>
        open ? <div data-testid="mock-extend-dialog">Extend {classId}</div> : null,
}));

vi.mock('../../../components/course/LinkCourseModal', () => ({
    LinkCourseModal: ({ opened, classId }: { opened: boolean; classId: string }) =>
        opened ? <div data-testid="mock-link-course-modal">Link course {classId}</div> : null,
}));

vi.mock('../CreateClassDialog', () => ({
    CreateClassDialog: ({ open }: { open: boolean }) =>
        open ? <div data-testid="mock-create-class-dialog">Create class</div> : null,
}));

vi.mock('../../../components/teacher-ui', () => ({
    WorkspaceLedgerLayout: ({
        topContext,
        tabs,
        toolbar,
        children,
    }: {
        topContext?: React.ReactNode;
        tabs?: React.ReactNode;
        toolbar?: React.ReactNode;
        children: React.ReactNode;
    }) => (
        <main>
            <h1>Classes</h1>
            {topContext}
            {tabs}
            {toolbar}
            {children}
        </main>
    ),
    TeacherUnderlineTabs: ({
        items,
        activeId,
        onChange,
    }: {
        items: Array<{ id: string; label: string; count?: number }>;
        activeId: string;
        onChange: (id: string) => void;
    }) => (
        <div role="tablist">
            {items.map((item) => (
                <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={item.id === activeId}
                    onClick={() => onChange(item.id)}
                >
                    {item.label} ({item.count ?? 0})
                </button>
            ))}
        </div>
    ),
    TeacherStateBlock: ({ title }: { title: string }) => <div>{title}</div>,
    TeacherConfirmDialog: ({
        open,
        title,
        confirmLabel,
        onConfirm,
        onCancel,
    }: {
        open: boolean;
        title: string;
        confirmLabel?: string;
        onConfirm: () => void;
        onCancel: () => void;
    }) =>
        open ? (
            <div role="dialog" aria-label={title}>
                <p>{title}</p>
                <button type="button" onClick={onConfirm}>{confirmLabel ?? 'Confirm'}</button>
                <button type="button" onClick={onCancel}>Cancel</button>
            </div>
        ) : null,
    createTeacherOriginState: (state: unknown) => state,
    readTeacherOriginState: () => null,
    toast: {
        success: (...args: unknown[]) => mockToastSuccess(...args),
        error: (...args: unknown[]) => mockToastError(...args),
    },
}));

interface MockClassWithMembers extends ClassSummary {
    pendingRequestCount: number;
    studentIds: string[];
}

function makeClassRow(overrides: Partial<MockClassWithMembers> = {}): MockClassWithMembers {
    return {
        id: 'cls-ielts',
        name: 'DD-IELTS-1',
        classCode: 'E3N6PX',
        teacherId: 'teacher-1',
        teacherName: 'Teacher Test',
        status: 'active',
        studentCount: 5,
        activeAssignments: 2,
        createdAt: Date.UTC(2026, 2, 29, 5, 0, 0),
        pendingRequestCount: 0,
        studentIds: ['s1', 's2', 's3', 's4', 's5'],
        ...overrides,
    };
}

describe('TeacherClassesPage Index Shelf + Open Class Dossier (Option D)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        latestLocation = null;
        mockIsWorkerConfigured.mockReturnValue(false);
        mockGetTeacherClassesWithMembers.mockResolvedValue([
            makeClassRow({
                id: 'cls-ielts',
                name: 'DD-IELTS-1',
                classCode: 'E3N6PX',
                createdAt: Date.UTC(2026, 8, 23, 5, 0, 0),
                studentIds: ['s1', 's2', 's3', 's4', 's5'],
                activeAssignments: 2,
                pendingRequestCount: 0,
            }),
            makeClassRow({
                id: 'cls-solo',
                name: '1-1 Lê Duy Anh (Bột)',
                classCode: '5VVW9R',
                createdAt: Date.UTC(2026, 3, 1, 5, 0, 0),
                studentIds: ['s6'],
                studentCount: 1,
                activeAssignments: 0,
                pendingRequestCount: 2,
            }),
            makeClassRow({
                id: 'cls-archived',
                name: 'Summer Intensive 2025',
                classCode: 'SUM25X',
                status: 'archived',
                createdAt: Date.UTC(2026, 1, 10, 5, 0, 0),
                studentIds: [],
                studentCount: 0,
                activeAssignments: 0,
                pendingRequestCount: 0,
            }),
        ]);
    });

    it('renders Index Shelf with pre-selected first class dossier, switches focus, copies code, opens class, and guards archived actions', async () => {
        renderTeacherClassesPage();

        const shelf = await screen.findByTestId('tc-class-shelf');
        expect(screen.getByTestId('metric-active-classes').textContent).toContain('2 active');
        expect(screen.getByTestId('metric-active-students').textContent).toContain('6 students');
        expect(screen.getByTestId('metric-pending-joins').textContent).toContain('2 pending');

        const firstShelfBtn = within(shelf).getByTestId('tc-shelf-item-cls-ielts');
        expect(firstShelfBtn.getAttribute('aria-pressed')).toBe('true');

        const dossier = screen.getByTestId('tc-class-dossier');
        expect(within(dossier).getByRole('heading', { level: 2, name: 'DD-IELTS-1' })).toBeTruthy();
        expect(within(dossier).getByTestId('tc-dossier-join-code').textContent).toContain('E3N6PX');
        expect(within(dossier).getByTestId('tc-dossier-students').textContent).toBe('5');
        expect(within(dossier).getByTestId('tc-dossier-tests').textContent).toBe('2');

        // Copy join code
        fireEvent.click(within(dossier).getByRole('button', { name: 'Copy code E3N6PX' }));
        await waitFor(() => {
            expect(mockWriteText).toHaveBeenCalledWith('E3N6PX');
        });
        expect(await within(dossier).findByText('Copied')).toBeTruthy();

        // Switch to 1-1 class with pending requests
        const soloShelfBtn = within(shelf).getByTestId('tc-shelf-item-cls-solo');
        fireEvent.click(soloShelfBtn);
        expect(soloShelfBtn.getAttribute('aria-pressed')).toBe('true');
        expect(firstShelfBtn.getAttribute('aria-pressed')).toBe('false');

        const soloDossier = screen.getByTestId('tc-class-dossier');
        expect(within(soloDossier).getByRole('heading', { level: 2, name: '1-1 Lê Duy Anh (Bột)' })).toBeTruthy();
        expect(within(soloDossier).getByText('Student · 1-on-1')).toBeTruthy();
        expect(within(soloDossier).getByTestId('tc-dossier-pending-bar').textContent).toContain('2 student join requests waiting');

        // Link course modal opens for active class
        fireEvent.click(within(soloDossier).getByRole('button', { name: 'Link Course to 1-1 Lê Duy Anh (Bột)' }));
        expect(screen.getByTestId('mock-link-course-modal').textContent).toContain('cls-solo');

        // Open class preserves selectedClassId in origin state
        fireEvent.click(within(soloDossier).getByRole('button', { name: 'Open Class 1-1 Lê Duy Anh (Bột)' }));
        expect(latestLocation).toEqual(expect.objectContaining({
            pathname: buildRoute('TEACHER_CLASS_DETAIL', { classId: 'cls-solo' }),
            state: expect.objectContaining({
                filters: expect.objectContaining({ selectedClassId: 'cls-solo' }),
            }),
        }));

        // Switch to archived class: shows Restore and omits Link Course
        fireEvent.click(within(shelf).getByTestId('tc-shelf-item-cls-archived'));
        const archivedDossier = screen.getByTestId('tc-class-dossier');
        expect(within(archivedDossier).getByRole('heading', { level: 2, name: 'Summer Intensive 2025' })).toBeTruthy();
        expect(within(archivedDossier).queryByRole('button', { name: /Link Course/i })).toBeNull();
        fireEvent.click(within(archivedDossier).getByRole('button', { name: 'Restore Summer Intensive 2025' }));
        expect(screen.getByRole('dialog', { name: 'Restore "Summer Intensive 2025"?' })).toBeTruthy();
    });

    it('re-focuses the first matching class when search filters out the currently selected class', async () => {
        renderTeacherClassesPage();
        await screen.findByTestId('tc-class-shelf');

        const searchInput = screen.getByRole('searchbox', { name: 'Search classes by name or code' });
        fireEvent.change(searchInput, { target: { value: '5VVW9R' } });

        const dossier = screen.getByTestId('tc-class-dossier');
        expect(within(dossier).getByRole('heading', { level: 2, name: '1-1 Lê Duy Anh (Bột)' })).toBeTruthy();
        expect(screen.queryByTestId('tc-shelf-item-cls-ielts')).toBeNull();
    });

    it('supports Completed tab, displays cadence & term, gates Extend term, and surfaces overlap CTA on paused resume conflict', async () => {
        const { ClassScheduleWorkerError } = await import('../../../services/classScheduleAttendance.service');
        mockIsWorkerConfigured.mockReturnValue(true);
        mockRunClassLifecycle.mockRejectedValueOnce(
            new ClassScheduleWorkerError({
                status: 409,
                code: 'OVERLAP_CONFLICT',
                message: 'Resuming this class overlaps with "Physics 10A" on 2027-01-10. Edit the timetable first.',
            }),
        );

        mockGetTeacherClassesWithMembers.mockResolvedValue([
            makeClassRow({
                id: 'cls-paused-term',
                name: 'IELTS Term Paused',
                classCode: 'PAUS01',
                status: 'paused',
                term: {
                    startDate: '2026-12-01',
                    endDate: '2027-03-01',
                    endAtMs: Date.now() + 86_400_000 * 60,
                    plannedSessionCount: 36,
                },
                scheduleSummary: {
                    label: 'Mon, Wed, Fri · 18:00–19:30',
                    slotCount: 1,
                    weekdays: [1, 3, 5],
                    updatedAtMs: Date.now(),
                },
            }),
            makeClassRow({
                id: 'cls-ended-term',
                name: 'Autumn IELTS Cohort',
                classCode: 'DONE01',
                status: 'active',
                term: {
                    startDate: '2026-06-01',
                    endDate: '2026-09-01',
                    endAtMs: Date.now() - 86_400_000 * 10,
                    plannedSessionCount: 36,
                },
                scheduleSummary: {
                    label: 'Tue, Thu · 19:00–20:30',
                    slotCount: 1,
                    weekdays: [2, 4],
                    updatedAtMs: Date.now(),
                },
            }),
        ]);

        renderTeacherClassesPage();
        await screen.findByTestId('tc-class-shelf');

        // Completed tab shows count = 1 via getEffectiveClassStatus
        const completedTab = screen.getByRole('tab', { name: /Completed \(1\)/i });
        expect(completedTab).toBeTruthy();

        // Cadence & term rendered on active dossier
        const pausedDossier = screen.getByTestId('tc-class-dossier');
        expect(within(pausedDossier).getByTestId('tc-dossier-schedule').textContent).toContain(
            'Mon, Wed, Fri · 18:00–19:30',
        );

        // Extend & Reuse triggers work
        fireEvent.click(within(pausedDossier).getByRole('button', { name: /Extend term for IELTS Term Paused/i }));
        expect(screen.getByTestId('mock-extend-dialog').textContent).toContain('cls-paused-term');

        fireEvent.click(within(pausedDossier).getByRole('button', { name: /Reuse IELTS Term Paused for next term/i }));
        expect(screen.getByTestId('mock-reuse-dialog').textContent).toContain('cls-paused-term');

        // Resume triggers Worker runClassLifecycle; 409 OVERLAP_CONFLICT shows Adjust timetable CTA
        fireEvent.click(within(pausedDossier).getByRole('button', { name: 'Resume IELTS Term Paused' }));
        fireEvent.click(screen.getByRole('button', { name: 'Resume Class' }));

        const conflictBar = await screen.findByTestId('tc-dossier-conflict-bar');
        expect(conflictBar.textContent).toContain('Physics 10A');
        fireEvent.click(within(conflictBar).getByRole('button', { name: /Adjust timetable/i }));
        expect(latestLocation).toEqual(expect.objectContaining({
            pathname: buildRoute('TEACHER_CLASS_DETAIL', { classId: 'cls-paused-term' }),
            search: '?tab=schedule&view=timetable',
        }));

        // Switch to Completed tab -> hides Link Course, keeps Extend term & Reuse
        fireEvent.click(completedTab);
        const completedDossier = screen.getByTestId('tc-class-dossier');
        expect(within(completedDossier).getByRole('heading', { level: 2, name: 'Autumn IELTS Cohort' })).toBeTruthy();
        expect(within(completedDossier).queryByRole('button', { name: /Link Course/i })).toBeNull();
        expect(within(completedDossier).getByRole('button', { name: /Extend term/i })).toBeTruthy();
    });
});
