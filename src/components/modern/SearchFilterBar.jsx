import React from 'react';
import { Input, Button, NativeSelect } from './index';
import { FileIcon, GlobeIcon, LockIcon, PlusIcon, SearchIcon } from './icons.jsx';
import MaterialViewModeToggle from './MaterialViewModeToggle';
import './SearchFilterBar.css';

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
  const scopeIconByValue = {
    private: LockIcon,
    public: GlobeIcon,
    archived: FileIcon,
  };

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
            <NativeSelect aria-label="Skill" value={skillFilter} onChange={onSkillFilterChange}
              options={[
                { value: 'all', label: 'All Skills' },
                { value: 'reading', label: 'Reading' },
                { value: 'listening', label: 'Listening' },
                { value: 'writing', label: 'Writing' },
                { value: 'speaking', label: 'Speaking' },
              ]} />
          )}
          {contentFilter === 'my' && onVisibilityFilterChange && (
            <NativeSelect aria-label="Visibility" value={visibilityFilter} onChange={onVisibilityFilterChange}
              options={[{ value: 'all', label: 'All Visibility' }, { value: 'private', label: 'Private' },
                { value: 'public', label: 'Public' }]} />
          )}
        </>
      )}

      {contentFilter === 'drafts' && onDraftKindFilterChange && (
        <NativeSelect
          aria-label="Draft Type"
          value={draftKindFilter}
          onChange={(value) => onDraftKindFilterChange(value || 'all')}
          options={[
            { value: 'all', label: 'All Drafts' },
            { value: 'reading-v2-composition', label: 'IELTS Reading' },
            { value: 'listening', label: 'IELTS Listening' },
            { value: 'writing', label: 'IELTS Writing' },
            { value: 'thcs', label: 'THCS-THPT' },
          ]}
        />
      )}

      {showViewModeToggle && (
        <div className="search-filter-bar__view-toggle">
          <MaterialViewModeToggle value={viewMode} onChange={onViewModeChange} />
        </div>
      )}

      {showVisibilityScope && (
        <div
          className="search-filter-bar__visibility"
          role="group"
          aria-label={visibilityLabel || 'Visibility'}
        >
          {scopeOptions.map(({ value, label, icon }) => {
            const Icon = icon || scopeIconByValue[value] || FileIcon;
            const isActive = visibilityScope === value;

            return (
              <button
                key={value}
                type="button"
                className={`search-filter-bar__visibility-button${isActive ? ' search-filter-bar__visibility-button--active' : ''}`}
                aria-label={label}
                aria-pressed={isActive}
                title={label}
                onClick={() => onVisibilityScopeChange(value)}
              >
                <Icon size={15} aria-hidden="true" />
              </button>
            );
          })}
        </div>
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
