import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { ToastContainer, toast } from '../modern/ToastNotification';
import { MemoryRouter } from 'react-router-dom';
import { ModuleList } from './ModuleList';
import { getModulesByCourse, deleteModule, reorderModules } from '../../services/courseManager';
import { getClass, updateModuleProgress } from '../../services/classManager';
import {
    getMaterialsByCourse,
    reorderMaterials,
    unmountMaterialFromModule,
} from '../../services/materialLinkManager';
// @ts-ignore
import queryOptimizer from '../../services/firebaseQueryOptimizer';

vi.mock('../../services/firebaseCore', () => ({
    app: {},
    auth: {},
    database: {},
    storage: {},
}));

vi.mock('../../services/firebase', () => ({
    database: {},
    auth: {},
    storage: {},
}));

vi.mock('../../services/courseManager', () => ({
    getModulesByCourse: vi.fn(),
    deleteModule: vi.fn(),
    reorderModules: vi.fn(),
    createModule: vi.fn(),
    updateModule: vi.fn(),
}));

vi.mock('../../services/classManager', () => ({
    updateModuleProgress: vi.fn(),
    getClass: vi.fn(),
}));

vi.mock('../../services/materialLinkManager', () => ({
    getMaterialsByCourse: vi.fn(),
    linkMaterialToModule: vi.fn(),
    copyMaterialToModule: vi.fn(),
    syncMaterialContentWithOriginal: vi.fn(),
    unmountMaterialFromModule: vi.fn(),
    reorderMaterials: vi.fn(),
}));

vi.mock('../../services/courseSyncService', () => ({
    detectSyncUpdates: vi.fn().mockResolvedValue(null),
}));

vi.mock('../../services/firebaseQueryOptimizer', () => ({
    default: {
        getTest: vi.fn(),
        prefetch: vi.fn(),
    },
    CacheTypes: { TEST: 'test' },
}));

vi.mock('../../hooks/useAuth', () => ({
    useAuth: () => ({
        user: { uid: 'teacher-1', role: 'teacher' },
        profile: { role: 'teacher' },
    }),
}));

vi.mock('../../hooks/useNavigation', () => ({
    useNavigation: () => ({ navigateTo: vi.fn() }),
}));

vi.mock('../../hooks/useFeatureTracking', () => ({
    useFeatureTracking: () => ({ trackAction: vi.fn() }),
}));

const courseBookMocks = vi.hoisted(() => ({ enabled: false }));
vi.mock('../../services/book-delivery/courseBookPlacement.browser', () => ({
    isCourseBookPlacementPresentationEnabled: () => courseBookMocks.enabled,
    createCourseBookPlacementBrowserClient: () => ({
        catalog: vi.fn(),
        place: vi.fn(),
        revoke: vi.fn(),
    }),
}));

vi.mock('./CourseBookPlacementModal', () => ({ CourseBookPlacementModal: () => null }));
vi.mock('./MaterialSelectorModal', () => ({ MaterialSelectorModal: () => null }));
vi.mock('../PracticeSettingsModal', () => ({ PracticeSettingsModal: () => null }));
vi.mock('../../pages/teacher-courses/CourseMaterialInspector', () => ({
    CourseMaterialInspector: ({ target, mode, onClose }: any) =>
        target ? (
            <div data-testid="local-material-inspector" data-mode={mode}>
                <span>{target.title}</span>
                <button type="button" onClick={onClose}>
                    Close Inspector
                </button>
            </div>
        ) : null,
}));

vi.mock('@dnd-kit/core', async (importOriginal) => {
    const actual: any = await importOriginal();
    return {
        ...actual,
        DndContext: ({ children, onDragEnd, id }: any) => (
            <div
                data-testid={id || 'dnd-context'}
                onClick={(e) => {
                    e.stopPropagation();
                    if (id && id.startsWith('dnd-module-')) {
                        onDragEnd({ active: { id: 'link2' }, over: { id: 'link1' } });
                    } else {
                        onDragEnd({ active: { id: 'm1' }, over: { id: 'm2' } });
                    }
                }}
            >
                {children}
            </div>
        ),
    };
});

