import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { CourseCreateModal } from './CourseCreateModal';
import {
  createCourse,
  updateCourse,
  generateCourseCode,
  validateCourseCode,
  requestCourseType,
  getCourseTypes,
} from '../../services/courseManager';
import { useAuth } from '../../hooks/useAuth';
import { vi, describe, it, expect, beforeEach } from 'vitest';

// Mocks
// Mocks
vi.mock('../../services/courseManager', () => ({
  createCourse: vi.fn(),
  updateCourse: vi.fn(),
  generateCourseCode: vi.fn(),
  validateCourseCode: vi.fn(),
  requestCourseType: vi.fn(),
  getCourseTypes: vi.fn().mockResolvedValue([]),
}));

vi.mock('../../hooks/useAuth', () => ({
  useAuth: vi.fn(),
}));

describe('CourseCreateModal', () => {
  const mockUser = { uid: 'teacher-1', role: 'teacher' };
  const onClose = vi.fn();
  const onSuccess = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    (useAuth as any).mockReturnValue({ user: mockUser });
    (generateCourseCode as any).mockReturnValue('TEST-CODE-123');
    (validateCourseCode as any).mockResolvedValue(true);
    (getCourseTypes as any).mockResolvedValue([]);
  });

  it('validates required fields', async () => {
    render(<CourseCreateModal opened={true} onClose={onClose} onSuccess={onSuccess} />);

    await waitFor(() => expect(generateCourseCode).toHaveBeenCalled());

    const nameInput = screen.getByPlaceholderText('e.g. IELTS Intensive');
    fireEvent.change(nameInput, { target: { value: 'ab' } });

    const submitButton = screen.getByText('Save Course');
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(screen.getByText('Name must be at least 3 characters')).toBeTruthy();
    });
    expect(createCourse).not.toHaveBeenCalled();
  });

  it('submits form with valid data', async () => {
    (createCourse as any).mockResolvedValue({ success: true });
    render(<CourseCreateModal opened={true} onClose={onClose} onSuccess={onSuccess} />);

    // Wait for generation
    await waitFor(() => {
      expect(screen.getByDisplayValue('TEST-CODE-123')).toBeTruthy();
    });

    // Use placeholder for Name
    const nameInput = screen.getByPlaceholderText('e.g. IELTS Intensive');
    fireEvent.change(nameInput, { target: { value: 'New Course' } });

    const submitButton = screen.getByText('Save Course');
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(createCourse).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'New Course',
          code: 'TEST-CODE-123',
          type: 'IELTS',
        }),
        'teacher-1',
      );
    });
    expect(onSuccess).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('updates course on submit in edit mode', async () => {
    const courseToEdit: any = {
      id: 'c1',
      name: 'Existing Course',
      code: 'EXIST-1',
      type: 'TOEIC',
      duration: { value: 6, unit: 'months' },
      visibility: 'public',
      description: '',
      entranceRequirements: '',
      graduateTarget: '',
      note: '',
    };
    (updateCourse as any).mockResolvedValue({ success: true });

    render(
      <CourseCreateModal
        opened={true}
        onClose={onClose}
        onSuccess={onSuccess}
        courseToEdit={courseToEdit}
      />,
    );

    // Wait for form to populate
    await waitFor(() => {
      expect(screen.getByDisplayValue('Existing Course')).toBeTruthy();
    });

    // Use placeholder
    const nameInput = screen.getByPlaceholderText('e.g. IELTS Intensive');
    fireEvent.change(nameInput, { target: { value: 'Updated Name' } });

    const submitButton = screen.getByText('Save Course');
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(updateCourse).toHaveBeenCalledWith(
        'c1',
        expect.objectContaining({
          name: 'Updated Name',
        }),
      );
    });
    expect(onSuccess).toHaveBeenCalled();
  });

  it('handles requesting a new course type', async () => {
    (requestCourseType as any).mockResolvedValue({ success: true, requestId: 'req123' });

    render(<CourseCreateModal opened={true} onClose={onClose} onSuccess={onSuccess} />);

    fireEvent.change(screen.getByRole('combobox', { name: 'Course Type' }), {
      target: { value: 'request_new' },
    });
    fireEvent.change(screen.getByLabelText('Requested Type'), { target: { value: 'Business English' } });
    fireEvent.click(screen.getByText('Request Type'));
    await waitFor(() => expect(requestCourseType).toHaveBeenCalledWith('teacher-1', 'Business English'));
    expect(createCourse).not.toHaveBeenCalled();
  });
  it('blocks duplicate codes even without a blur', async () => {
    vi.mocked(validateCourseCode).mockResolvedValue(false);
    render(<CourseCreateModal opened onClose={onClose} onSuccess={onSuccess} />);
    fireEvent.change(screen.getByLabelText('Course Name'), { target: { value: 'Duplicate' } });
    fireEvent.click(screen.getByText('Save Course'));
    expect(await screen.findByRole('alert')).toHaveTextContent('already exists');
    expect(createCourse).not.toHaveBeenCalled();
  });
});
