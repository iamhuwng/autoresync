import React, { useState } from 'react';
import { Link } from 'react-router-dom';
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
    useSortable,
    arrayMove,
    SortableContext,
    sortableKeyboardCoordinates,
    verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
    IconAlertTriangle,
    IconBook,
    IconBooks,
    IconCheck,
    IconChevronRight,
    IconEdit,
    IconGripVertical,
    IconPlayerPlay,
    IconPlus,
    IconRefresh,
    IconSettings,
    IconTrash,
} from '@tabler/icons-react';
import { buildRoute } from '../../constants/routes';
import type { CourseMaterial, Module } from '../../types/course.types';
import type { ModuleSyncStatus } from '../../services/courseSyncService';
import { formatCourseVietnamDate } from '../../pages/teacher-courses/coursePresentation';
import { ModuleSyncBanner } from './ModuleSyncBanner';

export interface ExtendedMaterial extends CourseMaterial {
    title: string;
    testType?: string;
    isUnavailable?: boolean;
}

export interface ModuleItemProps {
    module: Module;
    materials?: ExtendedMaterial[];
    isCompleted?: boolean;
    syncStatus?: ModuleSyncStatus;
    copyCourseId?: string;
    selectedMaterialId?: string | null;
    onSyncComplete?: () => void;
    onMarkComplete?: () => void;
    onAddMaterial?: () => void;
    onAddListeningPart?: () => void;
    onAddBook?: () => void;
    onSyncMaterial?: (linkId: string) => Promise<void>;
    onRemoveMaterial?: (linkId: string) => void | Promise<void>;
    onReorderMaterials?: (newOrder: string[]) => Promise<void>;
    onInspectMaterial?: (material: ExtendedMaterial) => void;
    onEdit: () => void;
    onDelete: () => void;
    onRename?: (newName: string) => Promise<void>;
    onStartSession?: () => void;
    onOpenSettings?: () => void;
}

