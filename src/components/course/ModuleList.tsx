import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    DndContext,
    closestCenter,
    KeyboardSensor,
    PointerSensor,
    useSensor,
    useSensors,
    type DragEndEvent,
} from '@dnd-kit/core';
import {
    SortableContext,
    sortableKeyboardCoordinates,
    verticalListSortingStrategy,
    arrayMove,
} from '@dnd-kit/sortable';
import { IconPlus } from '@tabler/icons-react';

import { getModulesByCourse, reorderModules, deleteModule, updateModule } from '../../services/courseManager';
import { updateModuleProgress, getClass } from '../../services/classManager';
import {
    linkMaterialToModule,
    copyMaterialToModule,
    getMaterialsByCourse,
    syncMaterialContentWithOriginal,
    unmountMaterialFromModule,
    reorderMaterials,
} from '../../services/materialLinkManager';
import { useAuth } from '../../hooks/useAuth';
import type { Module } from '../../types/course.types';
import type { ModuleProgress } from '../../types/class.types';
import { ModuleItem, type ExtendedMaterial } from './ModuleItem';
import { ModuleEditor } from './ModuleEditor';
import { MaterialSelectorModal } from './MaterialSelectorModal';
import { PracticeSettingsModal } from '../PracticeSettingsModal';
import { NewModuleSyncBanner } from './NewModuleSyncBanner';
import { detectSyncUpdates, type CourseSyncStatus } from '../../services/courseSyncService';
// @ts-ignore - JS service
import queryOptimizer, { CacheTypes } from '../../services/firebaseQueryOptimizer';
import {
    createCourseBookPlacementBrowserClient,
    isCourseBookPlacementPresentationEnabled,
} from '../../services/book-delivery/courseBookPlacement.browser';
import { CourseBookPlacementModal } from './CourseBookPlacementModal';
import { ListeningPartCoursePicker } from '../listening-v2/materials/ListeningPartCoursePicker';
import { TeacherConfirmDialog, TeacherStateBlock, toast } from '../teacher-ui';
import {
    CourseMaterialInspector,
    type CourseMaterialInspectorTarget,
} from '../../pages/teacher-courses/CourseMaterialInspector';
import '../../pages/teacher-courses/TeacherCourses.css';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';

export interface ModuleListProps {
    courseId: string;
    classId?: string;
    onStartSession?: (module: Module) => void;
    onInspectMaterial?: (material: ExtendedMaterial) => void;
    selectedMaterialId?: string | null;
    onModulesCountChange?: (count: number) => void;
}

type PendingConfirm =
    | { readonly kind: 'delete-module'; readonly module: Module }
    | { readonly kind: 'remove-material'; readonly material: ExtendedMaterial };

