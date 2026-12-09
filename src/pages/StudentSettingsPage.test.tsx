import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';
import StudentSettingsPage from './StudentSettingsPage';
import { storage } from '../core/platform/storage';
import {
  loadStudentHomeLayoutPreference,
  resetStudentHomeLayoutPreferenceCacheForTest,
} from '../services/studentHomeLayoutPreference.service';

const mocks = vi.hoisted(() => ({
  user: {
    uid: 'student-1',
    email: 'student@example.test',
    providerData: [{ providerId: 'google.com' }],
  },
  profile: {
    uid: 'student-1',
    role: 'student',
    firstName: 'Minh Anh',
    familyName: 'Nguyen',
    email: 'student@example.test',
    studentId: 'STU-2026',
  },
  setupStudentCredentials: vi.fn(),
  logout: vi.fn(async () => undefined),
  navigateTo: vi.fn(),
  trackAction: vi.fn(),
  writeText: vi.fn(async () => true),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  redeemTeacherInvite: vi.fn(),
  hasPendingDeletion: vi.fn(async () => false),
  getDaysUntilDeletion: vi.fn(async () => 30),
  requestDeletion: vi.fn(async () => undefined),
  cancelDeletion: vi.fn(async () => undefined),
  fetchWithCache: vi.fn((_key: string, load: () => unknown) => load()),
  getProfile: vi.fn(async () => ({ uid: 'student-1' })),
  useStudentAgenda: vi.fn(),
  updateReminderPreferences: vi.fn(async () => ({
    reminderPreferences: {
      enabled: true,
      personalEventLeadMinutes: 15,
      academicObligationLeadMinutes: 30,
      updatedAtMs: 1,
    },
    version: 2,
  })),
}));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    user: mocks.user,
    profile: mocks.profile,
    studentId: 'STU-2026',
    setupStudentCredentials: mocks.setupStudentCredentials,
    logout: mocks.logout,
  }),
}));
vi.mock('../hooks/useNavigation', () => ({
  useNavigation: () => ({ navigateTo: mocks.navigateTo }),
}));
vi.mock('../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: mocks.trackAction }),
}));
vi.mock('../core/platform', () => ({
  useClipboard: () => ({ writeText: mocks.writeText }),
  useScreenSize: () => ({ isMobile: false, isTablet: false, isDesktop: true }),
}));
vi.mock('../components/modern', () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}));
vi.mock('../components/layout/StudentLayout', () => ({
  StudentLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('../components/notifications/external', () => ({
  StudentExternalNotificationCard: ({ studentId }: { studentId: string }) => (
    <div data-testid="external-notification-card">External notifications for {studentId}</div>
  ),
}));
vi.mock('../services/invitationService', () => ({
  redeemTeacherInvite: (...args: unknown[]) => mocks.redeemTeacherInvite(...args),
}));
vi.mock('../services/accountDeletionService', () => ({
  hasPendingDeletion: (...args: unknown[]) => mocks.hasPendingDeletion(...args),
  getDaysUntilDeletion: (...args: unknown[]) => mocks.getDaysUntilDeletion(...args),
  requestDeletion: (...args: unknown[]) => mocks.requestDeletion(...args),
  cancelDeletion: (...args: unknown[]) => mocks.cancelDeletion(...args),
}));
vi.mock('../services/profileService', () => ({
  getProfile: (...args: unknown[]) => mocks.getProfile(...args),
}));
vi.mock('../utils/errorHandling', () => ({
  fetchWithCache: (...args: unknown[]) => mocks.fetchWithCache(...args),
}));
vi.mock('../hooks/useStudentAgenda', () => ({
  useStudentAgenda: (...args: unknown[]) => mocks.useStudentAgenda(...args),
}));
vi.mock('../services/studentAgenda.service', async () => {
  const actual = await vi.importActual<typeof import('../services/studentAgenda.service')>(
    '../services/studentAgenda.service',
  );
  return {
    ...actual,
    updateReminderPreferences: (...args: unknown[]) => mocks.updateReminderPreferences(...args),
  };
});

describe('StudentSettingsPage (PRD 0064 Phase 5.2 — ST-1 to ST-5, NT-3, PR-4)', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await storage.clear();
    resetStudentHomeLayoutPreferenceCacheForTest();
    mocks.user.providerData = [{ providerId: 'google.com' }];
    mocks.hasPendingDeletion.mockResolvedValue(false);
    mocks.getDaysUntilDeletion.mockResolvedValue(30);
    mocks.setupStudentCredentials.mockResolvedValue(undefined);
    mocks.redeemTeacherInvite.mockResolvedValue({ success: false, error: 'Invalid code' });
    mocks.useStudentAgenda.mockReturnValue({
      capability: { agendaAvailable: false, remindersEnabled: false },
      capabilityChecked: true,
      agenda: {
        studentId: 'student-1',
        events: [],
        occurrences: [],
        obligationReminders: [],
        reminderPreferences: {
          enabled: false,
          personalEventLeadMinutes: 15,
          academicObligationLeadMinutes: 60,
          updatedAtMs: 0,
        },
        version: 0,
        updatedAtMs: 0,
      },
      isLoading: false,
      error: null,
      accessRevoked: false,
      refresh: vi.fn(),
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('renders strict ST-2 group order, live external notifications, no stubbed study reminders (PR-4), and Delete label', async () => {
    render(
      <MemoryRouter>
        <StudentSettingsPage />
      </MemoryRouter>,
    );

    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual([
      'Sign-in & security',
      'Teacher invitation',
      'Notifications & reminders',
      'Home layout',
      'Account',
    ]);

    expect(screen.getByTestId('external-notification-card')).toBeInTheDocument();
    expect(screen.queryByText(/In-app study reminders/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Default reminder/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Deactivate/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Delete account/i })).toBeInTheDocument();
  });

  it('copies Student ID and migrates eligible Student login setup from ProfilePage', async () => {
    render(
      <MemoryRouter>
        <StudentSettingsPage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Copy/i }));
    await waitFor(() => expect(mocks.writeText).toHaveBeenCalledWith('STU-2026'));
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Student ID copied to clipboard.');

    fireEvent.click(screen.getByRole('button', { name: /Set up student login/i }));
    expect(screen.getByTestId('settings-credential-setup-overlay')).toBeInTheDocument();
    expect(screen.getByLabelText('Student ID / Username')).toHaveValue('STU-2026');
    expect(screen.getByLabelText('Student ID / Username')).toHaveAttribute('readonly');

    fireEvent.change(screen.getByLabelText('Password', { exact: true }), {
      target: { value: 'password123' },
    });
    fireEvent.change(screen.getByLabelText('Confirm password'), {
      target: { value: 'password123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save login' }));

    await waitFor(() =>
      expect(mocks.setupStudentCredentials).toHaveBeenCalledWith({
        firstName: 'Minh Anh',
        familyName: 'Nguyen',
        studentId: 'STU-2026',
        password: 'password123',
        confirmPassword: 'password123',
      }),
    );
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      'Student login saved. You can now sign in with your student ID and password.',
    );
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Set up student login/i })).not.toBeInTheDocument(),
    );
  });

  it('requires typing DELETE to schedule 30-day deletion and supports cancellation (ST-3)', async () => {
    render(
      <MemoryRouter>
        <StudentSettingsPage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Delete account/i }));
    expect(mocks.trackAction).toHaveBeenCalledWith('openDeleteAccountModal');
    expect(screen.getByTestId('settings-delete-account-overlay')).toBeInTheDocument();

    const scheduleBtn = screen.getByRole('button', { name: 'Schedule deletion' });
    expect(scheduleBtn).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Type DELETE to confirm'), {
      target: { value: 'DELETE' },
    });
    expect(scheduleBtn).not.toBeDisabled();

    mocks.hasPendingDeletion.mockResolvedValueOnce(true);
    mocks.getDaysUntilDeletion.mockResolvedValueOnce(30);
    fireEvent.click(scheduleBtn);

    await waitFor(() =>
      expect(mocks.requestDeletion).toHaveBeenCalledWith(
        'student-1',
        'User requested via student settings',
      ),
    );
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      'Account deletion scheduled. You can cancel within 30 days.',
    );
    expect(await screen.findByTestId('settings-deletion-scheduled-banner')).toBeInTheDocument();

    mocks.hasPendingDeletion.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel deletion' }));

    await waitFor(() => expect(mocks.cancelDeletion).toHaveBeenCalledWith('student-1'));
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      'Account deletion cancelled. Your account remains active.',
    );
    await waitFor(() =>
      expect(screen.queryByTestId('settings-deletion-scheduled-banner')).not.toBeInTheDocument(),
    );
  });

  it('does not show Linked Google account for password-only accounts that have an email', () => {
    mocks.user.providerData = [{ providerId: 'password' }];
    render(
      <MemoryRouter>
        <StudentSettingsPage />
      </MemoryRouter>,
    );

    expect(screen.getByText('Not linked')).toBeInTheDocument();
    expect(screen.queryByText('✓ Linked')).not.toBeInTheDocument();
    expect(screen.getByText('No Google account linked')).toBeInTheDocument();
  });

  it('shows Study reminder defaults ONLY when remindersEnabled is true and saves preferences (ST-4, NT-2)', async () => {
    mocks.useStudentAgenda.mockReturnValue({
      capability: { agendaAvailable: true, remindersEnabled: true },
      capabilityChecked: true,
      agenda: {
        studentId: 'student-1',
        events: [],
        occurrences: [],
        obligationReminders: [],
        reminderPreferences: {
          enabled: false,
          personalEventLeadMinutes: 15,
          academicObligationLeadMinutes: 60,
          updatedAtMs: 0,
        },
        version: 1,
        updatedAtMs: 1,
      },
      isLoading: false,
      error: null,
      accessRevoked: false,
      refresh: vi.fn(),
    });

    render(
      <MemoryRouter>
        <StudentSettingsPage />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('settings-study-reminder-defaults')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('settings-study-reminders-enabled-toggle'));
    await waitFor(() =>
      expect(mocks.updateReminderPreferences).toHaveBeenCalledWith('student-1', { enabled: true }),
    );
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Study reminder defaults saved.');

    fireEvent.change(screen.getByLabelText('Homework obligations'), { target: { value: '30' } });
    await waitFor(() =>
      expect(mocks.updateReminderPreferences).toHaveBeenCalledWith('student-1', {
        academicObligationLeadMinutes: 30,
      }),
    );
  });

  it('defaults desktop Home layout to Random and lets students switch between Above Agenda, Beside Agenda, and Random', async () => {
    render(
      <MemoryRouter>
        <StudentSettingsPage />
      </MemoryRouter>,
    );

    const randomRadio = screen.getByRole('radio', { name: /Surprise me \(Random\)/i });
    const besideRadio = screen.getByRole('radio', { name: /Beside Agenda/i });
    const aboveRadio = screen.getByRole('radio', { name: /Above Agenda/i });

    expect(randomRadio).toBeChecked();
    expect(besideRadio).not.toBeChecked();
    expect(aboveRadio).not.toBeChecked();

    fireEvent.click(aboveRadio);
    await waitFor(() => expect(aboveRadio).toBeChecked());
    expect(mocks.trackAction).toHaveBeenCalledWith('updateHomeLayoutPreference', { mode: 'above' });
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Home layout set to Above Agenda.');
    expect(await loadStudentHomeLayoutPreference('student-1')).toBe('above');

    fireEvent.click(besideRadio);
    await waitFor(() => expect(besideRadio).toBeChecked());
    expect(mocks.trackAction).toHaveBeenCalledWith('updateHomeLayoutPreference', { mode: 'beside' });
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Home layout set to Beside Agenda.');
    expect(await loadStudentHomeLayoutPreference('student-1')).toBe('beside');

    fireEvent.click(randomRadio);
    await waitFor(() => expect(randomRadio).toBeChecked());
    expect(mocks.trackAction).toHaveBeenCalledWith('updateHomeLayoutPreference', { mode: 'random' });
    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      'Home layout set to Surprise me (Random). Home will randomly alternate layouts.',
    );
    expect(await loadStudentHomeLayoutPreference('student-1')).toBe('random');
  });
});