vi.mock('./ModuleEditor', () => ({
    ModuleEditor: ({ opened, onClose, onSuccess }: any) =>
        opened ? (
            <div data-testid="module-editor">
                Module Editor Modal
                <button onClick={() => { onSuccess(); onClose(); }}>Save</button>
                <button onClick={onClose}>Cancel</button>
            </div>
        ) : null,
}));

describe('ModuleList', () => {
    const mockModules = [
        { id: 'm1', courseId: 'c1', name: 'Module 1', order: 0, accessType: 'open' },
        { id: 'm2', courseId: 'c1', name: 'Module 2', order: 1, accessType: 'sequential' },
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        toast.clear();
        courseBookMocks.enabled = false;
        (getModulesByCourse as any).mockResolvedValue(mockModules);
        (reorderModules as any).mockResolvedValue({ success: true });
        (getMaterialsByCourse as any).mockResolvedValue([
            {
                moduleId: 'm1',
                materials: [
                    { id: 'link1', courseId: 'c1', moduleId: 'm1', materialId: 't1', isCopy: true, syncedAt: Date.now() },
                    { id: 'link2', courseId: 'c1', moduleId: 'm1', materialId: 't2', isCopy: false },
                ],
            },
        ]);
        (queryOptimizer.getTest as any).mockResolvedValue({ title: 'Test Material' });
    });

    const renderModuleList = (ui: React.ReactNode) => {
        return render(
            <>
                <ToastContainer />
                <MemoryRouter>{ui}</MemoryRouter>
            </>,
        );
    };

    it('renders modules correctly', async () => {
        renderModuleList(<ModuleList courseId="c1" />);

        await waitFor(() => {
            expect(screen.getByText('Module 1')).toBeInTheDocument();
            expect(screen.getByText('Module 2')).toBeInTheDocument();
        });
    });

    it('offers Book placement only on direct Courses when the presentation gate is enabled', async () => {
        courseBookMocks.enabled = true;
        const direct = renderModuleList(<ModuleList courseId="c1" />);
        expect(await screen.findAllByRole('button', { name: 'Add Book' })).toHaveLength(2);
        direct.unmount();

        renderModuleList(<ModuleList courseId="c1" classId="class-1" />);
        await screen.findByText('Module 1');
        expect(screen.queryByRole('button', { name: 'Add Book' })).not.toBeInTheDocument();
    });

    it('handles module deletion via TeacherConfirmDialog without window.confirm', async () => {
        const confirmSpy = vi.spyOn(window, 'confirm');
        (deleteModule as any).mockResolvedValue({ success: true });

        renderModuleList(<ModuleList courseId="c1" />);

        await waitFor(() => expect(screen.getByText('Module 1')).toBeInTheDocument());

        const deleteButtons = screen.getAllByLabelText('Delete module');
        fireEvent.click(deleteButtons[0]);

        expect(confirmSpy).not.toHaveBeenCalled();
        const confirmButton = await screen.findByRole('button', { name: 'Delete Module' });
        fireEvent.click(confirmButton);

        await waitFor(() => {
            expect(deleteModule).toHaveBeenCalledWith('m1');
            expect(getModulesByCourse).toHaveBeenCalledTimes(2);
            expect(screen.getByText('Module deleted').closest('[role="status"]')).toBeInTheDocument();
        });
    });

    it('handles material removal via TeacherConfirmDialog', async () => {
        (unmountMaterialFromModule as any).mockResolvedValue(undefined);
        renderModuleList(<ModuleList courseId="c1" />);

        await waitFor(() => expect(screen.getByText('Module 1')).toBeInTheDocument());

        fireEvent.click(screen.getAllByLabelText('Toggle materials')[0]);
        const removeButtons = await screen.findAllByLabelText('Remove material');
        fireEvent.click(removeButtons[0]);

        const confirmRemove = await screen.findByRole('button', { name: 'Remove Material' });
        fireEvent.click(confirmRemove);

        await waitFor(() => {
            expect(unmountMaterialFromModule).toHaveBeenCalledWith('link1');
        });
    });

    it('opens local overlay inspector when clicking a material without parent onInspectMaterial', async () => {
        renderModuleList(<ModuleList courseId="c1" classId="class-1" />);
        await waitFor(() => expect(screen.getByText('Module 1')).toBeInTheDocument());

        fireEvent.click(screen.getAllByLabelText('Toggle materials')[0]);
        const materialButtons = await screen.findAllByRole('button', { name: 'Test Material' });
        fireEvent.click(materialButtons[0]);

        const inspector = await screen.findByTestId('local-material-inspector');
        expect(inspector).toHaveAttribute('data-mode', 'overlay');
    });

    it('delegates material click to parent onInspectMaterial when provided', async () => {
        const onInspectMaterial = vi.fn();
        renderModuleList(
            <ModuleList
                courseId="c1"
                onInspectMaterial={onInspectMaterial}
                selectedMaterialId="t1"
            />,
        );
        await waitFor(() => expect(screen.getByText('Module 1')).toBeInTheDocument());

        fireEvent.click(screen.getAllByLabelText('Toggle materials')[0]);
        const materialButtons = await screen.findAllByRole('button', { name: 'Test Material' });
        fireEvent.click(materialButtons[0]);

        expect(onInspectMaterial).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'link1', materialId: 't1', title: 'Test Material' }),
        );
        expect(screen.queryByTestId('local-material-inspector')).not.toBeInTheDocument();
    });

    it('opens editor for creating new module', async () => {
        renderModuleList(<ModuleList courseId="c1" />);

        await waitFor(() => {
            expect(screen.queryByText('Add Module')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByText('Add Module'));

        await waitFor(() => {
            expect(screen.getByTestId('module-editor')).toBeInTheDocument();
        });
    });

    it('renders drag handles', async () => {
        renderModuleList(<ModuleList courseId="c1" />);
        await waitFor(() => {
            const handles = screen.getAllByTestId('drag-handle');
            expect(handles).toHaveLength(2);
        });
    });

    it('handles manual reordering via mock trigger', async () => {
        (reorderModules as any).mockResolvedValue({ success: true });
        renderModuleList(<ModuleList courseId="c1" />);

        await waitFor(() => expect(screen.getByText('Module 1')).toBeInTheDocument());

        fireEvent.click(screen.getByTestId('dnd-context'));

        await waitFor(() => {
            expect(reorderModules).toHaveBeenCalledWith('c1', ['m2', 'm1']);
        });
    });

    it('renders mark complete button for sequential modules with classId', async () => {
        (getClass as any).mockResolvedValue({
            id: 'class-1',
            moduleProgress: {
                m1: { status: 'available' },
            },
        });
        (updateModuleProgress as any).mockResolvedValue(true);

        renderModuleList(<ModuleList courseId="c1" classId="class-1" />);

        await waitFor(() => expect(screen.getByText('Module 2')).toBeInTheDocument());

        const markCompleteButtons = screen.getAllByLabelText('Mark complete');
        expect(markCompleteButtons).toHaveLength(1);

        fireEvent.click(markCompleteButtons[0]);

        await waitFor(() => {
            expect(updateModuleProgress).toHaveBeenCalledWith('class-1', 'm2', 'completed');
        });
    });

    it('flags linked private material as unavailable', async () => {
        (getMaterialsByCourse as any).mockResolvedValue([
            { moduleId: 'm1', materials: [{ id: 'link2', materialId: 't2', isCopy: false }] },
        ]);

        (queryOptimizer.getTest as any).mockResolvedValue({
            title: 'Private Material',
            isPublic: false,
            ownerId: 'u2',
        });

        renderModuleList(<ModuleList courseId="c1" />);
        await waitFor(() => expect(screen.getByText('Module 1')).toBeInTheDocument());

        fireEvent.click(screen.getAllByLabelText('Toggle materials')[0]);

        await waitFor(() => {
            expect(screen.getByText('Unavailable')).toBeInTheDocument();
            expect(screen.getByText('Private Material')).toBeInTheDocument();
        });
    });

    it('handles material reordering', async () => {
        (reorderMaterials as any).mockResolvedValue();
        renderModuleList(<ModuleList courseId="c1" />);
        await waitFor(() => expect(screen.getByText('Module 1')).toBeInTheDocument());

        fireEvent.click(screen.getAllByLabelText('Toggle materials')[0]);

        await waitFor(() => {
            expect(screen.getByTestId('dnd-module-m1')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByTestId('dnd-module-m1'));

        await waitFor(() => {
            expect(reorderMaterials).toHaveBeenCalledWith(expect.arrayContaining(['link2', 'link1']));
        });
    });
});
