import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ModuleEditor } from './ModuleEditor';
import { createModule, updateModule } from '../../services/courseManager';
import { toast } from '../modern/ToastNotification';

// Mock courseManager
vi.mock('../../services/courseManager', () => ({
  createModule: vi.fn(),
  updateModule: vi.fn(),
}));

vi.mock('../modern/ToastNotification', () => ({
  useDialogToastTarget: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

describe('ModuleEditor', () => {
  const defaultProps = {
    opened: true,
    onClose: vi.fn(),
    courseId: 'course-1',
    onSuccess: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders create form correctly', () => {
    render(<ModuleEditor {...defaultProps} />);

    expect(screen.getByText('Create Module')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('e.g. Introduction')).toBeInTheDocument();
    expect(screen.getByText('Access Type')).toBeInTheDocument();
  });

  it('validates required fields', async () => {
    render(<ModuleEditor {...defaultProps} />);

    const submitBtn = screen.getByText('Create');
    fireEvent.click(submitBtn);

    // Wait a bit for validation to process
    await new Promise((resolve) => setTimeout(resolve, 100));

    // Verify that createModule was not called due to validation failure
    expect(createModule).not.toHaveBeenCalled();
  });

  it('submits create form successfully', async () => {
    (createModule as any).mockResolvedValue({ success: true, moduleId: 'mod-1' });

    render(<ModuleEditor {...defaultProps} />);

    fireEvent.change(screen.getByPlaceholderText('e.g. Introduction'), {
      target: { value: 'New Module' },
    });
    fireEvent.click(screen.getByText('Create'));

    await waitFor(() => {
      expect(createModule).toHaveBeenCalledWith('course-1', {
        name: 'New Module',
        accessType: 'open',
      });
      expect(defaultProps.onSuccess).toHaveBeenCalled();
      expect(toast.success).toHaveBeenCalledWith('Module created successfully.');
    });
  });

  it('renders edit form with initial values', () => {
    const moduleToEdit = {
      id: 'mod-1',
      courseId: 'course-1',
      name: 'Existing Module',
      order: 0,
      accessType: 'sequential' as const,
    };

    render(<ModuleEditor {...defaultProps} module={moduleToEdit} />);

    expect(screen.getByText('Edit Module')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Existing Module')).toBeInTheDocument();
    // Check select value - accessible via combobox or hidden input usually
  });

  it('submits update form successfully', async () => {
    const moduleToEdit = {
      id: 'mod-1',
      courseId: 'course-1',
      name: 'Existing Module',
      order: 0,
      accessType: 'open' as const,
    };

    (updateModule as any).mockResolvedValue({ success: true });

    render(<ModuleEditor {...defaultProps} module={moduleToEdit} />);

    fireEvent.change(screen.getByPlaceholderText('e.g. Introduction'), {
      target: { value: 'Updated Name' },
    });
    fireEvent.click(screen.getByText('Update'));

    await waitFor(() => {
      expect(updateModule).toHaveBeenCalledWith(
        'mod-1',
        expect.objectContaining({
          name: 'Updated Name',
        }),
      );
      expect(defaultProps.onSuccess).toHaveBeenCalled();
    });
  });
});
