import React from 'react';
import { StudentOverlaySurface, useAnchoredPopoverPosition } from '../ui';
import type { MaterialCatalogMaterialKind } from '../../../types/materialCatalog.types';
import type {
  StudentMaterialFacetCounts,
  StudentMaterialSearchFacets,
} from '../../../services/studentMaterialSearch.service';
import {
  formatExamTypeLabel,
  formatMaterialKindLabel,
  formatSkillLabel,
} from './libraryLabels';

export interface LibraryFilterOverlayProps {
  open: boolean;
  isMobile: boolean;
  onClose: () => void;
  facets: StudentMaterialSearchFacets;
  availableCounts: Omit<StudentMaterialFacetCounts, 'totalMatches'>;
  totalMatches: number;
  onToggleExamType: (value: string) => void;
  onToggleSkill: (value: string) => void;
  onToggleMaterialKind: (value: MaterialCatalogMaterialKind) => void;
  onToggleGradeLevel: (value: number) => void;
  onResetFilters: () => void;
  returnFocusTo: React.RefObject<HTMLButtonElement | null>;
  anchorRef?: React.RefObject<HTMLElement | null>;
}

const EXAM_ORDER = ['ielts', 'thcs', 'general'];
const SKILL_ORDER = ['reading', 'listening', 'writing', 'grammar', 'vocabulary', 'speaking'];
const KIND_ORDER: MaterialCatalogMaterialKind[] = [
  'full-test',
  'listening-v2-full-test',
  'listening-v2-part',
  'listening-part',
  'writing-prompt',
  'thcs-thpt-test',
  'book',
  'grammar-worksheet',
  'vocabulary-set',
  'interactive-activity',
];

function buildOrderedOptions<T extends string>(
  preferredOrder: readonly T[],
  counts: Readonly<Record<string, number>>,
  selected: readonly T[] | undefined,
): T[] {
  const present = new Set<T>();
  for (const [key, count] of Object.entries(counts)) {
    if (count > 0) present.add(key as T);
  }
  for (const key of selected ?? []) {
    present.add(key);
  }

  const ordered: T[] = [];
  for (const key of preferredOrder) {
    if (present.has(key)) {
      ordered.push(key);
      present.delete(key);
    }
  }
  for (const extra of Array.from(present).sort()) {
    ordered.push(extra);
  }
  return ordered;
}

/**
 * Multi-select OR/AND filter overlay (LB-4).
 * Desktop: anchored popover. Phone: bottom sheet with live match count on Apply.
 */
export const LibraryFilterOverlay: React.FC<LibraryFilterOverlayProps> = ({
  open,
  isMobile,
  onClose,
  facets,
  availableCounts,
  totalMatches,
  onToggleExamType,
  onToggleSkill,
  onToggleMaterialKind,
  onToggleGradeLevel,
  onResetFilters,
  returnFocusTo,
  anchorRef,
}) => {
  const popoverStyle = useAnchoredPopoverPosition({
    open,
    isMobile,
    anchorRef: anchorRef ?? returnFocusTo,
    width: 348,
  });
  const examOptions = buildOrderedOptions(EXAM_ORDER, availableCounts.byExamType, facets.examTypes);
  const skillOptions = buildOrderedOptions(SKILL_ORDER, availableCounts.bySkill, facets.skillIds);
  const kindOptions = buildOrderedOptions(
    KIND_ORDER,
    availableCounts.byMaterialKind,
    facets.materialKinds,
  );
  const gradeOptions = Array.from(
    new Set([
      ...Object.keys(availableCounts.byGradeLevel).map(Number),
      ...(facets.gradeLevels ?? []),
    ]),
  )
    .filter((grade) => Number.isFinite(grade) && grade > 0)
    .sort((a, b) => a - b);

  return (
    <StudentOverlaySurface
      open={open}
      onClose={onClose}
      variant={isMobile ? 'bottom-sheet' : 'popover'}
      title="Filter materials"
      returnFocusTo={returnFocusTo}
      testId="library-filter-overlay"
      surfaceStyle={popoverStyle}
      footer={
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
          <button type="button" className="student-btn" onClick={onResetFilters}>
            Reset
          </button>
          <button
            type="button"
            className="student-btn student-btn--primary"
            onClick={onClose}
            data-testid="library-filter-apply"
          >
            Show {totalMatches} {totalMatches === 1 ? 'result' : 'results'}
          </button>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {examOptions.length > 0 && (
          <div className="student-lib-filter-group">
            <span className="student-lib-filter-group__title">Learning context</span>
            <div className="student-lib-filter-options">
              {examOptions.map((exam) => {
                const selected = facets.examTypes?.includes(exam) ?? false;
                const count = availableCounts.byExamType[exam] ?? 0;
                return (
                  <button
                    key={exam}
                    type="button"
                    aria-pressed={selected}
                    className={`student-lib-filter-option ${selected ? 'student-lib-filter-option--selected' : ''}`}
                    onClick={() => onToggleExamType(exam)}
                  >
                    <span>{formatExamTypeLabel(exam)}</span>
                    <span style={{ opacity: 0.78 }}>({count})</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {skillOptions.length > 0 && (
          <div className="student-lib-filter-group">
            <span className="student-lib-filter-group__title">Skill</span>
            <div className="student-lib-filter-options">
              {skillOptions.map((skill) => {
                const selected = facets.skillIds?.includes(skill) ?? false;
                const count = availableCounts.bySkill[skill] ?? 0;
                return (
                  <button
                    key={skill}
                    type="button"
                    aria-pressed={selected}
                    className={`student-lib-filter-option ${selected ? 'student-lib-filter-option--selected' : ''}`}
                    onClick={() => onToggleSkill(skill)}
                  >
                    <span>{formatSkillLabel(skill)}</span>
                    <span style={{ opacity: 0.78 }}>({count})</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {kindOptions.length > 0 && (
          <div className="student-lib-filter-group">
            <span className="student-lib-filter-group__title">Material type</span>
            <div className="student-lib-filter-options">
              {kindOptions.map((kind) => {
                const selected = facets.materialKinds?.includes(kind) ?? false;
                const count = availableCounts.byMaterialKind[kind] ?? 0;
                return (
                  <button
                    key={kind}
                    type="button"
                    aria-pressed={selected}
                    className={`student-lib-filter-option ${selected ? 'student-lib-filter-option--selected' : ''}`}
                    onClick={() => onToggleMaterialKind(kind)}
                  >
                    <span>{formatMaterialKindLabel(kind)}</span>
                    <span style={{ opacity: 0.78 }}>({count})</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {gradeOptions.length > 0 && (
          <div className="student-lib-filter-group">
            <span className="student-lib-filter-group__title">Grade level</span>
            <div className="student-lib-filter-options">
              {gradeOptions.map((grade) => {
                const selected = facets.gradeLevels?.includes(grade) ?? false;
                const count = availableCounts.byGradeLevel[grade] ?? 0;
                return (
                  <button
                    key={grade}
                    type="button"
                    aria-pressed={selected}
                    className={`student-lib-filter-option ${selected ? 'student-lib-filter-option--selected' : ''}`}
                    onClick={() => onToggleGradeLevel(grade)}
                  >
                    <span>Grade {grade}</span>
                    <span style={{ opacity: 0.78 }}>({count})</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </StudentOverlaySurface>
  );
};