const SortableMaterialItem = ({
    material,
    isSelected,
    onInspect,
    onSync,
    onRemove,
}: {
    material: ExtendedMaterial;
    isSelected: boolean;
    onInspect?: (material: ExtendedMaterial) => void;
    onSync?: (id: string) => Promise<void>;
    onRemove?: (id: string) => void | Promise<void>;
}) => {
    const { attributes, listeners, setNodeRef, transform, transition } = useSortable({
        id: material.id,
    });

    const style = {
        transform: CSS.Transform.toString(transform),
        transition,
    };

    return (
        <div ref={setNodeRef} style={style}>
            <div className={`tco-material-row${isSelected ? ' is-inspected' : ''}`}>
                <div className="tco-material-row__left">
                    <div
                        {...attributes}
                        {...listeners}
                        className="tco-drag-handle"
                        data-testid="material-drag-handle"
                    >
                        <IconGripVertical size={14} stroke={1.8} aria-hidden="true" />
                    </div>
                    <IconBook size={14} stroke={1.8} aria-hidden="true" />
                    {material.materialKind === 'book-delivery' ? (
                        <Link
                            to={buildRoute('TEACHER_MATERIAL_BOOK', { bookId: material.materialId })}
                            className="tco-material-row__btn"
                            title={material.title}
                        >
                            {material.title}
                        </Link>
                    ) : (
                        <button
                            type="button"
                            className="tco-material-row__btn"
                            title={material.title}
                            aria-pressed={isSelected}
                            onClick={() => onInspect?.(material)}
                        >
                            {material.title}
                        </button>
                    )}
                    {material.materialKind === 'book-delivery' && (
                        <span className="tco-pill is-active">Book</span>
                    )}
                    {material.materialKind === 'listening-v2-part' && (
                        <span className="tco-pill is-active">Listening Part</span>
                    )}
                    {material.isCopy && <span className="tco-pill is-neutral">Copy</span>}
                    {material.isUnavailable && (
                        <span className="tco-pill is-danger">
                            <IconAlertTriangle size={10} stroke={2} aria-hidden="true" />
                            Unavailable
                        </span>
                    )}
                    {material.isCopy && material.syncedAt && (
                        <span className="tco-material-row__sync-note">
                            Synced: {formatCourseVietnamDate(material.syncedAt)}
                        </span>
                    )}
                </div>

                <div className="tco-icon-rail">
                    {material.isCopy && onSync && (
                        <button
                            type="button"
                            className="tco-btn is-compact"
                            onClick={() => void onSync(material.id)}
                        >
                            <IconRefresh size={12} stroke={1.8} aria-hidden="true" />
                            <span>Sync</span>
                        </button>
                    )}
                    {onRemove && (
                        <button
                            type="button"
                            className="tco-icon-btn is-danger"
                            onClick={() => void onRemove(material.id)}
                            aria-label={
                                material.materialKind === 'book-delivery'
                                    ? 'Revoke Book item'
                                    : 'Remove material'
                            }
                            title={
                                material.materialKind === 'book-delivery'
                                    ? 'Revoke Book item'
                                    : 'Remove material'
                            }
                        >
                            <IconTrash size={14} stroke={1.8} aria-hidden="true" />
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
};

export const ModuleItem: React.FC<ModuleItemProps> = ({
    module,
    materials = [],
    isCompleted,
    syncStatus,
    copyCourseId,
    selectedMaterialId,
    onSyncComplete,
    onMarkComplete,
    onAddMaterial,
    onAddListeningPart,
    onAddBook,
    onSyncMaterial,
    onRemoveMaterial,
    onReorderMaterials,
    onInspectMaterial,
    onEdit,
    onDelete,
    onRename,
    onStartSession,
    onOpenSettings,
}) => {
    const [isEditingName, setIsEditingName] = useState(false);
    const [editedName, setEditedName] = useState(module.name);
    const [isOpen, setIsOpen] = useState(false);

    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
    );

    const handleDragEnd = (event: DragEndEvent) => {
        const { active, over } = event;
        if (over && active.id !== over.id && onReorderMaterials) {
            const oldIndex = materials.findIndex((m) => m.id === active.id);
            const newIndex = materials.findIndex((m) => m.id === over.id);
            if (oldIndex !== -1 && newIndex !== -1) {
                const newOrder = arrayMove(materials, oldIndex, newIndex).map((m) => m.id);
                void onReorderMaterials(newOrder);
            }
        }
    };

    const { attributes, listeners, setNodeRef, transform, transition } = useSortable({
        id: module.id,
    });

    const style = {
        transform: CSS.Transform.toString(transform),
        transition,
    };

    const handleRename = async () => {
        const trimmed = editedName.trim();
        if (trimmed === '' || trimmed === module.name) {
            setIsEditingName(false);
            setEditedName(module.name);
            return;
        }

        if (onRename) {
            await onRename(trimmed);
        }
        setIsEditingName(false);
    };

    const materialCount = materials.length > 0 ? materials.length : (module.materialsCount || 0);

    return (
        <article className="tco-module-card" ref={setNodeRef} style={style}>
            <div className="tco-module-card__head">
                <div className="tco-module-card__left">
                    <div
                        {...attributes}
                        {...listeners}
                        className="tco-drag-handle"
                        data-testid="drag-handle"
                    >
                        <IconGripVertical size={16} stroke={1.8} aria-hidden="true" />
                    </div>

                    <button
                        type="button"
                        className="tco-icon-btn"
                        onClick={() => setIsOpen((prev) => !prev)}
                        aria-label="Toggle materials"
                        aria-expanded={isOpen}
                    >
                        <IconChevronRight
                            size={14}
                            stroke={1.9}
                            className={`tco-module__chevron${isOpen ? ' is-open' : ''}`}
                            aria-hidden="true"
                        />
                    </button>

                    {isEditingName ? (
                        <input
                            aria-label="Module name"
                            className="tco-module__rename-input"
                            value={editedName}
                            onChange={(event) => setEditedName(event.currentTarget.value)}
                            onBlur={() => void handleRename()}
                            onKeyDown={(event: React.KeyboardEvent) => {
                                if (event.key === 'Enter') void handleRename();
                                if (event.key === 'Escape') {
                                    setIsEditingName(false);
                                    setEditedName(module.name);
                                }
                            }}
                            autoFocus
                        />
                    ) : (
                        <div className="tco-module__copy">
                            <button
                                type="button"
                                className="tco-module__title-btn"
                                title={module.name}
                                onClick={() => {
                                    setEditedName(module.name);
                                    setIsEditingName(true);
                                }}
                            >
                                {module.name}
                            </button>
                            <div className="tco-row-meta">
                                <span>
                                    {materialCount} {materialCount === 1 ? 'material' : 'materials'}
                                </span>

                                {syncStatus && syncStatus.pendingMaterials.length > 0 && (
                                    <span className="tco-pill is-warm">
                                        {syncStatus.pendingMaterials.length}{' '}
                                        {syncStatus.pendingMaterials.length === 1 ? 'update' : 'updates'}
                                    </span>
                                )}

                                {isCompleted && (
                                    <span className="tco-pill is-active">
                                        <IconCheck size={10} stroke={2.2} aria-hidden="true" />
                                        Done
                                    </span>
                                )}

                                <span
                                    className={`tco-pill ${
                                        module.accessType === 'sequential' ? 'is-warm' : 'is-neutral'
                                    }`}
                                >
                                    {module.accessType === 'sequential' ? 'Sequential' : 'Open'}
                                </span>
                            </div>
                        </div>
                    )}
                </div>

                <div className="tco-module__actions">
                    {onStartSession && materials.length > 0 && (
                        <button
                            type="button"
                            title="Start a session for this module"
                            className="tco-btn is-compact is-primary"
                            onClick={onStartSession}
                        >
                            <IconPlayerPlay size={13} stroke={1.9} aria-hidden="true" />
                            <span>Start</span>
                        </button>
                    )}
                    {onAddMaterial && (
                        <button
                            type="button"
                            title="Add material to this module"
                            className="tco-icon-btn is-accent"
                            onClick={onAddMaterial}
                            aria-label="Add material"
                        >
                            <IconPlus size={14} stroke={1.9} aria-hidden="true" />
                        </button>
                    )}
                    {onAddListeningPart && (
                        <button
                            type="button"
                            title="Add a published Listening Part to this module"
                            className="tco-btn is-compact"
                            onClick={onAddListeningPart}
                        >
                            Add Listening Part
                        </button>
                    )}
                    {onAddBook && (
                        <button
                            type="button"
                            title="Add a published Book to this module"
                            className="tco-icon-btn"
                            onClick={onAddBook}
                            aria-label="Add Book"
                        >
                            <IconBooks size={14} stroke={1.8} aria-hidden="true" />
                        </button>
                    )}
                    {module.accessType === 'sequential' && !isCompleted && onMarkComplete && (
                        <button
                            type="button"
                            title="Mark as completed for this class"
                            className="tco-icon-btn is-accent"
                            onClick={onMarkComplete}
                            aria-label="Mark complete"
                        >
                            <IconCheck size={14} stroke={1.9} aria-hidden="true" />
                        </button>
                    )}
                    {onOpenSettings && (
                        <button
                            type="button"
                            title="Configure Practice Settings for Module"
                            className="tco-icon-btn"
                            onClick={onOpenSettings}
                            aria-label="Practice Settings"
                        >
                            <IconSettings size={14} stroke={1.8} aria-hidden="true" />
                        </button>
                    )}
                    <button
                        type="button"
                        className="tco-icon-btn"
                        onClick={onEdit}
                        aria-label="Edit module"
                        title="Edit module"
                    >
                        <IconEdit size={14} stroke={1.8} aria-hidden="true" />
                    </button>
                    <button
                        type="button"
                        className="tco-icon-btn is-danger"
                        onClick={onDelete}
                        aria-label="Delete module"
                        title="Delete module"
                    >
                        <IconTrash size={14} stroke={1.8} aria-hidden="true" />
                    </button>
                </div>
            </div>

            {isOpen && (
                <div className="tco-module__body">
                    {syncStatus && copyCourseId && onSyncComplete && syncStatus.pendingMaterials.length > 0 && (
                        <ModuleSyncBanner
                            copyCourseId={copyCourseId}
                            syncStatus={syncStatus}
                            onSyncComplete={onSyncComplete}
                        />
                    )}
                    <DndContext
                        id={`dnd-module-${module.id}`}
                        sensors={sensors}
                        collisionDetection={closestCenter}
                        onDragEnd={handleDragEnd}
                    >
                        <SortableContext
                            items={materials.map((m) => m.id)}
                            strategy={verticalListSortingStrategy}
                        >
                            <div className="tco-materials-list">
                                {materials.length === 0 && (
                                    <p className="tco-material-row__empty">No materials in this module</p>
                                )}
                                {materials.map((mat) => (
                                    <SortableMaterialItem
                                        key={mat.id}
                                        material={mat}
                                        isSelected={selectedMaterialId === mat.materialId}
                                        onInspect={onInspectMaterial}
                                        onSync={onSyncMaterial}
                                        onRemove={onRemoveMaterial}
                                    />
                                ))}
                            </div>
                        </SortableContext>
                    </DndContext>
                </div>
            )}
        </article>
    );
};
