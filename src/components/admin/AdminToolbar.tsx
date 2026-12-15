/**
 * AdminToolbar Component
 *
 * Search and filter toolbar for admin user management.
 * Warm-Matte native HTML controls (zero Mantine imports).
 */

import { IconRefresh, IconSearch, IconUserPlus, IconX } from '@tabler/icons-react';
import type { AssignmentFilter, AdminTab } from '../../types/admin.types';
import './admin-warm-matte.css';

export interface AdminToolbarProps {
    // Search
    searchTerm: string;
    onSearchChange: (term: string) => void;

    // Filters (for students tab)
    assignmentFilter?: AssignmentFilter;
    onAssignmentFilterChange?: (filter: AssignmentFilter) => void;

    // Teacher filter (super admin only)
    filterByTeacherId?: string | null;
    onTeacherFilterChange?: (teacherId: string | null) => void;
    teacherOptions?: Array<{ value: string; label: string }>;

    // Actions
    onSync: () => void;
    onAddStudent?: () => void;

    // State
    loading: boolean;
    activeTab: AdminTab;
    isSuperAdmin?: boolean;
    showAddStudent?: boolean;
}

export function AdminToolbar({
    searchTerm,
    onSearchChange,
    assignmentFilter,
    onAssignmentFilterChange,
    filterByTeacherId,
    onTeacherFilterChange,
    teacherOptions = [],
    onSync,
    onAddStudent,
    loading,
    activeTab,
    isSuperAdmin = false,
    showAddStudent = false,
}: AdminToolbarProps) {
    // Only show toolbar for students and teachers tabs
    if (activeTab !== 'students' && activeTab !== 'teachers') {
        return null;
    }

    const searchPlaceholder =
        activeTab === 'students'
            ? 'Search students by name, email, or class...'
            : 'Search teachers...';

    return (
        <div
            className="admin-wm-root admin-wm-sheet"
            style={{
                padding: '14px 16px',
            }}
        >
            <div
                className="admin-wm-group"
                style={{
                    alignItems: 'center',
                }}
            >
                {/* Search Input */}
                <div className="admin-wm-input-wrap" style={{ flex: '1 1 260px', minWidth: 0 }}>
                    <span className="admin-wm-input-icon" aria-hidden="true">
                        <IconSearch size={16} />
                    </span>
                    <input
                        type="search"
                        className="admin-wm-input admin-wm-input--with-icon"
                        placeholder={searchPlaceholder}
                        aria-label={searchPlaceholder}
                        value={searchTerm}
                        onChange={(e) => onSearchChange(e.target.value)}
                    />
                </div>

                {/* Student Scope Filter */}
                {activeTab === 'students' && assignmentFilter && onAssignmentFilterChange && (
                    <div data-testid="student-scope-filter" style={{ flex: '0 1 200px', minWidth: '170px' }}>
                        <select
                            aria-label="Student Scope"
                            className="admin-wm-select"
                            value={assignmentFilter}
                            onChange={(e) =>
                                onAssignmentFilterChange((e.target.value as AssignmentFilter) || 'all')
                            }
                        >
                            <option value="all">All Students</option>
                            <option value="assigned">Managed Only</option>
                            <option value="unassigned">Floating (Unlinked)</option>
                        </select>
                    </div>
                )}

                {/* Teacher Filter (Super Admin Only) */}
                {activeTab === 'students' && isSuperAdmin && onTeacherFilterChange && (
                    <div
                        style={{
                            flex: '0 1 230px',
                            minWidth: '180px',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '4px',
                        }}
                    >
                        <select
                            aria-label="Teacher Filter"
                            className="admin-wm-select"
                            value={filterByTeacherId ?? ''}
                            onChange={(e) => onTeacherFilterChange(e.target.value || null)}
                        >
                            <option value="">Filter by Teacher</option>
                            {teacherOptions.map((option) => (
                                <option key={option.value} value={option.value}>
                                    {option.label}
                                </option>
                            ))}
                        </select>
                        {filterByTeacherId && (
                            <button
                                type="button"
                                className="admin-wm-icon-btn"
                                onClick={() => onTeacherFilterChange(null)}
                                aria-label="Clear teacher filter"
                                title="Clear teacher filter"
                            >
                                <IconX size={16} aria-hidden="true" />
                            </button>
                        )}
                    </div>
                )}

                {/* Add Student Button */}
                {activeTab === 'students' && showAddStudent && onAddStudent && (
                    <button
                        type="button"
                        className="admin-wm-btn admin-wm-btn--primary"
                        onClick={onAddStudent}
                    >
                        <IconUserPlus size={16} aria-hidden="true" />
                        <span>Add Student</span>
                    </button>
                )}

                {/* Sync Button */}
                <button
                    type="button"
                    className="admin-wm-btn"
                    onClick={onSync}
                    disabled={loading}
                >
                    <IconRefresh size={16} aria-hidden="true" />
                    <span>Sync</span>
                </button>
            </div>
        </div>
    );
}
