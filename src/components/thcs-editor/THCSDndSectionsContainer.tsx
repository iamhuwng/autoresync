/**
 * THCSDndSectionsContainer — Section drag-and-drop reorder wrapper (Rules 4 & 5).
 * Supports readOnly/disabled mode and recalculates global question numbers on reorder.
 */
import React, { useCallback } from 'react';
import {
    DndContext,
    closestCenter,
    KeyboardSensor,
    PointerSensor,
    useSensor,
    useSensors,
} from '@dnd-kit/core';
import type { DragEndEvent } from '@dnd-kit/core';
import {
    SortableContext,
    verticalListSortingStrategy,
    useSortable,
    arrayMove,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { THCSSection } from '../../types/thcs-test.types';
import { recalculateThcsQuestionNumbers } from '../../utils/thcsQuestionReadiness';

interface SortableSectionProps {
    id: string;
    name: string;
    disabled?: boolean;
    children: React.ReactNode;
}

function SortableSectionItem({ id, name, disabled = false, children }: SortableSectionProps) {
    const {
        attributes,
        listeners,
        setNodeRef,
        transform,
        transition,
        isDragging,
    } = useSortable({ id, disabled });

    const style: React.CSSProperties = {
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.55 : 1,
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        gap: '2px',
    };

    return (
        <div ref={setNodeRef} style={style}>
            {!disabled && (
                <button
                    type="button"
                    {...attributes}
                    {...listeners}
                    className="thcs-icon-btn"
                    style={{
                        width: 20,
                        height: 28,
                        minWidth: 20,
                        minHeight: 28,
                        cursor: isDragging ? 'grabbing' : 'grab',
                        color: 'var(--thcs-ink-muted)',
                        opacity: 0.65,
                    }}
                    title={`Drag to reorder ${name}`}
                    aria-label={`Drag to reorder ${name}`}
                >
                    <svg width="11" height="14" viewBox="0 0 12 16" fill="currentColor" aria-hidden="true">
                        <circle cx="3.5" cy="3.5" r="1.15" />
                        <circle cx="8.5" cy="3.5" r="1.15" />
                        <circle cx="3.5" cy="8" r="1.15" />
                        <circle cx="8.5" cy="8" r="1.15" />
                        <circle cx="3.5" cy="12.5" r="1.15" />
                        <circle cx="8.5" cy="12.5" r="1.15" />
                    </svg>
                </button>
            )}
            <div style={{ flex: 1, minWidth: 0 }}>{children}</div>
        </div>
    );
}

interface THCSDndSectionsContainerProps {
    sections: THCSSection[];
    disabled?: boolean;
    onReorder: (newSections: THCSSection[]) => void;
    renderSection: (section: THCSSection, index: number) => React.ReactNode;
}

export function THCSDndSectionsContainer({
    sections,
    disabled = false,
    onReorder,
    renderSection,
}: THCSDndSectionsContainerProps) {
    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
        useSensor(KeyboardSensor),
    );

    const sectionIds = sections.map((s) => s.id);

    const handleDragEnd = useCallback(
        (event: DragEndEvent) => {
            if (disabled) return;
            const { active, over } = event;
            if (!over || active.id === over.id) return;

            const oldIndex = sections.findIndex((s) => s.id === active.id);
            const newIndex = sections.findIndex((s) => s.id === over.id);
            if (oldIndex === -1 || newIndex === -1) return;

            const reordered = recalculateThcsQuestionNumbers(arrayMove(sections, oldIndex, newIndex));

            // Rule 4: Re-measure after paint
            requestAnimationFrame(() => {
                onReorder(reordered);
            });
        },
        [disabled, sections, onReorder],
    );

    return (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={sectionIds} strategy={verticalListSortingStrategy}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    {sections.map((section, index) => (
                        <SortableSectionItem
                            key={section.id}
                            id={section.id}
                            name={section.name || 'untitled section'}
                            disabled={disabled}
                        >
                            {renderSection(section, index)}
                        </SortableSectionItem>
                    ))}
                </div>
            </SortableContext>
        </DndContext>
    );
}

export default THCSDndSectionsContainer;
