import { useState, useEffect, useId, useRef } from 'react';
import { getGroupsByTeacher, createGroup } from '../../services/studentGroupService';
import type { StudentGroup } from '../../types/solo.types';
import { toast } from '../modern/ToastNotification';
import { HomeworkModalShell } from './HomeworkModalShell';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
import './StudentGroupSelector.css';

export interface StudentGroupSelectorStudent {
  id: string;
  name: string;
  email: string;
}

export interface StudentGroupSelectorProps {
  teacherId: string;
  availableStudents: StudentGroupSelectorStudent[];
  selectedStudentIds: string[];
  onSelectionChange: (studentIds: string[]) => void;
  /** Optional callback invoked when the teacher selects a persistent saved student group. */
  onActiveGroupChange?: (group: StudentGroup | null) => void;
  onClose?: () => void;
  /** Render frameless inline inside the Split Desk left roster (no nested modal, immediate live selection). */
  inline?: boolean;
  /** True while class rosters are being loaded by the parent. */
  studentsLoading?: boolean;
  /** Auto-focus the search input immediately on mount. */
  autoFocusSearch?: boolean;
}

export function StudentGroupSelector({
  teacherId,
  availableStudents,
  selectedStudentIds,
  onSelectionChange,
  onActiveGroupChange,
  onClose,
  inline = false,
  studentsLoading = false,
  autoFocusSearch = false,
}: StudentGroupSelectorProps) {
  const [groups, setGroups] = useState<StudentGroup[]>([]);
  const [loadingGroups, setLoadingGroups] = useState(true);
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [savingGroup, setSavingGroup] = useState(false);
  const [localSelectedIds, setLocalSelectedIds] = useState<string[]>(selectedStudentIds);
  const [searchQuery, setSearchQuery] = useState('');

  const { trackAction } = useFeatureTracking(FEATURE_IDS.homework);
  const searchInputId = useId();
  const groupNameInputId = useId();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const groupsRequestIdRef = useRef(0);
  const activeTeacherIdRef = useRef(teacherId);
  const savingGroupRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      groupsRequestIdRef.current += 1;
    };
  }, []);

  useEffect(() => {
    activeTeacherIdRef.current = teacherId;
  }, [teacherId]);

  const selectedIds = inline ? selectedStudentIds : localSelectedIds;

  useEffect(() => {
    if (!inline) {
      setLocalSelectedIds(selectedStudentIds);
    }
  }, [inline, selectedStudentIds]);

  useEffect(() => {
    if (inline && autoFocusSearch) {
      searchInputRef.current?.focus({ preventScroll: true });
    }
  }, [autoFocusSearch, inline]);

  const fetchGroupsForTeacher = async (targetTeacherId: string) => {
    const requestId = ++groupsRequestIdRef.current;
    if (!targetTeacherId) {
      setGroups([]);
      setLoadingGroups(false);
      return;
    }
    try {
      setLoadingGroups(true);
      const data = await getGroupsByTeacher(targetTeacherId);
      if (
        !isMountedRef.current ||
        requestId !== groupsRequestIdRef.current ||
        activeTeacherIdRef.current !== targetTeacherId
      ) {
        return;
      }
      setGroups(data);
    } catch (error) {
      if (
        !isMountedRef.current ||
        requestId !== groupsRequestIdRef.current ||
        activeTeacherIdRef.current !== targetTeacherId
      ) {
        return;
      }
      console.error('Error loading groups:', error);
      setGroups([]);
    } finally {
      if (
        isMountedRef.current &&
        requestId === groupsRequestIdRef.current &&
        activeTeacherIdRef.current === targetTeacherId
      ) {
        setLoadingGroups(false);
      }
    }
  };

  useEffect(() => {
    setGroups([]);
    setShowCreateGroup(false);
    setNewGroupName('');
    void fetchGroupsForTeacher(teacherId);
  }, [teacherId]);

  const commitSelection = (next: string[]) => {
    if (inline) {
      onSelectionChange(next);
    } else {
      setLocalSelectedIds(next);
    }
  };

  const handleGroupSelect = (group: StudentGroup) => {
    onActiveGroupChange?.(group);
    commitSelection([...group.studentIds]);
  };

  const handleStudentToggle = (studentId: string) => {
    const next = selectedIds.includes(studentId)
      ? selectedIds.filter((id) => id !== studentId)
      : [...selectedIds, studentId];
    commitSelection(next);
  };

  const filteredStudents = availableStudents.filter(
    (student) =>
      student.name.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
      student.email.toLowerCase().includes(searchQuery.trim().toLowerCase()),
  );

  const handleSelectAll = () => {
    const merged = new Set(selectedIds);
    filteredStudents.forEach((s) => merged.add(s.id));
    commitSelection(Array.from(merged));
  };

  const handleDeselectAll = () => {
    if (!searchQuery.trim()) {
      commitSelection([]);
      return;
    }
    const visibleIds = new Set(filteredStudents.map((s) => s.id));
    commitSelection(selectedIds.filter((id) => !visibleIds.has(id)));
  };

  const handleCreateGroup = async () => {
    if (savingGroupRef.current) return;
    const trimmedName = newGroupName.trim();
    const targetTeacherId = teacherId;
    if (!targetTeacherId || !trimmedName || selectedIds.length === 0) {
      toast.warning('Enter a group name and select at least one student.');
      return;
    }

    savingGroupRef.current = true;
    setSavingGroup(true);
    try {
      await createGroup(targetTeacherId, trimmedName, selectedIds);
      trackAction('confirmHomeworkTarget', {
        targetType: 'student_group',
        studentCount: selectedIds.length,
      });
      if (!isMountedRef.current || activeTeacherIdRef.current !== targetTeacherId) {
        return;
      }
      setNewGroupName('');
      setShowCreateGroup(false);
      toast.success(`Saved student group "${trimmedName}".`);
      await fetchGroupsForTeacher(targetTeacherId);
    } catch (error) {
      if (!isMountedRef.current || activeTeacherIdRef.current !== targetTeacherId) {
        return;
      }
      console.error('Error creating group:', error);
      toast.error('Could not save student group. Please try again.');
    } finally {
      savingGroupRef.current = false;
      if (isMountedRef.current) {
        setSavingGroup(false);
      }
    }
  };

  const handleApply = () => {
    onSelectionChange(localSelectedIds);
    onClose?.();
  };

  const isGroupSelected = (group: StudentGroup) =>
    group.studentIds.length > 0 &&
    group.studentIds.length === selectedIds.length &&
    group.studentIds.every((id) => selectedIds.includes(id));

  if (inline) {
    return (
      <div className="sgs-inline" data-testid="inline-student-selector">
        {/* Bottom-ruled instant search */}
        <div className="hw-sd-search-line">
          <svg
            className="hw-sd-search-icon"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <label htmlFor={searchInputId} className="hw-sr-only">
            Search students
          </label>
          <input
            ref={searchInputRef}
            id={searchInputId}
            type="search"
            className="hw-sd-search-input"
            placeholder="Search students by name or email"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
              }
            }}
          />
        </div>

        {/* Inline Saved Groups (shown when groups exist or teacher wants to save current selection) */}
        {!loadingGroups && (groups.length > 0 || selectedIds.length > 0) ? (
          <div className="sgs-inline-groups" aria-label="Saved groups">
            <div className="sgs-inline-groups__head">
              <span className="sgs-inline-micro">Saved groups</span>
              {selectedIds.length > 0 ? (
                <button
                  type="button"
                  className="hw-sd-text-link"
                  onClick={() => setShowCreateGroup((prev) => !prev)}
                >
                  {showCreateGroup ? 'Cancel' : '+ Save group'}
                </button>
              ) : null}
            </div>

            {showCreateGroup ? (
              <div className="sgs-inline-save-row">
                <label htmlFor={groupNameInputId} className="hw-sr-only">
                  Group name
                </label>
                <input
                  id={groupNameInputId}
                  type="text"
                  className="hw-sd-line-input"
                  placeholder="Group name..."
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (!savingGroupRef.current && newGroupName.trim() && selectedIds.length > 0) {
                        void handleCreateGroup();
                      }
                    }
                  }}
                />
                <button
                  type="button"
                  className="hw-sd-text-link"
                  onClick={() => void handleCreateGroup()}
                  disabled={savingGroup || !newGroupName.trim() || selectedIds.length === 0}
                >
                  {savingGroup ? 'Saving...' : 'Save'}
                </button>
              </div>
            ) : null}

            {groups.length > 0 ? (
              <div className="sgs-inline-group-list">
                {groups.map((group) => {
                  const active = isGroupSelected(group);
                  return (
                    <button
                      key={group.id}
                      type="button"
                      aria-pressed={active}
                      className={`sgs-inline-group-row${active ? ' is-active' : ''}`}
                      onClick={() => handleGroupSelect(group)}
                    >
                      <span className="sgs-inline-group-row__name">{group.name}</span>
                      <span className="sgs-inline-group-row__count">
                        {group.studentIds.length} student{group.studentIds.length === 1 ? '' : 's'}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Roster Actions + Frameless Student Checklist */}
        <div className="sgs-inline-roster-wrap">
          {!studentsLoading && filteredStudents.length > 0 ? (
            <div className="sgs-inline-roster-bar">
              <span className="sgs-inline-micro">
                {searchQuery.trim()
                  ? `${filteredStudents.length} matching`
                  : `${availableStudents.length} student${availableStudents.length === 1 ? '' : 's'}`}
              </span>
              <div className="sgs-inline-roster-actions">
                <button type="button" className="hw-sd-muted-action" onClick={handleSelectAll}>
                  Select all
                </button>
                {selectedIds.length > 0 ? (
                  <button type="button" className="hw-sd-muted-action" onClick={handleDeselectAll}>
                    Clear
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="sgs-inline-roster" role="list" aria-label="Students">
            {studentsLoading ? (
              <p className="sgs-inline-empty">Loading class rosters...</p>
            ) : filteredStudents.length === 0 ? (
              <p className="sgs-inline-empty">
                {searchQuery.trim()
                  ? `No students matching "${searchQuery.trim()}".`
                  : 'No students found in your classes.'}
              </p>
            ) : (
              filteredStudents.map((student) => {
                const checked = selectedIds.includes(student.id);
                return (
                  <label
                    key={student.id}
                    role="listitem"
                    className={`hw-sd-row${checked ? ' is-checked' : ''}`}
                    title={student.email || student.name}
                  >
                    <input
                      type="checkbox"
                      aria-label={student.name}
                      checked={checked}
                      onChange={() => handleStudentToggle(student.id)}
                    />
                    <span className="hw-sd-row__text">
                      <span className="hw-sd-row__name">{student.name}</span>
                      {student.email ? (
                        <span className="hw-sd-row__sub">{student.email}</span>
                      ) : null}
                    </span>
                  </label>
                );
              })
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <HomeworkModalShell
      isOpen
      onClose={() => onClose?.()}
      disabledClose={savingGroup}
      title="Select Students"
      subtitle="Choose individual students or apply a saved student group."
      size="xl"
      zIndex={2250}
      usePortal
      overlayClassName="student-group-selector-overlay"
      modalClassName="student-group-selector"
      footerEndAligned
      footer={
        <>
          <button
            type="button"
            className="hw-btn hw-btn--secondary"
            onClick={() => onClose?.()}
            disabled={savingGroup}
          >
            Cancel
          </button>
          <button
            type="button"
            className="hw-btn hw-btn--primary"
            onClick={handleApply}
            disabled={selectedIds.length === 0 || savingGroup}
          >
            Apply Selection ({selectedIds.length})
          </button>
        </>
      }
    >
      <div className="sgs-grid">
        <section className="sgs-column" aria-labelledby="sgs-groups-title">
          <div className="sgs-column-header">
            <h3 id="sgs-groups-title" className="hw-section-eyebrow">
              Saved Groups
            </h3>
            <button
              type="button"
              className="hw-btn hw-btn--secondary hw-btn--sm"
              onClick={() => setShowCreateGroup((prev) => !prev)}
            >
              {showCreateGroup ? 'Cancel' : 'New Group'}
            </button>
          </div>

          {showCreateGroup ? (
            <div className="sgs-create-form">
              <div className="hw-field">
                <label htmlFor={groupNameInputId} className="hw-label">
                  Group name
                </label>
                <input
                  id={groupNameInputId}
                  type="text"
                  className="hw-input"
                  placeholder="Enter group name..."
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                />
              </div>
              <button
                type="button"
                className="hw-btn hw-btn--primary hw-btn--sm"
                onClick={() => void handleCreateGroup()}
                disabled={savingGroup || !newGroupName.trim() || selectedIds.length === 0}
              >
                {savingGroup ? 'Saving...' : 'Save Current Selection'}
              </button>
            </div>
          ) : null}

          {loadingGroups ? (
            <div className="sgs-empty">Loading groups...</div>
          ) : groups.length === 0 ? (
            <div className="sgs-empty">No saved groups yet.</div>
          ) : (
            <div className="sgs-list">
              {groups.map((group) => {
                const active = isGroupSelected(group);
                return (
                  <button
                    key={group.id}
                    type="button"
                    aria-pressed={active}
                    className={`sgs-group-item${active ? ' is-selected' : ''}`}
                    onClick={() => handleGroupSelect(group)}
                  >
                    <span className="sgs-group-name">{group.name}</span>
                    <span className={`hw-badge${active ? ' hw-badge--accent' : ''}`}>
                      {group.studentIds.length} student{group.studentIds.length !== 1 ? 's' : ''}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className="sgs-column" aria-labelledby="sgs-students-title">
          <div className="sgs-column-header">
            <h3 id="sgs-students-title" className="hw-section-eyebrow">
              Individual Students ({selectedIds.length} selected)
            </h3>
            <div className="sgs-bulk-actions">
              <button type="button" className="hw-btn hw-btn--ghost hw-btn--sm" onClick={handleSelectAll}>
                Select All
              </button>
              <button type="button" className="hw-btn hw-btn--ghost hw-btn--sm" onClick={handleDeselectAll}>
                Clear
              </button>
            </div>
          </div>

          <div className="hw-field">
            <label htmlFor={searchInputId} className="hw-label">
              Search students
            </label>
            <input
              id={searchInputId}
              type="search"
              className="hw-input"
              placeholder="Search by name or email..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <div className="sgs-list sgs-list--scrollable">
            {filteredStudents.length === 0 ? (
              <div className="sgs-empty">No students found.</div>
            ) : (
              filteredStudents.map((student) => (
                <label key={student.id} className="hw-checkbox-row sgs-student-item">
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(student.id)}
                    onChange={() => handleStudentToggle(student.id)}
                  />
                  <span className="hw-checkbox-text">
                    <span className="hw-checkbox-title">{student.name}</span>
                    {student.email ? <span className="hw-checkbox-desc">{student.email}</span> : null}
                  </span>
                </label>
              ))
            )}
          </div>
        </section>
      </div>
    </HomeworkModalShell>
  );
}

export default StudentGroupSelector;
