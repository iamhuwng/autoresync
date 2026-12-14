import storage from '../../services/r2Storage';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import CourseAnnouncementEditor from './CourseAnnouncementEditor';

// Mock dependencies
vi.mock('../../services/r2Storage', () => ({
  default: {
    uploadFilePermanent: vi.fn(),
  },
}));

describe('CourseAnnouncementEditor', () => {
  const mockSubmit = vi.fn();
  const mockCancel = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders form elements', () => {
    render(<CourseAnnouncementEditor onSubmit={mockSubmit} />);
    expect(screen.getByPlaceholderText('e.g., Midterm Exam Schedule Change')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Write your announcement here...')).toBeInTheDocument();
    expect(screen.getByText('Post Announcement')).toBeInTheDocument();
  });

  it('validates required fields', () => {
    render(<CourseAnnouncementEditor onSubmit={mockSubmit} />);
    const button = screen.getByRole('button', { name: 'Post Announcement' });
    expect(button).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText('e.g., Midterm Exam Schedule Change'), {
      target: { value: 'Title' },
    });
    expect(button).toBeDisabled(); // Content still empty

    fireEvent.change(screen.getByPlaceholderText('Write your announcement here...'), {
      target: { value: 'Content' },
    });
    expect(button).not.toBeDisabled();
  });

  it('calls onSubmit with data', async () => {
    render(<CourseAnnouncementEditor onSubmit={mockSubmit} />);

    fireEvent.change(screen.getByPlaceholderText('e.g., Midterm Exam Schedule Change'), {
      target: { value: 'Test Title' },
    });
    fireEvent.change(screen.getByPlaceholderText('Write your announcement here...'), {
      target: { value: 'Test Content' },
    });

    const button = screen.getByRole('button', { name: 'Post Announcement' });
    fireEvent.click(button);

    expect(mockSubmit).toHaveBeenCalledWith({
      title: 'Test Title',
      content: 'Test Content',
      attachments: [],
      targetClassIds: [],
    });
  });

  it('shows classes multiselect if classes provided', () => {
    const classes = [
      { id: 'c1', name: 'Class A' },
      { id: 'c2', name: 'Class B' },
    ];
    render(<CourseAnnouncementEditor onSubmit={mockSubmit} classes={classes} />);
    expect(screen.getByText('All enrolled students')).toBeInTheDocument();
  });
});

it('uploads, targets and removes an attachment', async () => {
  vi.mocked(storage.uploadFilePermanent).mockResolvedValue({
    url: 'https://example.org/file',
  } as Awaited<ReturnType<typeof storage.uploadFilePermanent>>);
  const submit = vi.fn();
  const { container } = render(
    <CourseAnnouncementEditor
      onSubmit={submit}
      classes={[{ id: 'c', name: 'Group' }]}
      initialData={{ title: 'Exam', content: 'Read' }}
    />,
  );
  fireEvent.click(screen.getByLabelText('Group'));
  const file = new File(['x'], 'a.txt');
  fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [file] } });
  fireEvent.click(await screen.findByRole('button', { name: 'Remove a.txt' }));
  expect(storage.uploadFilePermanent).toHaveBeenCalledWith(file, 'announcements');
  fireEvent.click(screen.getByText('Post Announcement'));
  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({ targetClassIds: ['c'], attachments: [] }),
  );
});
