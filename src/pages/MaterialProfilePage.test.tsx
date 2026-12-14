import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import MaterialProfilePage from './MaterialProfilePage';

const mockNavigateTo = vi.fn();
const mockTrackAction = vi.fn();
const mockUseParams = vi.fn();
const mockLoadDetail = vi.fn();
const mockUseAuth = vi.fn();

vi.mock('../services/firebase', () => ({
    database: {},
    auth: {},
    storage: {},
}));

vi.mock('react-router-dom', async () => {
    const actual = await vi.importActual('react-router-dom');
    return {
        ...actual,
        useParams: () => mockUseParams(),
    };
});

vi.mock('../hooks/useAuth', () => ({
    useAuth: () => mockUseAuth(),
}));

vi.mock('../hooks/useNavigation', () => ({
    useNavigation: () => ({ navigateTo: mockNavigateTo }),
}));

vi.mock('../hooks/useFeatureTracking', () => ({
    useFeatureTracking: () => ({ trackAction: mockTrackAction }),
}));

vi.mock('../services/courseManager', () => ({
    getCourse: vi.fn().mockResolvedValue({ id: 'c1', name: 'IELTS Intensive' }),
}));

vi.mock('./teacher-courses/courseMaterialResolver', async (importOriginal) => {
    const actual: any = await importOriginal();
    return {
        ...actual,
        loadResolvedCourseMaterialDetail: (...args: unknown[]) => mockLoadDetail(...args),
    };
});

vi.mock('../components/session/CreateSessionModal', () => ({
    CreateSessionModal: ({ opened }: any) =>
        opened ? <div data-testid="create-session-modal">Session Modal</div> : null,
}));

vi.mock('../components/teacher-ui', async (importOriginal) => {
    const actual: any = await importOriginal();
    return {
        ...actual,
        RecordDetailLayout: ({
            pageTitle,
            backLabel,
            onBack,
            masthead,
            actions,
            children,
        }: any) => (
            <div>
                <h1>{pageTitle}</h1>
                {onBack && backLabel && (
                    <button type="button" onClick={onBack}>
                        {backLabel}
                    </button>
                )}
                {masthead}
                {actions}
                {children}
            </div>
        ),
    };
});

describe('MaterialProfilePage', () => {
    const mockDetail = {
        id: 'test-123',
        family: 'classic-ielts-general' as const,
        title: 'Sample Test Material',
        type: 'IELTS',
        skill: 'Reading',
        duration: 60,
        durationMinutes: 60,
        difficulty: 'Intermediate',
        questionCount: 40,
        description: 'A sample practice test for IELTS Reading',
        targetBand: '7.0',
        estimatedScore: '40',
        tags: ['Practice', 'Academic'],
        attempts: 5,
        averageScore: 75,
        isComplete: true,
        isPublic: true,
        supportsLiveSession: true,
        createdAt: 1700000000000,
        createdBy: 'teacher-1',
        ownerId: 'teacher-1',
        usageCount: 42,
    };

    beforeEach(() => {
        vi.clearAllMocks();
        mockUseParams.mockReturnValue({ materialId: 'test-123' });
    });

    const renderPage = (initialEntries: any[] = ['/material/test-123']) =>
        render(
            <MemoryRouter initialEntries={initialEntries}>
                <MaterialProfilePage />
            </MemoryRouter>,
        );

    it('renders loading state initially', () => {
        mockUseAuth.mockReturnValue({ user: { uid: 'u1' }, profile: { role: 'teacher' } });
        mockLoadDetail.mockReturnValue(new Promise(() => {}));

        renderPage();
        expect(screen.getByText('Loading material...')).toBeInTheDocument();
    });

    it('displays material data correctly without Mantine', async () => {
        mockUseAuth.mockReturnValue({ user: { uid: 'u1' }, profile: { role: 'teacher' } });
        mockLoadDetail.mockResolvedValue({ success: true, data: mockDetail });

        renderPage();

        await waitFor(() => {
            expect(screen.getByRole('heading', { name: 'Sample Test Material' })).toBeInTheDocument();
        });

        expect(screen.getAllByText('IELTS').length).toBeGreaterThan(0);
        expect(screen.getAllByText('Reading').length).toBeGreaterThan(0);
        expect(screen.getByText('60 minutes')).toBeInTheDocument();
        expect(screen.getByText('Intermediate')).toBeInTheDocument();
        expect(screen.getByText('A sample practice test for IELTS Reading')).toBeInTheDocument();
        expect(screen.getByText('Band: 7.0')).toBeInTheDocument();
        expect(screen.getByText('Used in Courses')).toBeInTheDocument();
        expect(screen.getByText('42')).toBeInTheDocument();
    });

    it('shows edit button for owner and navigates via resolver', async () => {
        mockUseAuth.mockReturnValue({ user: { uid: 'teacher-1' }, profile: { role: 'teacher' } });
        mockLoadDetail.mockResolvedValue({ success: true, data: mockDetail });

        renderPage();

        const editBtn = await screen.findByRole('button', { name: 'Edit Material' });
        fireEvent.click(editBtn);

        expect(mockNavigateTo).toHaveBeenCalledWith(
            'LOBBY',
            undefined,
            expect.objectContaining({
                reason: 'edit_material_from_profile',
                state: { editMaterialId: 'test-123', editSource: 'material-profile' },
            }),
        );
    });

    it('shows edit button for super admin', async () => {
        mockUseAuth.mockReturnValue({ user: { uid: 'admin-1' }, profile: { role: 'super_admin' } });
        mockLoadDetail.mockResolvedValue({ success: true, data: mockDetail });

        renderPage();
        expect(await screen.findByRole('button', { name: 'Edit Material' })).toBeInTheDocument();
    });

    it('hides edit button for non-owner teacher', async () => {
        mockUseAuth.mockReturnValue({ user: { uid: 'teacher-2' }, profile: { role: 'teacher' } });
        mockLoadDetail.mockResolvedValue({ success: true, data: mockDetail });

        renderPage();

        await screen.findByRole('heading', { name: 'Sample Test Material' });
        expect(screen.queryByRole('button', { name: 'Edit Material' })).not.toBeInTheDocument();
    });

    it('handles error state with retry and deterministic back navigation', async () => {
        mockUseAuth.mockReturnValue({ user: { uid: 'u1' }, profile: { role: 'teacher' } });
        mockLoadDetail.mockResolvedValue({ success: false, error: 'Material unavailable' });

        renderPage();

        expect(await screen.findByText('Material unavailable')).toBeInTheDocument();
        fireEvent.click(screen.getAllByRole('button', { name: 'Back to Materials' })[0]);
        expect(mockNavigateTo).toHaveBeenCalledWith('LOBBY', {}, { reason: 'back_to_materials' });
    });
});