export const ModuleList = ({
    courseId,
    classId,
    onStartSession,
    onInspectMaterial,
    selectedMaterialId,
    onModulesCountChange,
}: ModuleListProps) => {
    const { user } = useAuth();
    const { trackAction } = useFeatureTracking(FEATURE_IDS.courses, { trackPageView: false });
    const courseBookEnabled = isCourseBookPlacementPresentationEnabled();
    const courseBookClient = useMemo(
        () => (courseBookEnabled ? createCourseBookPlacementBrowserClient() : null),
        [courseBookEnabled],
    );

    const loadReqIdRef = useRef(0);
    const [modules, setModules] = useState<Module[]>([]);
    const [moduleProgress, setModuleProgress] = useState<Record<string, ModuleProgress>>({});
    const [moduleMaterials, setModuleMaterials] = useState<Record<string, ExtendedMaterial[]>>({});
    const [loading, setLoading] = useState(true);
    const [syncStatus, setSyncStatus] = useState<CourseSyncStatus | null>(null);
    const [isEditorOpen, setIsEditorOpen] = useState(false);
    const [editingModule, setEditingModule] = useState<Module | undefined>(undefined);

    const [isMaterialSelectorOpen, setIsMaterialSelectorOpen] = useState(false);
    const [targetModuleId, setTargetModuleId] = useState<string | null>(null);
    const [partModuleId, setPartModuleId] = useState<string | null>(null);
    const [targetBookModuleId, setTargetBookModuleId] = useState<string | null>(null);
    const [settingsModuleId, setSettingsModuleId] = useState<string | null>(null);

    const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
    const [confirmBusy, setConfirmBusy] = useState(false);

    // Internal overlay inspector used when parent (e.g. ClassCoursesTab) does not supply onInspectMaterial
    const [localInspectedMaterial, setLocalInspectedMaterial] =
        useState<CourseMaterialInspectorTarget | null>(null);

    const loadModules = useCallback(async () => {
        const reqId = ++loadReqIdRef.current;
        setLoading(true);
        try {
            const data = await getModulesByCourse(courseId);
            if (reqId !== loadReqIdRef.current) return;
            setModules(data);
            onModulesCountChange?.(data.length);

            if (classId) {
                const classData = await getClass(classId);
                if (reqId !== loadReqIdRef.current) return;
                if (classData && classData.moduleProgress) {
                    setModuleProgress(classData.moduleProgress);
                }
            }

            const grouped = await getMaterialsByCourse(courseId);
            if (reqId !== loadReqIdRef.current) return;
            const resolvedMaterials: Record<string, ExtendedMaterial[]> = {};

            const allMaterialIds = grouped.flatMap((g) =>
                g.materials.filter((m) => !m.materialKind).map((m) => m.materialId),
            );
            if (allMaterialIds.length > 0) {
                await queryOptimizer.prefetch(CacheTypes.TEST, allMaterialIds);
            }

            for (const group of grouped) {
                resolvedMaterials[group.moduleId] = await Promise.all(
                    group.materials.map(async (m) => {
                        if (m.materialKind === 'book-delivery') {
                            return {
                                ...m,
                                title: m.bookDeliveryPlacement?.displayTitle || 'Book activity',
                                testType: 'Book',
                                isUnavailable: m.bookDeliveryPlacement?.status !== 'active',
                            };
                        }
                        if (m.materialKind === 'listening-v2-part') {
                            return {
                                ...m,
                                title: m.titleSnapshot || 'Listening Part',
                                testType: 'Listening Part',
                            };
                        }
                        const test = await queryOptimizer.getTest(m.materialId);

                        let isUnavailable = false;
                        if (!m.isCopy && test) {
                            if (!test.isPublic && test.ownerId !== user?.uid) {
                                isUnavailable = true;
                            }
                        }

                        const resolvedTitle = test
                            ? test.testType === 'THCS-THPT'
                                ? test.metadata?.title || test.title || 'Untitled THCS Test'
                                : test.title || 'Untitled'
                            : 'Unknown Material';

                        return {
                            ...m,
                            title: resolvedTitle,
                            testType: test?.testType,
                            isUnavailable,
                        };
                    }),
                );
            }
            if (reqId !== loadReqIdRef.current) return;
            setModuleMaterials(resolvedMaterials);

            detectSyncUpdates(courseId)
                .then((status) => {
                    if (reqId === loadReqIdRef.current) {
                        setSyncStatus(status);
                    }
                })
                .catch((err) => {
                    console.error('Sync detection failed:', err);
                });
        } catch (error) {
            console.error(error);
            if (reqId === loadReqIdRef.current) {
                toast.error('Failed to load modules');
            }
        } finally {
            if (reqId === loadReqIdRef.current) {
                setLoading(false);
            }
        }
    }, [classId, courseId, onModulesCountChange, user?.uid]);

    useEffect(() => {
        setLocalInspectedMaterial(null);
        void loadModules();
        return () => {
            loadReqIdRef.current += 1;
        };
    }, [loadModules]);

    const handleInspectMaterial = useCallback(
        (material: ExtendedMaterial) => {
            trackAction('inspectCourseMaterial', {
                courseId,
                moduleId: material.moduleId,
                materialId: material.materialId,
            });
            if (onInspectMaterial) {
                onInspectMaterial(material);
                return;
            }
            setLocalInspectedMaterial({
                materialId: material.materialId,
                title: material.title,
                courseId: material.courseId || courseId,
                moduleId: material.moduleId,
                materialKind: material.materialKind,
                titleSnapshot: material.titleSnapshot || material.title,
                snapshotVersionId: material.snapshotVersionId,
            });
        },
        [courseId, onInspectMaterial, trackAction],
    );

    const handleMarkComplete = async (moduleId: string) => {
        if (!classId) return;
        try {
            await updateModuleProgress(classId, moduleId, 'completed');
            toast.success('Module marked as completed for this class');
            void loadModules();
        } catch (error) {
            console.error(error);
            toast.error('Failed to mark module complete');
        }
    };

    const handleAddMaterial = async (materialId: string, type: 'link' | 'copy') => {
        if (!targetModuleId || !user) return;
        try {
            trackAction('addMaterial', { courseId, moduleId: targetModuleId, materialId, mode: type });
            if (type === 'link') {
                await linkMaterialToModule(courseId, targetModuleId, materialId);
            } else {
                await copyMaterialToModule(courseId, targetModuleId, materialId, user.uid);
            }
            toast.success(`Material ${type}ed successfully`);
            void loadModules();
        } catch (error) {
            console.error(error);
            toast.error('Failed to add material');
        }
    };

    const handleSyncMaterial = async (linkId: string) => {
        try {
            trackAction('syncMaterial', { courseId, linkId });
            await syncMaterialContentWithOriginal(linkId);
            toast.success('Material synced successfully');
            void loadModules();
        } catch (error) {
            console.error(error);
            toast.error('Failed to sync material');
        }
    };

    const handleRequestRemoveMaterial = (linkId: string) => {
        const material = Object.values(moduleMaterials)
            .flat()
            .find((candidate) => candidate.id === linkId);
        if (!material) return;
        setPendingConfirm({ kind: 'remove-material', material });
    };

    const handleCommitConfirm = async () => {
        if (!pendingConfirm) return;
        setConfirmBusy(true);
        try {
            if (pendingConfirm.kind === 'delete-module') {
                const { module } = pendingConfirm;
                const result = await deleteModule(module.id);
                if (!result.success) {
                    toast.error(result.error || 'Could not delete module.');
                    return;
                }
                trackAction('deleteModule', { courseId, moduleId: module.id });
                toast.success('Module deleted');
                setPendingConfirm(null);
                void loadModules();
                return;
            }

            const { material } = pendingConfirm;
            if (material.materialKind === 'book-delivery') {
                if (!courseBookClient) throw new Error('course_book_routes_disabled');
                trackAction('revokeCourseBook', { courseMaterialId: material.id, courseId });
                await courseBookClient.revoke({
                    operationId: crypto.randomUUID(),
                    courseMaterialId: material.id,
                });
                toast.success(
                    `Revoked "${material.title}" from this Course. Existing immutable records were preserved.`,
                );
            } else {
                await unmountMaterialFromModule(material.id);
                trackAction('removeMaterial', { courseId, linkId: material.id });
                toast.info('Material removed');
            }
            if (localInspectedMaterial?.materialId === material.materialId) {
                setLocalInspectedMaterial(null);
            }
            setPendingConfirm(null);
            void loadModules();
        } catch (error) {
            console.error(error);
            if (
                pendingConfirm.kind === 'remove-material' &&
                pendingConfirm.material.materialKind === 'book-delivery'
            ) {
                toast.error('Could not revoke this Book item from the Course.');
            } else if (pendingConfirm.kind === 'delete-module') {
                toast.error('Failed to delete module');
            } else {
                toast.error('Failed to remove material');
            }
        } finally {
            setConfirmBusy(false);
        }
    };

    const handleReorderMaterials = async (moduleId: string, newOrder: string[]) => {
        const originalMaterials = moduleMaterials[moduleId] || [];
        const currentGroup = moduleMaterials[moduleId] || [];
        const newGroup = newOrder
            .map((id) => currentGroup.find((m) => m.id === id))
            .filter(Boolean) as ExtendedMaterial[];

        setModuleMaterials((prev) => ({
            ...prev,
            [moduleId]: newGroup,
        }));

        try {
            await reorderMaterials(newOrder);
        } catch (error) {
            console.error(error);
            toast.error('Failed to reorder materials');
            setModuleMaterials((prev) => ({
                ...prev,
                [moduleId]: originalMaterials,
            }));
        }
    };

    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
        useSensor(KeyboardSensor, {
            coordinateGetter: sortableKeyboardCoordinates,
        }),
    );

    const handleDragEnd = async (event: DragEndEvent) => {
        const { active, over } = event;

        if (over && active.id !== over.id) {
            const oldIndex = modules.findIndex((m) => m.id === active.id);
            const newIndex = modules.findIndex((m) => m.id === over.id);

            const reordered = arrayMove(modules, oldIndex, newIndex);
            setModules(reordered);

            try {
                const newIds = reordered.map((m) => m.id);
                const result = await reorderModules(courseId, newIds);
                if (!result.success) throw new Error(result.error);
                trackAction('reorderModules', { courseId });
                toast.success('Modules reordered');
            } catch (error) {
                console.error(error);
                toast.error('Failed to save new order');
                void loadModules();
            }
        }
    };

    const activeSelectedMaterialId =
        onInspectMaterial !== undefined
            ? (selectedMaterialId ?? null)
            : (localInspectedMaterial?.materialId ?? null);

    const confirmCopy = useMemo(() => {
        if (!pendingConfirm) return null;
        if (pendingConfirm.kind === 'delete-module') {
            return {
                title: `Delete "${pendingConfirm.module.name}"?`,
                message:
                    'Are you sure you want to delete this module? All materials linked inside will also be removed from this module.',
                confirmLabel: confirmBusy ? 'Deleting...' : 'Delete Module',
            };
        }
        const { material } = pendingConfirm;
        if (material.materialKind === 'book-delivery') {
            return {
                title: `Revoke "${material.title}"?`,
                message:
                    'Revoke this Book item from the Course? Existing immutable Book records will be preserved.',
                confirmLabel: confirmBusy ? 'Revoking...' : 'Revoke Book',
            };
        }
        return {
            title: `Remove "${material.title}"?`,
            message: 'Are you sure you want to remove this material from the module?',
            confirmLabel: confirmBusy ? 'Removing...' : 'Remove Material',
        };
    }, [confirmBusy, pendingConfirm]);

    if (loading) {
        return <TeacherStateBlock variant="loading" title="Loading modules..." compact />;
    }

    return (
        <div className="tco-module-list">
            <div className="tco-section-bar">
                <div className="tco-section-bar__title">
                    <h2 className="tco-section-heading">Modules</h2>
                    <span className="tco-pill is-neutral">
                        {modules.length} {modules.length === 1 ? 'module' : 'modules'}
                    </span>
                </div>
                <button
                    type="button"
                    className="tco-btn is-primary"
                    onClick={() => {
                        setEditingModule(undefined);
                        setIsEditorOpen(true);
                    }}
                >
                    <IconPlus size={15} stroke={2} aria-hidden="true" />
                    <span>Add Module</span>
                </button>
            </div>

            {modules.length === 0 ? (
                <TeacherStateBlock
                    variant="empty"
                    title="No modules yet"
                    detail="Add your first module to organize materials, practice tasks, and live sessions."
                    actionLabel="Add Module"
                    onAction={() => {
                        setEditingModule(undefined);
                        setIsEditorOpen(true);
                    }}
                    compact
                />
            ) : (
                <>
                    {syncStatus?.newModules && syncStatus.newModules.length > 0 && (
                        <NewModuleSyncBanner
                            copyCourseId={courseId}
                            newModules={syncStatus.newModules}
                            onSyncComplete={() => void loadModules()}
                        />
                    )}
                    <DndContext
                        sensors={sensors}
                        collisionDetection={closestCenter}
                        onDragEnd={handleDragEnd}
                    >
                        <SortableContext
                            items={modules.map((m) => m.id)}
                            strategy={verticalListSortingStrategy}
                        >
                            <div className="tco-module-stack">
                                {modules.map((module) => (
                                    <ModuleItem
                                        key={module.id}
                                        module={module}
                                        materials={moduleMaterials[module.id] || []}
                                        isCompleted={moduleProgress[module.id]?.status === 'completed'}
                                        syncStatus={syncStatus?.moduleUpdates.find(
                                            (u) => u.copyModuleId === module.id,
                                        )}
                                        copyCourseId={courseId}
                                        selectedMaterialId={activeSelectedMaterialId}
                                        onSyncComplete={() => void loadModules()}
                                        onMarkComplete={() => void handleMarkComplete(module.id)}
                                        onAddMaterial={() => {
                                            setTargetModuleId(module.id);
                                            setIsMaterialSelectorOpen(true);
                                        }}
                                        onAddListeningPart={
                                            !classId && user
                                                ? () => setPartModuleId(module.id)
                                                : undefined
                                        }
                                        onAddBook={
                                            !classId && courseBookClient
                                                ? () => {
                                                      trackAction('openCourseBookPlacement', {
                                                          courseId,
                                                          moduleId: module.id,
                                                      });
                                                      setTargetBookModuleId(module.id);
                                                  }
                                                : undefined
                                        }
                                        onSyncMaterial={handleSyncMaterial}
                                        onRemoveMaterial={handleRequestRemoveMaterial}
                                        onReorderMaterials={(newOrder) =>
                                            handleReorderMaterials(module.id, newOrder)
                                        }
                                        onInspectMaterial={handleInspectMaterial}
                                        onEdit={() => {
                                            setEditingModule(module);
                                            setIsEditorOpen(true);
                                        }}
                                        onRename={async (newName) => {
                                            const result = await updateModule(module.id, { name: newName });
                                            if (!result.success) {
                                                toast.error(result.error || 'Could not rename module.');
                                                return;
                                            }
                                            trackAction('editModule', {
                                                courseId,
                                                moduleId: module.id,
                                            });
                                            void loadModules();
                                            toast.info('Module renamed');
                                        }}
                                        onDelete={() =>
                                            setPendingConfirm({ kind: 'delete-module', module })
                                        }
                                        onStartSession={
                                            onStartSession
                                                ? () => onStartSession(module)
                                                : undefined
                                        }
                                        onOpenSettings={() => setSettingsModuleId(module.id)}
                                    />
                                ))}
                            </div>
                        </SortableContext>
                    </DndContext>
                </>
            )}

            <ModuleEditor
                opened={isEditorOpen}
                onClose={() => setIsEditorOpen(false)}
                onSuccess={() => void loadModules()}
                courseId={courseId}
                module={editingModule}
            />

            <MaterialSelectorModal
                opened={isMaterialSelectorOpen}
                onClose={() => setIsMaterialSelectorOpen(false)}
                onSelect={handleAddMaterial}
            />

            {partModuleId && user && (
                <ListeningPartCoursePicker
                    ownerId={user.uid}
                    courseId={courseId}
                    moduleId={partModuleId}
                    close={() => setPartModuleId(null)}
                    onLinked={() => void loadModules()}
                />
            )}

            {targetBookModuleId && courseBookClient && user && (
                <CourseBookPlacementModal
                    opened
                    onClose={() => setTargetBookModuleId(null)}
                    teacherId={user.uid}
                    courseId={courseId}
                    moduleId={targetBookModuleId}
                    readCatalog={(bookId) => courseBookClient.catalog(bookId)}
                    place={(request) => courseBookClient.place(request)}
                    onPlaced={() => void loadModules()}
                    trackAction={trackAction}
                />
            )}

            {settingsModuleId && (
                <PracticeSettingsModal
                    opened={true}
                    onClose={() => setSettingsModuleId(null)}
                    courseId={courseId}
                    moduleId={settingsModuleId}
                />
            )}

            <TeacherConfirmDialog
                open={Boolean(pendingConfirm && confirmCopy)}
                title={confirmCopy?.title ?? 'Confirm action'}
                message={confirmCopy?.message ?? ''}
                confirmLabel={confirmCopy?.confirmLabel}
                tone="danger"
                busy={confirmBusy}
                onCancel={() => {
                    if (!confirmBusy) setPendingConfirm(null);
                }}
                onConfirm={handleCommitConfirm}
            />

            {onInspectMaterial === undefined && (
                <CourseMaterialInspector
                    target={localInspectedMaterial}
                    mode="overlay"
                    onClose={() => setLocalInspectedMaterial(null)}
                />
            )}
        </div>
    );
};
