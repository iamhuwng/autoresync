import React from 'react';
import type { StudentMaterialSearchItem } from '../../../services/studentMaterialSearch.service';
import {
  formatDurationOrQuestions,
  formatExamTypeLabel,
  formatHistoryCue,
  formatMaterialKindLabel,
  getFamilyToneClass,
} from './libraryLabels';

export interface LibraryResultRowProps {
  item: StudentMaterialSearchItem;
  onSelect: (item: StudentMaterialSearchItem) => void;
}

function renderFamilyIcon(item: StudentMaterialSearchItem) {
  if (item.materialKind === 'book') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 5c3-2 6-1 8 1 2-2 5-3 8-1v14c-3-1-6-1-8 1-2-2-5-2-8-1zM12 6v14" />
      </svg>
    );
  }
  if (item.skillId === 'listening') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 13v-2a8 8 0 0 1 16 0v2M4 12h4v8H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 1-2zm16 0h-4v8h3a2 2 0 0 0 2-2v-4a2 2 0 0 0-1-2z" />
      </svg>
    );
  }
  if (item.skillId === 'writing' || item.materialKind === 'writing-prompt') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="m4 20 5-1L20 8l-4-4L5 15zM13 7l4 4" />
      </svg>
    );
  }
  if (item.skillId === 'speaking') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M9 4h6v11H9zM6 11v2a6 6 0 0 0 12 0v-2M12 19v3" />
      </svg>
    );
  }
  if (item.examType === 'thcs' || item.materialKind === 'thcs-thpt-test') {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 10l9-5 9 5-9 5zM7 13v5c3 2 7 2 10 0v-5" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="5" y="4" width="14" height="16" rx="2" />
      <path d="M8 8h8M8 12h8M8 16h5" />
    </svg>
  );
}

/**
 * Editorial hairline Library result row (LB-5, discovery-1366x768.png).
 * Selecting a row opens the preview overlay — never auto-starts a test or timer (LB-7).
 */
export const LibraryResultRow: React.FC<LibraryResultRowProps> = ({ item, onSelect }) => {
  const kindLabel = formatMaterialKindLabel(item.materialKind);
  const examLabel = formatExamTypeLabel(item.examType);
  const sizeLabel = formatDurationOrQuestions(item);
  const historyCue = formatHistoryCue(item);
  const toneClass = getFamilyToneClass(item);
  const rightMeta = historyCue || sizeLabel || kindLabel;

  return (
    <button
      type="button"
      className="student-lib-row"
      onClick={() => onSelect(item)}
      data-testid={`library-row-${item.id}`}
    >
      <span className={`student-lib-row__icon ${toneClass}`} aria-hidden="true">
        {renderFamilyIcon(item)}
      </span>

      <span className="student-lib-row__main">
        <span className="student-lib-row__title">{item.title}</span>
        <span className="student-lib-row__meta">
          {examLabel && <span>{examLabel} ·</span>}
          <span>{kindLabel}</span>
          {typeof item.gradeLevel === 'number' && <span>· Grade {item.gradeLevel}</span>}
          {historyCue && sizeLabel && <span>· {sizeLabel}</span>}
        </span>
      </span>

      <span className="student-lib-row__cue">{rightMeta}</span>
      <span className="student-lib-row__chev" aria-hidden="true">›</span>
    </button>
  );
};
