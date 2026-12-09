import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import '@testing-library/jest-dom';
import CourseCatalogPage from './CourseCatalogPage';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { getPublicCourses, getCourseByCode } from '../services/courseManager';
import { getEnrollmentsByStudent, enrollStudentInCourse } from '../services/enrollmentManager';
import { getUserById } from '../services/userService';

const toastMocks = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  trackAction: vi.fn(),
}));

vi.mock('../hooks/useAuth', () => ({ useAuth: vi.fn() }));
vi.mock('../hooks/useNavigation', () => ({ useNavigation: vi.fn() }));
vi.mock('../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: toastMocks.trackAction }),
}));
vi.mock('../services/courseManager', () => ({
  getPublicCourses: vi.fn(),
  getCourseByCode: vi.fn(),
}));
vi.mock('../services/enrollmentManager', () => ({
  getEnrollmentsByStudent: vi.fn(),
  enrollStudentInCourse: vi.fn(),
}));
vi.mock('../services/courseRequestManager', () => ({
  createCourseRequest: vi.fn(),
}));
vi.mock('../services/userService', () => ({
  getUserById: vi.fn(),
}));
vi.mock('../components/modern', () => ({
  toast: toastMocks,
}));
vi.mock('../components/layout/StudentLayout', () => ({
  StudentLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('../core/platform', () => ({
  useScreenSize: () => ({ isMobile: false, isTablet: false, isDesktop: true }),
}));

const mockCourses = [
  {
    id: 'c1',
    name: 'Public Math',
    type: 'THPT',
    ownerId: 't1',
    visibility: 'public',
    description: 'Learn math',
    duration: { value: 1, unit: 'months' },
  },
  {
    id: 'c2',
    name: 'Public English',
    type: 'IELTS',
    ownerId: 't2',
    visibility: 'public',
    description: 'Learn english',
    duration: { value: 1, unit: 'months' },
  },
];

const mockUser = { uid: 's1', displayName: 'Student User' };

describe('CourseCatalogPage (Mantine-free, toast announcements)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (useAuth as any).mockReturnValue({ user: mockUser });
    (useNavigation as any).mockReturnValue({ navigateTo: vi.fn() });
    (getPublicCourses as any).mockResolvedValue(mockCourses);
    (getEnrollmentsByStudent as any).mockResolvedValue([]);
    (getUserById as any).mockResolvedValue({ displayName: 'Teacher A' });
    (enrollStudentInCourse as any).mockResolvedValue({ success: true });
  });

  const renderPage = () =>
    render(
      <BrowserRouter>
        <CourseCatalogPage />
      </BrowserRouter>,
    );

  it('should display public courses and their details', async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Public Math')).toBeInTheDocument();
      expect(screen.getByText('Public English')).toBeInTheDocument();
      expect(screen.getAllByText(/Instructor: Teacher A/i)).toHaveLength(2);
    });
  });

  it('should filter courses by search text', async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Public Math')).toBeInTheDocument();
    });

    const searchInput = screen.getByPlaceholderText('Search courses...');
    fireEvent.change(searchInput, { target: { value: 'Math' } });

    expect(screen.getByText('Public Math')).toBeInTheDocument();
    expect(screen.queryByText('Public English')).not.toBeInTheDocument();
  });

  it('should handle enrollment logic and announce via shared toast without window.alert', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    renderPage();

    const enrollButtons = await screen.findAllByRole('button', { name: 'Enroll' });
    fireEvent.click(enrollButtons[0]);

    await waitFor(() => {
      expect(enrollStudentInCourse).toHaveBeenCalledWith(
        mockUser.uid,
        mockCourses[0].id,
        'public',
        undefined,
        expect.any(Number),
      );
      expect(screen.getByText('Enrolled')).toBeInTheDocument();
    });
    expect(toastMocks.success).toHaveBeenCalledWith('Enrolled in "Public Math".');
    expect(alertSpy).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });

  it('should show already enrolled status', async () => {
    (getEnrollmentsByStudent as any).mockResolvedValue([{ courseId: 'c1', status: 'active' }]);

    renderPage();

    await waitFor(() => {
      const enrolledBadges = screen.getAllByText('Enrolled');
      expect(enrolledBadges).toHaveLength(1);
      expect(screen.getByRole('button', { name: 'Enroll' })).toBeInTheDocument();
    });
  });

  it('should handle join by code and announce errors via shared toast without window.alert', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    (getCourseByCode as any).mockResolvedValueOnce(null);

    renderPage();

    const codeInput = screen.getByPlaceholderText('Course Code');
    const joinButton = screen.getByRole('button', { name: 'Join' });

    fireEvent.change(codeInput, { target: { value: 'MISSING' } });
    fireEvent.click(joinButton);

    await waitFor(() => {
      expect(toastMocks.error).toHaveBeenCalledWith(
        'Course not found. Please check the course code and try again.',
      );
    });

    (getCourseByCode as any).mockResolvedValueOnce(mockCourses[1]);
    fireEvent.change(codeInput, { target: { value: 'ENGLISH101' } });
    fireEvent.click(joinButton);

    await waitFor(() => {
      expect(getCourseByCode).toHaveBeenCalledWith('ENGLISH101');
      expect(enrollStudentInCourse).toHaveBeenCalled();
    });
    expect(alertSpy).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });

  it('tracks View Details observability action when opening course detail overlay', async () => {
    renderPage();
    const detailButtons = await screen.findAllByRole('button', { name: 'View Details' });
    fireEvent.click(detailButtons[0]);

    expect(toastMocks.trackAction).toHaveBeenCalledWith('viewCourseDetails', { courseId: 'c1' });
    expect(screen.getByTestId('course-catalog-detail-overlay')).toBeInTheDocument();
  });

  it('keeps already-loaded courses visible during refresh and shows inline Retry banner on refresh error', async () => {
    const view = renderPage();
    await screen.findByText('Public Math');

    // Trigger refresh via user identity update while a pending fetch is in flight
    let rejectRefresh!: (err: Error) => void;
    (getPublicCourses as any).mockReturnValueOnce(
      new Promise((_, reject) => {
        rejectRefresh = reject;
      }),
    );
    (useAuth as any).mockReturnValue({ user: { uid: 's1', displayName: 'Student User Refreshed' } });
    view.rerender(
      <BrowserRouter>
        <CourseCatalogPage />
      </BrowserRouter>,
    );

    // Already-loaded rows remain visible (no skeleton replacement)
    expect(screen.getByText('Public Math')).toBeInTheDocument();
    expect(screen.queryByLabelText('Loading course catalog')).not.toBeInTheDocument();

    // Refresh fails -> inline error banner appears alongside existing courses
    rejectRefresh(new Error('Network down'));
    expect(await screen.findByTestId('catalog-refresh-error-banner')).toBeInTheDocument();
    expect(screen.getByText('Public Math')).toBeInTheDocument();

    (getPublicCourses as any).mockResolvedValueOnce(mockCourses);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => {
      expect(screen.queryByTestId('catalog-refresh-error-banner')).not.toBeInTheDocument();
    });
  });
});
