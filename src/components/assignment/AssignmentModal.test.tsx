/**
 * Vitest Unit Tests for AssignmentModal Component
 *
 * Tests both modes of the native Warm-Matte AssignmentModal:
 * 1. assign-to-teacher: Assign a single student to a teacher
 * 2. assign-students: Assign multiple students to a teacher
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { AssignmentModal } from './AssignmentModal';
import * as assignmentManager from '../../services/assignmentManager';

// ============================================================================
// MOCKS
// ============================================================================

vi.mock('../../services/assignmentManager', () => ({
    createAssignment: vi.fn(),
}));

// jsdom's cssstyle parser throws on `border: 1px solid var(--...)` shorthand in admin-warm-matte.css
vi.mock('../admin/admin-warm-matte.css', () => ({}));

// ============================================================================
// TEST DATA
// ============================================================================

const mockTeachers = [
    { value: 'teacher-1', label: 'John Doe (john@example.com)', email: 'john@example.com' },
    { value: 'teacher-2', label: 'Jane Smith (jane@example.com)', email: 'jane@example.com' },
    { value: 'teacher-3', label: 'Bob Wilson (bob@example.com)', email: 'bob@example.com' },
];

const mockStudents = [
    { value: 'student-1', label: 'Alice Johnson (alice@example.com)' },
    { value: 'student-2', label: 'Charlie Brown (charlie@example.com)' },
    { value: 'student-3', label: 'Diana Prince (diana@example.com)' },
    { value: 'student-4', label: 'Eve Adams (eve@example.com)' },
];

const mockStudent = {
    uid: 'student-1',
    displayName: 'Alice Johnson',
    email: 'alice@example.com',
};

const mockTeacher = {
    uid: 'teacher-1',
    displayName: 'John Doe',
    email: 'john@example.com',
};

const defaultPropsAssignToTeacher = {
    opened: true,
    onClose: vi.fn(),
    mode: 'assign-to-teacher' as const,
    student: mockStudent,
    teachers: mockTeachers,
    students: mockStudents,
    onSuccess: vi.fn(),
    currentUserId: 'admin-123',
};

const defaultPropsAssignStudents = {
    opened: true,
    onClose: vi.fn(),
    mode: 'assign-students' as const,
    teacher: mockTeacher,
    teachers: mockTeachers,
    students: mockStudents,
    onSuccess: vi.fn(),
    currentUserId: 'admin-123',
};

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

const getTeacherField = () => screen.getByRole('combobox', { name: /Select Teacher/i });

const getStudentsSearchField = () => screen.getByRole('searchbox', { name: /Select Students/i });

const selectTeacher = (teacherId: string) => {
    fireEvent.change(getTeacherField(), { target: { value: teacherId } });
};

const selectStudents = (studentIds: string[]) => {
    const labelById = new Map(mockStudents.map((s) => [s.value, s.label]));
    studentIds.forEach((id) => {
        const label = labelById.get(id);
        if (!label) {
            throw new Error(`Unknown test student id: ${id}`);
        }
        const checkbox = screen.getByRole('checkbox', { name: label });
        fireEvent.click(checkbox);
    });
};

// ============================================================================
// TEST SUITES
// ============================================================================

describe('AssignmentModal Component', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    // ==========================================================================
    // BASIC RENDERING TESTS
    // ==========================================================================

    describe('Basic Rendering', () => {
        it('should render modal when opened is true', () => {
            render(<AssignmentModal {...defaultPropsAssignToTeacher} />);

            expect(screen.getByText('Assign Student to Teacher')).toBeInTheDocument();
        });

        it('should not render when opened is false', () => {
            render(<AssignmentModal {...defaultPropsAssignToTeacher} opened={false} />);

            expect(screen.queryByText('Assign Student to Teacher')).not.toBeInTheDocument();
        });

        it('should display correct title for assign-to-teacher mode', () => {
            render(<AssignmentModal {...defaultPropsAssignToTeacher} />);

            expect(screen.getByText('Assign Student to Teacher')).toBeInTheDocument();
        });

        it('should display correct title for assign-students mode', () => {
            render(<AssignmentModal {...defaultPropsAssignStudents} />);

            expect(screen.getByText('Assign Students to Teacher')).toBeInTheDocument();
        });
    });

    // ==========================================================================
    // ASSIGN-TO-TEACHER MODE TESTS
    // ==========================================================================

    describe('Assign-to-Teacher Mode', () => {
        it('should display student information', () => {
            render(<AssignmentModal {...defaultPropsAssignToTeacher} />);

            expect(screen.getByText(/Alice Johnson/i)).toBeInTheDocument();
        });

        it('should render teacher selection dropdown', () => {
            render(<AssignmentModal {...defaultPropsAssignToTeacher} />);

            expect(getTeacherField()).toBeInTheDocument();
        });

        it('should show all available teachers in dropdown and option cards', () => {
            render(<AssignmentModal {...defaultPropsAssignToTeacher} />);

            expect(screen.getByRole('list', { name: /Select Teacher options/i })).toHaveTextContent(
                'John Doe (john@example.com)'
            );
            expect(screen.getByRole('option', { name: 'Jane Smith (jane@example.com)' })).toBeInTheDocument();
        });

        it('should allow selecting a teacher via searchable card list', () => {
            render(<AssignmentModal {...defaultPropsAssignToTeacher} />);

            const filterInput = screen.getByRole('searchbox', { name: /Filter teachers/i });
            fireEvent.change(filterInput, { target: { value: 'Jane' } });

            const janeCard = screen.getByRole('button', { name: /Jane Smith/i });
            fireEvent.click(janeCard);

            expect(getTeacherField()).toHaveValue('teacher-2');
            expect(screen.getByRole('button', { name: /Assign Student/i })).not.toBeDisabled();
        });

        it('should disable submit button when no teacher selected', () => {
            render(<AssignmentModal {...defaultPropsAssignToTeacher} />);

            const submitButton = screen.getByRole('button', { name: /Assign Student/i });
            expect(submitButton).toBeDisabled();
        });

        it('should enable submit button when teacher is selected', async () => {
            render(<AssignmentModal {...defaultPropsAssignToTeacher} />);

            selectTeacher('teacher-1');

            await waitFor(() => {
                const submitButton = screen.getByRole('button', { name: /Assign Student/i });
                expect(submitButton).not.toBeDisabled();
            });
        });

        it('should call createAssignment with correct parameters on submit', async () => {
            const mockCreateAssignment = vi.mocked(assignmentManager.createAssignment);
            mockCreateAssignment.mockResolvedValue({ success: true, assignmentId: 'assign-123' });

            render(<AssignmentModal {...defaultPropsAssignToTeacher} />);

            selectTeacher('teacher-1');

            const submitButton = screen.getByRole('button', { name: /Assign Student/i });
            fireEvent.click(submitButton);

            await waitFor(() => {
                expect(mockCreateAssignment).toHaveBeenCalledWith(
                    'student-1',
                    'teacher-1',
                    'admin-123',
                    undefined
                );
            });
        });

        it('should call onSuccess and onClose after successful assignment', async () => {
            const mockCreateAssignment = vi.mocked(assignmentManager.createAssignment);
            mockCreateAssignment.mockResolvedValue({ success: true, assignmentId: 'assign-123' });

            const onSuccess = vi.fn();
            const onClose = vi.fn();

            render(
                <AssignmentModal
                    {...defaultPropsAssignToTeacher}
                    onSuccess={onSuccess}
                    onClose={onClose}
                />
            );

            selectTeacher('teacher-1');

            const submitButton = screen.getByRole('button', { name: /Assign Student/i });
            fireEvent.click(submitButton);

            await waitFor(() => {
                expect(onSuccess).toHaveBeenCalledTimes(1);
                expect(onClose).toHaveBeenCalledTimes(1);
            });
        });

        it('should display error message when assignment fails', async () => {
            const mockCreateAssignment = vi.mocked(assignmentManager.createAssignment);
            mockCreateAssignment.mockResolvedValue({
                success: false,
                error: 'Assignment already exists',
            });

            render(<AssignmentModal {...defaultPropsAssignToTeacher} />);

            selectTeacher('teacher-1');

            const submitButton = screen.getByRole('button', { name: /Assign Student/i });
            fireEvent.click(submitButton);

            await waitFor(() => {
                expect(screen.getByText(/Assignment already exists/i)).toBeInTheDocument();
            });
        });
    });

    // ==========================================================================
    // ASSIGN-STUDENTS MODE TESTS
    // ==========================================================================

    describe('Assign-Students Mode', () => {
        it('should display teacher information', () => {
            render(<AssignmentModal {...defaultPropsAssignStudents} />);

            expect(screen.getByText(/John Doe/i)).toBeInTheDocument();
        });

        it('should render searchable student checklist', () => {
            render(<AssignmentModal {...defaultPropsAssignStudents} />);

            expect(getStudentsSearchField()).toBeInTheDocument();
            expect(screen.getByRole('group', { name: /Select Students options/i })).toBeInTheDocument();
        });

        it('should filter students by search query and allow removing selected chips', () => {
            render(<AssignmentModal {...defaultPropsAssignStudents} />);

            const search = getStudentsSearchField();
            fireEvent.change(search, { target: { value: 'Diana' } });

            expect(
                screen.getByRole('checkbox', { name: 'Diana Prince (diana@example.com)' })
            ).toBeInTheDocument();
            expect(
                screen.queryByRole('checkbox', { name: 'Alice Johnson (alice@example.com)' })
            ).not.toBeInTheDocument();

            fireEvent.click(
                screen.getByRole('checkbox', { name: 'Diana Prince (diana@example.com)' })
            );
            expect(screen.getByText(/1 student\(s\) selected/i)).toBeInTheDocument();

            const removeChipBtn = screen.getByRole('button', {
                name: 'Remove Diana Prince (diana@example.com)',
            });
            fireEvent.click(removeChipBtn);
            expect(screen.getByText(/0 student\(s\) selected/i)).toBeInTheDocument();
        });

        it('should disable submit button when no students selected', () => {
            render(<AssignmentModal {...defaultPropsAssignStudents} />);

            const submitButton = screen.getByRole('button', { name: /Assign 0 Student\(s\)/i });
            expect(submitButton).toBeDisabled();
        });

        it('should show selected student count', async () => {
            render(<AssignmentModal {...defaultPropsAssignStudents} />);

            expect(screen.getByText(/0 student\(s\) selected/i)).toBeInTheDocument();

            selectStudents(['student-1', 'student-2']);

            await waitFor(() => {
                expect(screen.getByText(/2 student\(s\) selected/i)).toBeInTheDocument();
            });
        });

        it('should update submit button text with student count', async () => {
            render(<AssignmentModal {...defaultPropsAssignStudents} />);

            selectStudents(['student-1', 'student-2']);

            await waitFor(() => {
                expect(
                    screen.getByRole('button', { name: /Assign 2 Student\(s\)/i })
                ).toBeInTheDocument();
            });
        });

        it('should call createAssignment for each selected student', async () => {
            const mockCreateAssignment = vi.mocked(assignmentManager.createAssignment);
            mockCreateAssignment.mockResolvedValue({ success: true, assignmentId: 'assign-123' });

            render(<AssignmentModal {...defaultPropsAssignStudents} />);

            selectStudents(['student-1', 'student-2', 'student-3']);

            const submitButton = screen.getByRole('button', { name: /Assign 3 Student\(s\)/i });
            fireEvent.click(submitButton);

            await waitFor(() => {
                expect(mockCreateAssignment).toHaveBeenCalledTimes(3);
                expect(mockCreateAssignment).toHaveBeenCalledWith(
                    'student-1',
                    'teacher-1',
                    'admin-123',
                    undefined
                );
                expect(mockCreateAssignment).toHaveBeenCalledWith(
                    'student-2',
                    'teacher-1',
                    'admin-123',
                    undefined
                );
                expect(mockCreateAssignment).toHaveBeenCalledWith(
                    'student-3',
                    'teacher-1',
                    'admin-123',
                    undefined
                );
            });
        });

        it('should display error when some assignments fail', async () => {
            const mockCreateAssignment = vi.mocked(assignmentManager.createAssignment);
            mockCreateAssignment
                .mockResolvedValueOnce({ success: true, assignmentId: 'assign-1' })
                .mockResolvedValueOnce({ success: false, error: 'Student already assigned' })
                .mockResolvedValueOnce({ success: true, assignmentId: 'assign-3' });

            render(<AssignmentModal {...defaultPropsAssignStudents} />);

            selectStudents(['student-1', 'student-2', 'student-3']);

            const submitButton = screen.getByRole('button', { name: /Assign 3 Student\(s\)/i });
            fireEvent.click(submitButton);

            await waitFor(() => {
                expect(screen.getByText(/Failed to assign 1 student\(s\)/i)).toBeInTheDocument();
            });
        });
    });

    // ==========================================================================
    // FORM VALIDATION TESTS
    // ==========================================================================

    describe('Form Validation', () => {
        it('should keep submit disabled without teacher selection (assign-to-teacher mode)', () => {
            render(<AssignmentModal {...defaultPropsAssignToTeacher} />);

            const submitButton = screen.getByRole('button', { name: /Assign Student/i });
            expect(submitButton).toBeDisabled();
        });

        it('should keep submit disabled without student selection (assign-students mode)', () => {
            render(<AssignmentModal {...defaultPropsAssignStudents} />);

            const submitButton = screen.getByRole('button', { name: /Assign 0 Student\(s\)/i });
            expect(submitButton).toBeDisabled();
        });

        it('should handle network errors gracefully', async () => {
            const mockCreateAssignment = vi.mocked(assignmentManager.createAssignment);
            mockCreateAssignment.mockRejectedValue(new Error('Network error'));

            render(<AssignmentModal {...defaultPropsAssignToTeacher} />);

            selectTeacher('teacher-1');

            const submitButton = screen.getByRole('button', { name: /Assign Student/i });
            fireEvent.click(submitButton);

            await waitFor(() => {
                expect(screen.getByText(/Network error/i)).toBeInTheDocument();
            });
        });
    });

    // ==========================================================================
    // USER INTERACTION TESTS
    // ==========================================================================

    describe('User Interactions', () => {
        it('should call onClose when cancel button is clicked', () => {
            const onClose = vi.fn();
            render(<AssignmentModal {...defaultPropsAssignToTeacher} onClose={onClose} />);

            const cancelButton = screen.getByRole('button', { name: /Cancel/i });
            fireEvent.click(cancelButton);

            expect(onClose).toHaveBeenCalledTimes(1);
        });

        it('should reset form when modal is closed and reopened', () => {
            const { rerender } = render(
                <AssignmentModal {...defaultPropsAssignToTeacher} opened={true} />
            );

            selectTeacher('teacher-1');
            expect(getTeacherField()).toHaveValue('teacher-1');

            rerender(<AssignmentModal {...defaultPropsAssignToTeacher} opened={false} />);
            rerender(<AssignmentModal {...defaultPropsAssignToTeacher} opened={true} />);

            const teacherSelectAfterReopen = getTeacherField();
            expect(teacherSelectAfterReopen).toHaveValue('');
        });

        it('should reset selections, search text, course toggle, and error when student changes while open', async () => {
            const mockCreateAssignment = vi.mocked(assignmentManager.createAssignment);
            mockCreateAssignment.mockResolvedValue({
                success: false,
                error: 'Assignment already exists',
            });

            const courses = [
                { value: 'course-1', label: 'IELTS Course' },
                { value: 'course-2', label: 'TOEIC Course' },
            ];

            const { rerender } = render(
                <AssignmentModal
                    {...defaultPropsAssignToTeacher}
                    courses={courses}
                />
            );

            const teacherFilter = screen.getByRole('searchbox', { name: /Filter teachers/i });
            fireEvent.change(teacherFilter, { target: { value: 'Jane' } });
            selectTeacher('teacher-2');

            const enrollCheckbox = screen.getByLabelText(/Also enroll in courses/i);
            fireEvent.click(enrollCheckbox);
            fireEvent.click(screen.getByRole('checkbox', { name: 'IELTS Course' }));

            fireEvent.click(screen.getByRole('button', { name: /Assign Student/i }));
            expect(await screen.findByText(/Assignment already exists/i)).toBeInTheDocument();

            // Rerender while staying open with a different student
            rerender(
                <AssignmentModal
                    {...defaultPropsAssignToTeacher}
                    courses={courses}
                    student={{
                        uid: 'student-2',
                        displayName: 'Charlie Brown',
                        email: 'charlie@example.com',
                    }}
                />
            );

            expect(getTeacherField()).toHaveValue('');
            expect(screen.getByRole('searchbox', { name: /Filter teachers/i })).toHaveValue('');
            expect(screen.getByLabelText(/Also enroll in courses/i)).not.toBeChecked();
            expect(screen.queryByRole('checkbox', { name: 'IELTS Course' })).not.toBeInTheDocument();
            expect(screen.queryByText(/Assignment already exists/i)).not.toBeInTheDocument();
            expect(screen.getByRole('button', { name: /Assign Student/i })).toBeDisabled();
        });

        it('should reset student selections, search text, and course toggle when teacher or mode changes while open', () => {
            const courses = [
                { value: 'course-1', label: 'IELTS Course' },
                { value: 'course-2', label: 'TOEIC Course' },
            ];

            const { rerender } = render(
                <AssignmentModal
                    {...defaultPropsAssignStudents}
                    courses={courses}
                />
            );

            const studentSearch = getStudentsSearchField();
            fireEvent.change(studentSearch, { target: { value: 'Diana' } });
            fireEvent.click(
                screen.getByRole('checkbox', { name: 'Diana Prince (diana@example.com)' })
            );
            fireEvent.click(screen.getByLabelText(/Also enroll in courses/i));
            fireEvent.click(screen.getByRole('checkbox', { name: 'IELTS Course' }));

            expect(screen.getByText(/1 student\(s\) selected/i)).toBeInTheDocument();

            // Change teacher while keeping modal open
            rerender(
                <AssignmentModal
                    {...defaultPropsAssignStudents}
                    courses={courses}
                    teacher={{
                        uid: 'teacher-2',
                        displayName: 'Jane Smith',
                        email: 'jane@example.com',
                    }}
                />
            );

            expect(getStudentsSearchField()).toHaveValue('');
            expect(screen.getByText(/0 student\(s\) selected/i)).toBeInTheDocument();
            expect(screen.getByLabelText(/Also enroll in courses/i)).not.toBeChecked();
            expect(screen.getByRole('button', { name: /Assign 0 Student\(s\)/i })).toBeDisabled();

            // Select again, then switch mode while remaining open
            fireEvent.change(getStudentsSearchField(), { target: { value: 'Alice' } });
            fireEvent.click(
                screen.getByRole('checkbox', { name: 'Alice Johnson (alice@example.com)' })
            );
            fireEvent.click(screen.getByLabelText(/Also enroll in courses/i));

            rerender(
                <AssignmentModal
                    {...defaultPropsAssignToTeacher}
                    courses={courses}
                    mode="assign-to-teacher"
                    student={mockStudent}
                />
            );

            expect(getTeacherField()).toHaveValue('');
            expect(screen.getByLabelText(/Also enroll in courses/i)).not.toBeChecked();
            expect(screen.getByRole('button', { name: /Assign Student/i })).toBeDisabled();
        });

        it('should disable all inputs while submitting', async () => {
            const mockCreateAssignment = vi.mocked(assignmentManager.createAssignment);
            let resolveRequest!: (value: { success: boolean }) => void;
            mockCreateAssignment.mockImplementation(
                () =>
                    new Promise((resolve) => {
                        resolveRequest = resolve;
                    })
            );

            render(<AssignmentModal {...defaultPropsAssignToTeacher} />);

            const teacherSelect = getTeacherField();
            fireEvent.change(teacherSelect, { target: { value: 'teacher-1' } });

            const submitButton = screen.getByRole('button', { name: /Assign Student/i });
            fireEvent.click(submitButton);

            await waitFor(() => {
                expect(teacherSelect).toBeDisabled();
            });

            resolveRequest({ success: true });
        });
    });

    // ==========================================================================
    // COURSE ENROLLMENT TESTS
    // ==========================================================================

    describe('Course Enrollment', () => {
        it('should show course enrollment checkbox and pass selected courses when enabled', async () => {
            const mockCreateAssignment = vi.mocked(assignmentManager.createAssignment);
            mockCreateAssignment.mockResolvedValue({ success: true, assignmentId: 'assign-123' });

            const courses = [
                { value: 'course-1', label: 'IELTS Course' },
                { value: 'course-2', label: 'TOEIC Course' },
            ];

            render(<AssignmentModal {...defaultPropsAssignToTeacher} courses={courses} />);

            selectTeacher('teacher-1');

            const enrollCheckbox = screen.getByLabelText(/Also enroll in courses/i);
            expect(enrollCheckbox).toBeInTheDocument();
            fireEvent.click(enrollCheckbox);

            fireEvent.click(screen.getByRole('checkbox', { name: 'IELTS Course' }));
            fireEvent.click(screen.getByRole('button', { name: /Assign Student/i }));

            await waitFor(() => {
                expect(mockCreateAssignment).toHaveBeenCalledWith(
                    'student-1',
                    'teacher-1',
                    'admin-123',
                    ['course-1']
                );
            });
        });

        it('should not show course enrollment when no courses provided', () => {
            render(<AssignmentModal {...defaultPropsAssignToTeacher} />);

            expect(screen.queryByLabelText(/Also enroll in courses/i)).not.toBeInTheDocument();
        });
    });

    // ==========================================================================
    // EDGE CASES
    // ==========================================================================

    describe('Edge Cases', () => {
        it('should handle missing student displayName', () => {
            const studentWithoutName = {
                uid: 'student-1',
                email: 'alice@example.com',
            };

            render(
                <AssignmentModal
                    {...defaultPropsAssignToTeacher}
                    student={studentWithoutName}
                />
            );

            expect(screen.getByText(/alice@example.com/i)).toBeInTheDocument();
        });

        it('should handle missing teacher displayName', () => {
            const teacherWithoutName = {
                uid: 'teacher-1',
                email: 'john@example.com',
            };

            render(
                <AssignmentModal
                    {...defaultPropsAssignStudents}
                    teacher={teacherWithoutName}
                />
            );

            expect(screen.getByText(/john@example.com/i)).toBeInTheDocument();
        });

        it('should handle empty teacher list', () => {
            render(<AssignmentModal {...defaultPropsAssignToTeacher} teachers={[]} />);

            const teacherSelect = getTeacherField();
            expect(teacherSelect).toBeInTheDocument();
        });

        it('should handle empty student list', () => {
            render(<AssignmentModal {...defaultPropsAssignStudents} students={[]} />);

            const studentSearch = getStudentsSearchField();
            expect(studentSearch).toBeInTheDocument();
        });
    });

    // ==========================================================================
    // ACCESSIBILITY TESTS
    // ==========================================================================

    describe('Accessibility', () => {
        it('should have proper ARIA labels for form fields', () => {
            render(<AssignmentModal {...defaultPropsAssignToTeacher} />);

            expect(getTeacherField()).toBeInTheDocument();
        });

        it('should have accessible modal dialog', () => {
            render(<AssignmentModal {...defaultPropsAssignToTeacher} />);

            const modal = screen.getByRole('dialog', { hidden: true });
            expect(modal).toBeInTheDocument();
        });

        it('should be keyboard navigable', () => {
            render(<AssignmentModal {...defaultPropsAssignToTeacher} />);

            const cancelButton = screen.getByRole('button', { name: /Cancel/i });
            cancelButton.focus();

            expect(document.activeElement).toBe(cancelButton);
        });
    });
});
