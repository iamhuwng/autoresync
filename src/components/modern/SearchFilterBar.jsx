import React from 'react';
import { Input, Button, NativeSelect } from './index';
import {
  BookOpenIcon,
  EditIcon,
  FileIcon,
  GlobeIcon,
  GridIcon,
  HeadphonesIcon,
  LockIcon,
  MicIcon,
  PlusIcon,
  SchoolIcon,
  SearchIcon,
} from './icons.jsx';
import MaterialViewModeToggle from './MaterialViewModeToggle';
import './SearchFilterBar.css';

const SKILL_FILTER_OPTIONS = [
  { value: 'all', label: 'All Skills', icon: GridIcon },
  { value: 'reading', label: 'Reading', icon: BookOpenIcon },
  { value: 'listening', label: 'Listening', icon: HeadphonesIcon },
  { value: 'writing', label: 'Writing', icon: EditIcon },
  { value: 'speaking', label: 'Speaking', icon: MicIcon },
];

const VISIBILITY_FILTER_OPTIONS = [
  { value: 'all', label: 'All Visibility', icon: GridIcon },
  { value: 'private', label: 'Private', icon: LockIcon },
  { value: 'public', label: 'Public', icon: GlobeIcon },
];

const DRAFT_TYPE_FILTER_OPTIONS = [
  { value: 'all', label: 'All Drafts', icon: GridIcon },
  { value: 'reading-v2-composition', label: 'IELTS Reading', icon: BookOpenIcon },
  { value: 'listening', label: 'IELTS Listening', icon: HeadphonesIcon },
  { value: 'writing', label: 'IELTS Writing', icon: EditIcon },
  { value: 'thcs', label: 'THCS-THPT', icon: SchoolIcon },
];

const SCOPE_ICON_BY_VALUE = {
  private: LockIcon,
  public: GlobeIcon,
  archived: FileIcon,
};

function IconFilterGroup({ label, value, options, onChange }) {
  return (
    <div
      className="search-filter-bar__visibility"
      role="group"
      aria-label={label}
    >
      {options.map(({ value: optionValue, label: optionLabel, icon }) => {
        const Icon = icon || SCOPE_ICON_BY_VALUE[optionValue] || FileIcon;
        const isActive = value === optionValue;

        return (
          <button
            key={optionValue}
            type="button"
            className={`search-filter-bar__visibility-button${isActive ? ' search-filter-bar__visibility-button--active' : ''}`}
            aria-label={optionLabel}
            aria-pressed={isActive}
            title={optionLabel}
            onClick={() => onChange(optionValue)}
          >
            <Icon size={15} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

const SearchFilterBar = ({
  searchTerm,
  onSearchChange,
  contentFilter,
  thcsGradeFilter,
  onThcsGradeFilterChange,
  thcsExamTypeFilter,
  onThcsExamTypeFilterChange,
  onCreateNew,
  createLabel = 'Create New Test',
  showCreateButton = true,
  viewMode,
  onViewModeChange,
  visibilityScope,
  onVisibilityScopeChange,
  visibilityLabel,
  visibilityScopeOptions,
  activeTestTypeId,
  skillFilter = 'all',
  onSkillFilterChange,
  visibilityFilter = 'all',
  onVisibilityFilterChange,
  draftKindFilter = 'all',
  onDraftKindFilterChange,
}) => {
  const showViewModeToggle = Boolean(viewMode && typeof onViewModeChange === 'function');
  const showVisibilityScope = Boolean(visibilityScope && typeof onVisibilityScopeChange === 'function');
  const scopeOptions = visibilityScopeOptions || [
    { value: 'private', label: 'Private', icon: LockIcon },
    { value: 'public', label: 'Public', icon: GlobeIcon },
  ];

  return (
    <div className="search-filter-bar">
      <div className="search-filter-bar__search">
        <Input
          placeholder="Search by title or keyword..."
          aria-label="Search materials"
          icon={<SearchIcon size={16} />}
          value={searchTerm}
          onChange={(e) => onSearchChange(e.target.value)}
          variant="default"
          size="md"
        />
        {searchTerm && (
          <button
            type="button"
            className="search-filter-bar__clear"
            aria-label="Clear search"
            onClick={() => onSearchChange('')}
          >
            <span aria-hidden="true">×</span>
          </button>
        )}
      </div>

      {(contentFilter === 'my' || contentFilter === 'public') && (
        <>
          {/thcs|thpt/i.test(activeTestTypeId || '') ? (
            <>
              <NativeSelect
                aria-label="Grade"
                value={thcsGradeFilter}
                onChange={(value) => onThcsGradeFilterChange(value || 'all')}
                options={[
                  { value: 'all', label: 'All Grades' },
                  { value: '6', label: 'Grade 6' },
                  { value: '7', label: 'Grade 7' },
                  { value: '8', label: 'Grade 8' },
                  { value: '9', label: 'Grade 9' },
                  { value: '10', label: 'Grade 10' },
                  { value: '11', label: 'Grade 11' },
                  { value: '12', label: 'Grade 12' },
                ]}
              />
              <NativeSelect
                aria-label="Exam Type"
                value={thcsExamTypeFilter}
                onChange={(value) => onThcsExamTypeFilterChange(value || 'all')}
                options={[
                  { value: 'all', label: 'All Exam Types' },
                  { value: 'Giữa Kì', label: 'Giữa Kì' },
                  { value: 'Cuối Kì', label: 'Cuối Kì' },
                  { value: 'Kiểm Tra', label: 'Kiểm Tra' },
                  { value: '15 Phút', label: '15 Phút' },
                  { value: 'THPT QG', label: 'THPT QG' },
                ]}
              />
            </>
          ) : onSkillFilterChange && (
            <IconFilterGroup
              label="Skill"
              value={skillFilter}
              options={SKILL_FILTER_OPTIONS}
              onChange={onSkillFilterChange}
            />
          )}
          {contentFilter === 'my' && onVisibilityFilterChange && (
            <IconFilterGroup
              label="Visibility"
              value={visibilityFilter}
              options={VISIBILITY_FILTER_OPTIONS}
              onChange={onVisibilityFilterChange}
            />
          )}
        </>
      )}

      {contentFilter === 'drafts' && onDraftKindFilterChange && (
        <IconFilterGroup
          label="Draft Type"
          value={draftKindFilter}
          options={DRAFT_TYPE_FILTER_OPTIONS}
          onChange={(value) => onDraftKindFilterChange(value || 'all')}
        />
      )}

      {showViewModeToggle && (
        <div className="search-filter-bar__view-toggle">
          <MaterialViewModeToggle value={viewMode} onChange={onViewModeChange} />
        </div>
      )}

      {showVisibilityScope && (
        <IconFilterGroup
          label={visibilityLabel || 'Visibility'}
          value={visibilityScope}
          options={scopeOptions}
          onChange={onVisibilityScopeChange}
        />
      )}

      {showCreateButton && (
        <Button
          variant="primary"
          onClick={onCreateNew}
        >
          {!createLabel.startsWith('+') && <PlusIcon size={15} aria-hidden="true" />}
          {createLabel}
        </Button>
      )}
    </div>
  );
};

export default SearchFilterBar;
