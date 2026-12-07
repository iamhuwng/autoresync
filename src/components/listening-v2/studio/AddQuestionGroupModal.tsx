import React, { useMemo, useRef, useState } from 'react';
import type { ListeningV2CanonicalTaskType } from '../../../types/listeningV2Taxonomy';
import { useFocusTrap } from '../runtime/hooks/useFocusTrap';
import type { ListeningV2StudioFamilyLabel } from './listeningV2Studio.types';
import { LISTENING_V2_STUDIO_TASK_CATALOG } from './listeningV2StudioFactories';

export interface AddQuestionGroupModalProps {
  readonly open: boolean;
  readonly onSelectTaskType: (taskType: ListeningV2CanonicalTaskType) => void;
  readonly onClose: () => void;
}

const FAMILIES: readonly ListeningV2StudioFamilyLabel[] = [
  'Completion',
  'Structured Layout',
  'Multiple Choice',
  'Matching',
  'Visual Labelling',
];

export const AddQuestionGroupModal: React.FC<AddQuestionGroupModalProps> = ({
  open,
  onSelectTaskType,
  onClose,
}) => {
  const [search, setSearch] = useState('');
  const panelRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap({ active: open, containerRef: panelRef, onClose });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return LISTENING_V2_STUDIO_TASK_CATALOG;
    return LISTENING_V2_STUDIO_TASK_CATALOG.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.family.toLowerCase().includes(q) ||
        item.keywords.some((k) => k.includes(q)),
    );
  }, [search]);

  if (!open) return null;

  return (
    <div
      className="lisv2-studio-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Add Question Group"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        className="lisv2-studio-modal"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="lisv2-studio-row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0, fontSize: '1.125rem' }}>Add Question Group</h2>
          <button type="button" className="lisv2-studio-btn" onClick={onClose}>
            Close
          </button>
        </div>

        <input
          type="search"
          className="lisv2-studio-input"
          aria-label="Search question types"
          placeholder="Search question types (e.g. table, map, choose two, notes)..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        {FAMILIES.map((family) => {
          const items = filtered.filter((entry) => entry.family === family);
          if (items.length === 0) return null;
          return (
            <div key={family} style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              <strong style={{ fontSize: '0.8125rem', color: 'var(--studio-muted)' }}>
                {family}
              </strong>
              <div className="lisv2-studio-catalog-grid">
                {items.map((item) => (
                  <button
                    key={item.taskType}
                    type="button"
                    className="lisv2-studio-catalog-card"
                    onClick={() => {
                      onSelectTaskType(item.taskType);
                      setSearch('');
                      onClose();
                    }}
                  >
                    <strong style={{ fontSize: '0.875rem' }}>{item.label}</strong>
                    <span style={{ fontSize: '0.75rem', color: 'var(--studio-muted)' }}>
                      {item.description}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          );
        })}

        {filtered.length === 0 && (
          <p style={{ margin: 0, color: 'var(--studio-muted)', textAlign: 'center' }}>
            No question types match "{search}".
          </p>
        )}
      </div>
    </div>
  );
};
