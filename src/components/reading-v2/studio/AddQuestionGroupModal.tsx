import { useState } from 'react';
import type { ReadingV2CanonicalTaskType } from '../../../types/readingV2Taxonomy';
import { getReadingV2BuildTaskTypeLabel, TASK_TYPE_CATEGORIES } from './readingV2StudioTaskMeta';

export interface AddQuestionGroupModalProps {
  readonly onClose: () => void;
  readonly onContinue: (taskType: ReadingV2CanonicalTaskType) => void;
}

export function AddQuestionGroupModal({ onClose, onContinue }: AddQuestionGroupModalProps) {
  const [searchValue, setSearchValue] = useState('');
  const [selectedTaskType, setSelectedTaskType] = useState<ReadingV2CanonicalTaskType | null>(null);
  const normalizedSearch = searchValue.trim().toLowerCase();
  const visibleCategories = TASK_TYPE_CATEGORIES.map((category) => ({
    ...category,
    taskTypes: category.taskTypes.filter((taskType) =>
      getReadingV2BuildTaskTypeLabel(taskType).toLowerCase().includes(normalizedSearch),
    ),
  })).filter((category) => category.taskTypes.length > 0);

  return (
    <div className="rv2-modal-backdrop" role="presentation">
      <section
        className="rv2-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="reading-v2-add-question-group-title"
      >
        <header className="rv2-modal-header">
          <h2 id="reading-v2-add-question-group-title">Add Question Group</h2>
          <button
            className="rv2-soft-btn is-xs"
            type="button"
            aria-label="Close add question group modal"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="rv2-modal-search">
          <label className="rv2-popover-field">
            <span className="reading-v2-studio__sr-only">Search question types</span>
            <input
              aria-label="Search question types"
              placeholder="Search question types..."
              value={searchValue}
              onChange={(event) => setSearchValue(event.currentTarget.value)}
            />
          </label>
        </div>

        <div className="rv2-modal-grid">
          {visibleCategories.map((category) => (
            <details
              key={category.category}
              className="rv2-modal-category"
              open={normalizedSearch.length > 0}
            >
              <summary>
                <span>{category.category}</span>
                <span className="rv2-sheet-meta">{category.taskTypes.length}</span>
              </summary>
              <div className="rv2-modal-types">
                {category.taskTypes.map((taskType) => {
                  const selected = selectedTaskType === taskType;
                  return (
                    <button
                      key={taskType}
                      className="rv2-modal-type-btn"
                      type="button"
                      aria-pressed={selected}
                      data-selected={selected ? 'true' : 'false'}
                      onClick={() => setSelectedTaskType(taskType)}
                    >
                      <span>{getReadingV2BuildTaskTypeLabel(taskType)}</span>
                    </button>
                  );
                })}
              </div>
            </details>
          ))}
        </div>

        <footer className="rv2-modal-footer">
          <button className="rv2-soft-btn is-outlined" type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            className="rv2-soft-btn is-primary"
            type="button"
            disabled={!selectedTaskType}
            onClick={() => {
              if (selectedTaskType) onContinue(selectedTaskType);
            }}
          >
            Continue
          </button>
        </footer>
      </section>
    </div>
  );
}
