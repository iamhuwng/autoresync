import { useState, useEffect, useId } from 'react';
import { getGroupsByTeacher, createGroup } from '../../services/studentGroupService';
import type { StudentGroup } from '../../types/solo.types';
import { toast } from '../modern/ToastNotification';
import { HomeworkModalShell } from './HomeworkModalShell';
import './StudentGroupSelector.css';

interface Student {
  id: string;
  name: string;
  email: string;
}

interface StudentGroupSelectorProps {
  teacherId: string;
  availableStudents: Student[];
  selectedStudentIds: string[];
  onSelectionChange: (studentIds: string[]) => void;
  onClose: () => void;
}

export function StudentGroupSelector({
  teacherId,
  availableStudents,
  selectedStudentIds,
  onSelectionChange,
  onClose,
}: StudentGroupSelectorProps) {
  const [groups, setGroups] = useState<StudentGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [savingGroup, setSavingGroup] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>(selectedStudentIds);
  const [searchQuery, setSearchQuery] = useState('');

  const searchInputId = useId();
  const groupNameInputId = useId();

  useEffect(() => {
    void loadGroups();
  }, [teacherId]);

  const loadGroups = async () => {
    try {
      setLoading(true);
      const data = await getGroupsByTeacher(teacherId);
      setGroups(data);
    } catch (error) {
      console.error('Error loading groups:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleGroupSelect = (group: StudentGroup) => {
    setSelectedIds(group.studentIds);
  };

  const handleStudentToggle = (studentId: string) => {
    setSelectedIds((prev) =>
      prev.includes(studentId)
        ? prev.filter((id) => id !== studentId)
        : [...prev, studentId],
    );
  };

  const filteredStudents = availableStudents.filter(
    (student) =>
      student.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      student.email.toLowerCase().includes(searchQuery.toLowerCase()),
  );

  const handleSelectAll = () => {
    setSelectedIds((prev) => {
      const merged = new Set(prev);
      filteredStudents.forEach((s) => merged.add(s.id));
      return Array.from(merged);
    });
  };

  const handleDeselectAll = () => {
    if (!searchQuery.trim()) {
      setSelectedIds([]);
      return;
    }
    const visibleIds = new Set(filteredStudents.map((s) => s.id));
    setSelectedIds((prev) => prev.filter((id) => !visibleIds.has(id)));
  };

  const handleCreateGroup = async () => {
    if (!newGroupName.trim() || selectedIds.length === 0) {
      toast.warning('Enter a group name and select at least one student.');
      return;
    }

    setSavingGroup(true);
    try {
      const trimmedName = newGroupName.trim();
      await createGroup(teacherId, trimmedName, selectedIds);
      setNewGroupName('');
      setShowCreateGroup(false);
      toast.success(`Saved student group "${trimmedName}".`);
      await loadGroups();
    } catch (error) {
      console.error('Error creating group:', error);
      toast.error('Could not save student group. Please try again.');
    } finally {
      setSavingGroup(false);
    }
  };

  const handleApply = () => {
    onSelectionChange(selectedIds);
    onClose();
  };

  const isGroupSelected = (group: StudentGroup) =>
    group.studentIds.length === selectedIds.length &&
    group.studentIds.every((id) => selectedIds.includes(id));

  return (
    <HomeworkModalShell
      isOpen
      onClose={onClose}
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
          <button type="button" className="hw-btn hw-btn--secondary" onClick={onClose} disabled={savingGroup}>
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
        {/* Saved Groups */}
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

          {loading ? (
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

        {/* Individual Students */}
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
