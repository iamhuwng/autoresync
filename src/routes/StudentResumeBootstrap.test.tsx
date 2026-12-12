import { render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import StudentResumeBootstrap, {
  resetStudentResumeBootstrapForTests,
} from './StudentResumeBootstrap';
import { studentResumeService } from '../services/studentResume.service';

const { mockNavigateTo } = vi.hoisted(() => ({
  mockNavigateTo: vi.fn(),
}));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    user: { uid: 'student-1', email: 'student@test.com' },
    loading: false,
  }),
}));

vi.mock('../hooks/useNavigation', () => ({
  useNavigation: () => ({
    navigateTo: mockNavigateTo,
  }),
}));

vi.mock('../services/studentResume.service', () => ({
  studentResumeService: {
    resolveResume: vi.fn(),
  },
}));

describe('StudentResumeBootstrap (HM-9)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetStudentResumeBootstrapForTests();
    vi.mocked(studentResumeService.resolveResume).mockResolvedValue({
      route: 'STUDENT_PRACTICE',
      params: { materialId: 'mat-1' },
      state: { autoResume: true },
    });
  });

  it('redirects on cold-start interrupted session recovery and does not repeat in the same SPA page load', async () => {
    const { unmount } = render(
      <MemoryRouter initialEntries={['/student/dashboard']}>
        <StudentResumeBootstrap />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(studentResumeService.resolveResume).toHaveBeenCalledTimes(1);
      expect(mockNavigateTo).toHaveBeenCalledWith(
        'STUDENT_PRACTICE',
        { materialId: 'mat-1' },
        expect.objectContaining({
          replace: true,
          reason: 'student_activity_resume',
        }),
      );
    });

    unmount();
    vi.clearAllMocks();

    // Navigating back to Home within the same page load must not auto-redirect again
    render(
      <MemoryRouter initialEntries={['/student']}>
        <StudentResumeBootstrap />
      </MemoryRouter>,
    );

    expect(studentResumeService.resolveResume).not.toHaveBeenCalled();
    expect(mockNavigateTo).not.toHaveBeenCalled();
  });

  it('does not auto-redirect when intentionalHomeVisit is true', () => {
    render(
      <MemoryRouter
        initialEntries={[
          { pathname: '/student/dashboard', state: { intentionalHomeVisit: true } },
        ]}
      >
        <StudentResumeBootstrap />
      </MemoryRouter>,
    );

    expect(studentResumeService.resolveResume).not.toHaveBeenCalled();
    expect(mockNavigateTo).not.toHaveBeenCalled();
  });

  it('recovers again after a same-tab browser reload resets page-load state', async () => {
    vi.mocked(studentResumeService.resolveResume).mockResolvedValueOnce(null);

    const { unmount } = render(
      <MemoryRouter initialEntries={['/student/dashboard']}>
        <StudentResumeBootstrap />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(studentResumeService.resolveResume).toHaveBeenCalledTimes(1);
    });
    expect(mockNavigateTo).not.toHaveBeenCalled();
    unmount();

    // Simulate browser reload (module state resets)
    resetStudentResumeBootstrapForTests();
    vi.mocked(studentResumeService.resolveResume).mockResolvedValueOnce({
      route: 'STUDENT_PRACTICE',
      params: { materialId: 'mat-2' },
      state: { autoResume: true },
    });

    render(
      <MemoryRouter initialEntries={['/student/dashboard']}>
        <StudentResumeBootstrap />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(mockNavigateTo).toHaveBeenCalledWith(
        'STUDENT_PRACTICE',
        { materialId: 'mat-2' },
        expect.objectContaining({ replace: true, reason: 'student_activity_resume' }),
      );
    });
  });
});
