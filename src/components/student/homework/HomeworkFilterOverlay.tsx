import React from 'react';
import { StudentOverlaySurface, useAnchoredPopoverPosition } from '../ui';
import type { HomeworkDeadlineFilter } from './homeworkTimelineModel';

export interface HomeworkFilterOverlayProps {
  open: boolean;
  isMobile: boolean;
  onClose: () => void;
  classOptions: string[];
  materialOptions: Array<{ value: string; label: string }>;
  classOrCourse: string;
  materialType: string;
  deadline: HomeworkDeadlineFilter;
  onChangeClassOrCourse: (value: string) => void;
  onChangeMaterialType: (value: string) => void;
  onChangeDeadline: (value: HomeworkDeadlineFilter) => void;
  onResetFilters: () => void;
  returnFocusTo: React.RefObject<HTMLButtonElement | null>;
  anchorRef?: React.RefObject<HTMLElement | null>;
  matchedCount: number;
}

const DEADLINE_OPTIONS: Array<{ value: HomeworkDeadlineFilter; label: string }> = [
  { value: 'all', label: 'Any deadline' },
  { value: 'due_today_or_overdue', label: 'Overdue & Today' },
  { value: 'this_week', label: 'This week' },
  { value: 'upcoming', label: 'Upcoming (after today)' },
];

export const HomeworkFilterOverlay: React.FC<HomeworkFilterOverlayProps> = ({
  open,
  isMobile,
  onClose,
  classOptions,
  materialOptions,
  classOrCourse,
  materialType,
  deadline,
  onChangeClassOrCourse,
  onChangeMaterialType,
  onChangeDeadline,
  onResetFilters,
  returnFocusTo,
  anchorRef,
  matchedCount,
}) => {
  const popoverStyle = useAnchoredPopoverPosition({
    open,
    isMobile,
    anchorRef: anchorRef ?? returnFocusTo,
    width: 320,
  });

  return (
    <StudentOverlaySurface
      open={open}
      onClose={onClose}
      variant={isMobile ? 'bottom-sheet' : 'popover'}
      title="Homework filters"
      returnFocusTo={returnFocusTo}
      testId="homework-filter-overlay"
      surfaceStyle={popoverStyle}
      footer={
        <div className="student-hw-filter__footer">
          <button
            type="button"
            className="student-btn student-btn--primary student-hw-filter__apply"
            onClick={onClose}
          >
            Show {matchedCount} {matchedCount === 1 ? 'assignment' : 'assignments'}
          </button>
          <button
            type="button"
            className="student-btn student-btn--ghost student-hw-filter__reset"
            onClick={onResetFilters}
          >
            Clear filters
          </button>
        </div>
      }
    >
      <div className="student-hw-filter__fields">
        <label className="student-hw-filter__field">
          <span className="student-hw-filter__label">Class or Course</span>
          <select
            className="student-hw-filter__select"
            value={classOrCourse}
            onChange={(event) => onChangeClassOrCourse(event.target.value)}
            aria-label="Filter by class or course"
          >
            <option value="all">All classes &amp; courses</option>
            {classOptions.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>

        <label className="student-hw-filter__field">
          <span className="student-hw-filter__label">Material type</span>
          <select
            className="student-hw-filter__select"
            value={materialType}
            onChange={(event) => onChangeMaterialType(event.target.value)}
            aria-label="Filter by material type"
          >
            <option value="all">All material types</option>
            {materialOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <label className="student-hw-filter__field">
          <span className="student-hw-filter__label">Deadline</span>
          <select
            className="student-hw-filter__select"
            value={deadline}
            onChange={(event) => onChangeDeadline(event.target.value as HomeworkDeadlineFilter)}
            aria-label="Filter by deadline"
          >
            {DEADLINE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>
    </StudentOverlaySurface>
  );
};
