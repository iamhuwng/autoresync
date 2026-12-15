import { act, fireEvent, render, screen, waitFor, cleanup, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProfilePage } from './ProfilePage';
import { BadgeType } from '@/types/badge.types';
import { externalNotificationClient } from '@/services/externalNotifications';
import { createTeacherOriginState } from '@/utils/teacherOriginState';

vi.mock('@/services/firebase', () => ({ database: {} }));

const originalDialogClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');
const originalDialogShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');

const mocks = vi.hoisted(() => ({
  user: {
    uid: 'google-student',
    providerData: [{ providerId: 'google.com' }],
    getIdToken: vi.fn(async () => 'fixture-id-token'),
  },
  authProfile: undefined as { uid: string; role: string } | undefined,
  navigateTo: vi.fn(),
  track: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  updateProfile: vi.fn(async () => undefined),
  getProfile: vi.fn(async () => mocks.profileData as Record<string, unknown> | null),
  savePins: vi.fn(async (_teacherId: string, pinnedTestTypeIds: string[]) => ({ pinnedTestTypeIds })),
  uploadAvatar: vi.fn(async () => ({ url: 'https://cdn.example/avatar.png' })),
  hasPendingDeletion: vi.fn(async () => false),
  getDaysUntilDeletion: vi.fn(async () => null as number | null),
  requestDeletion: vi.fn(async () => undefined),
  cancelDeletion: vi.fn(async () => undefined),
  getStudentBadges: vi.fn(async () => [
    { id: 'b1', type: BadgeType.FIRST_TEST, earnedAt: 1700000000000, testId: 'test-42' },
    { id: 'b2', type: BadgeType.MODULE_MASTER, earnedAt: 1700086400000, courseId: 'course-10', moduleId: 'mod-3' },
  ]),
  profileData: {
    uid: 'google-student',
    role: 'student',
    firstName: 'QA',
    familyName: 'Student',
    email: 'qa@example.test',
    school: 'English learning programme',
    job: '',
    dateOfBirth: '15/05/2010',
    phone: { countryCode: '+84', number: '912345678' },
    address: {
      street: '123 Paper Lane',
      city: 'Hanoi',
      province: 'Hanoi',
      country: 'VN',
    },
  } as Record<string, unknown>,
  fetchProfile: vi.fn((_key: string, load: () => unknown) => load()),
  clearCache: vi.fn(),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: mocks.user,
    profile: mocks.authProfile,
    studentId: 'STU-ASSIGNED',
    logout: vi.fn(),
  }),
}));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: mocks.user,
    profile: mocks.authProfile,
    logout: vi.fn(),
  }),
}));
vi.mock('@/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigateTo: mocks.navigateTo }),
}));
vi.mock('@/hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: mocks.track }),
}));
vi.mock('@/components/modern/ToastNotification', () => ({
  toast: { success: mocks.success, error: mocks.error },
  useDialogToastTarget: vi.fn(),
}));
vi.mock('@/services/materialCatalog/teacherTestTypePreferences.service', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/services/materialCatalog/teacherTestTypePreferences.service')>(),
  getPinnedTestTypesForTeacher: vi.fn(async () => ({ source: 'admin-default', testTypes: [] })),
  savePinnedTestTypesForTeacher: mocks.savePins,
}));
vi.mock('@/services/profileService', () => ({
  getProfile: (...args: unknown[]) => mocks.getProfile(...args),
  updateProfile: (...args: unknown[]) => mocks.updateProfile(...args),
}));
vi.mock('@/services/badgeService', () => ({
  getStudentBadges: (...args: unknown[]) => mocks.getStudentBadges(...args),
}));
vi.mock('@/services/r2Storage', () => ({
  default: { uploadAvatar: (...args: unknown[]) => mocks.uploadAvatar(...args) },
}));
vi.mock('@/services/accountDeletionService', () => ({
  hasPendingDeletion: (...args: unknown[]) => mocks.hasPendingDeletion(...args),
  getDaysUntilDeletion: (...args: unknown[]) => mocks.getDaysUntilDeletion(...args),
  requestDeletion: (...args: unknown[]) => mocks.requestDeletion(...args),
  cancelDeletion: (...args: unknown[]) => mocks.cancelDeletion(...args),
}));
vi.mock('@/utils/errorHandling', () => ({
  fetchWithCache: mocks.fetchProfile,
  clearCache: mocks.clearCache,
  retryWithFeedback: vi.fn(),
  showSuccessToast: mocks.success,
  showErrorToast: mocks.error,
}));
vi.mock('@/components/layout/StudentLayout', () => ({
  StudentLayout: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="student-layout-shell">{children}</div>
  ),
}));
vi.mock('@/core/platform', () => ({
  useScreenSize: () => ({ isMobile: false, isTablet: false, isDesktop: true }),
}));
vi.mock('@/components/navigation/TeacherHeader', () => ({
  TeacherHeader: ({
    pageTitle,
    breadcrumbs,
    beforeNavigate,
  }: {
    pageTitle: string;
    breadcrumbs?: ReadonlyArray<{ label: string; route?: string }>;
    beforeNavigate?: () => boolean | Promise<boolean>;
  }) => (
    <header data-testid="teacher-workspace-header">
      <h1>{pageTitle}</h1>
      <nav aria-label="Breadcrumb">
        {breadcrumbs?.map((crumb, index) =>
          crumb.route ? (
            <button
              key={`${crumb.label}-${index}`}
              type="button"
              onClick={async () => {
                if (beforeNavigate) {
                  const allowed = await beforeNavigate();
                  if (!allowed) return;
                }
                mocks.navigateTo(crumb.route);
              }}
            >
              {crumb.label}
            </button>
          ) : (
            <span key={`${crumb.label}-${index}`} aria-current="page">
              {crumb.label}
            </span>
          ),
        )}
      </nav>
    </header>
  ),
}));

function installDialogPolyfill() {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
}

function dismissDialogWithEscape(dialog: HTMLElement) {
  act(() => {
    const cancelEvent = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(cancelEvent);
    if (!cancelEvent.defaultPrevented && dialog instanceof HTMLDialogElement) {
      dialog.close();
    }
  });
}

describe('ProfilePage (Teacher Tier 3 Reimagine & Student Isolation)', () => {
  afterEach(() => {
    cleanup();
    mocks.user.uid = 'google-student';
    mocks.user.providerData = [{ providerId: 'google.com' }];
    mocks.authProfile = undefined;
    mocks.profileData = {
      uid: 'google-student',
      role: 'student',
      firstName: 'QA',
      familyName: 'Student',
      email: 'qa@example.test',
      school: 'English learning programme',
      job: '',
      dateOfBirth: '15/05/2010',
      phone: { countryCode: '+84', number: '912345678' },
      address: {
        street: '123 Paper Lane',
        city: 'Hanoi',
        province: 'Hanoi',
        country: 'VN',
      },
    };
    mocks.getProfile.mockImplementation(async () => mocks.profileData);
    mocks.hasPendingDeletion.mockImplementation(async () => false);
    mocks.getDaysUntilDeletion.mockImplementation(async () => null);
    vi.restoreAllMocks();
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    if (originalDialogClose) {
      Object.defineProperty(HTMLDialogElement.prototype, 'close', originalDialogClose);
    } else {
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
    }
    if (originalDialogShowModal) {
      Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalDialogShowModal);
    } else {
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
    }
  });

  it('mounts Teacher Profile on RecordDetailLayout with dynamic breadcrumbs and loads External Audio Storage on demand', async () => {
    installDialogPolyfill();
    vi.stubEnv('DEV', true);
    vi.stubEnv('VITE_EXTERNAL_AUDIO_LOCAL_QA', 'enabled');
    vi.stubEnv('VITE_FIREBASE_LOCAL_ONLY', 'true');
    vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'demo-luyentap-local');
    vi.stubEnv('VITE_R2_UPLOAD_WORKER_URL', 'http://localhost:8787');
    vi.stubGlobal('location', new URL('http://localhost:5173/profile'));
    const request = vi.fn(async () =>
      Response.json({ generation: 0, activeConnectionId: null, connections: [] }),
    );
    vi.stubGlobal('fetch', request);

    mocks.authProfile = { uid: 'other-user', role: 'teacher' };
    const root = render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    );
    await screen.findByRole('heading', { name: 'QA Student', exact: true });
    expect(screen.queryByRole('tab', { name: 'Settings' })).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();

    mocks.authProfile = { uid: mocks.user.uid, role: 'teacher' };
    mocks.profileData = {
      ...mocks.profileData,
      role: 'teacher',
      firstName: 'Lan',
      familyName: 'Huong',
      job: 'IELTS Instructor',
    };
    root.rerender(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('profile-teacher-shell')).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: 'Profile & Settings' })).toBeInTheDocument();
    expect(screen.getByText('Profile', { selector: '[aria-current="page"]' })).toBeInTheDocument();
    expect(screen.queryByText(/Active Scholar|Total Homework/i)).not.toBeInTheDocument();

    const settingsTab = screen.getByRole('tab', { name: 'Settings' });
    expect(settingsTab).toHaveAttribute('aria-selected', 'false');
    expect(request).not.toHaveBeenCalled();

    // Switching to Settings shows compact menu rows — no eager B2 fetch or inline expanded panels
    fireEvent.click(settingsTab);
    expect(settingsTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Settings', { selector: '[aria-current="page"]' })).toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
    expect(screen.queryByLabelText(/Weekly summary report/i)).not.toBeInTheDocument();

    const audioRow = screen.getByRole('button', { name: /External audio storage/i });
    fireEvent.click(audioRow);
    const audioDialog = await screen.findByRole('dialog', { name: /External audio storage/i });
    expect(await within(audioDialog).findByText(/No Backblaze B2 account connected/i)).toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(1);
    expect(mocks.track).toHaveBeenCalledWith('externalAudioOpen');

    dismissDialogWithEscape(audioDialog);
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: /External audio storage/i })).not.toBeInTheDocument(),
    );
    expect(mocks.track).toHaveBeenCalledWith('externalAudioClose');
    expect(audioRow).toHaveFocus();
  });

  it('opens Settings and External audio storage modal directly when navigated with router state, hash, or query', async () => {
    installDialogPolyfill();
    vi.stubEnv('DEV', true);
    vi.stubEnv('VITE_EXTERNAL_AUDIO_LOCAL_QA', 'enabled');
    vi.stubEnv('VITE_FIREBASE_LOCAL_ONLY', 'true');
    vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'demo-luyentap-local');
    vi.stubEnv('VITE_R2_UPLOAD_WORKER_URL', 'http://localhost:8787');
    vi.stubGlobal('location', new URL('http://localhost:5173/profile'));
    const request = vi.fn(async () =>
      Response.json({ generation: 0, activeConnectionId: null, connections: [] }),
    );
    vi.stubGlobal('fetch', request);

    mocks.authProfile = { uid: mocks.user.uid, role: 'teacher' };
    mocks.profileData = { ...mocks.profileData, role: 'teacher' };
    render(
      <MemoryRouter initialEntries={[{ pathname: '/profile', state: { section: 'external-audio' } }]}>
        <ProfilePage />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('profile-teacher-shell')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'true');
    const audioDialog = await screen.findByRole('dialog', { name: /External audio storage/i });
    expect(await within(audioDialog).findByRole('button', { name: 'Add B2 account' })).toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(1);
    expect(mocks.track).toHaveBeenCalledWith('externalAudioOpen');

    // Dismissing restores focus and switching tabs later does not auto-reopen the modal
    fireEvent.click(within(audioDialog).getByRole('button', { name: 'Close' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: /External audio storage/i })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: /External audio storage/i })).toHaveFocus();

    fireEvent.click(screen.getByRole('tab', { name: 'Profile' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Settings' }));
    expect(screen.queryByRole('dialog', { name: /External audio storage/i })).not.toBeInTheDocument();
  });

  it('renders contextual TeacherOriginState back button and restores origin state', async () => {
    installDialogPolyfill();
    mocks.authProfile = { uid: mocks.user.uid, role: 'teacher' };
    mocks.profileData = { ...mocks.profileData, role: 'teacher' };
    const originCarrier = createTeacherOriginState({
      originRoute: 'TEACHER_STUDENTS',
      originLabel: 'Students',
      search: 'minh',
    });

    render(
      <MemoryRouter initialEntries={[{ pathname: '/profile', state: originCarrier }]}>
        <ProfilePage />
      </MemoryRouter>,
    );

    const backBtn = await screen.findByRole('button', { name: 'Back to Students' });
    fireEvent.click(backBtn);
    expect(mocks.navigateTo).toHaveBeenCalledWith(
      'TEACHER_STUDENTS',
      undefined,
      expect.objectContaining({
        state: originCarrier,
        reason: 'teacher_profile_back_to_origin',
      }),
    );
  });

  it('edits teacher details without blocking on optional fields, preserves avatar, and confirms dirty discard', async () => {
    installDialogPolyfill();
    mocks.authProfile = { uid: mocks.user.uid, role: 'teacher' };
    mocks.profileData = {
      ...mocks.profileData,
      role: 'teacher',
      firstName: 'Lan',
      familyName: 'Huong',
      avatarUrl: 'https://cdn.example/existing.png',
      phone: undefined,
      dateOfBirth: '',
      address: undefined,
    };

    render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Edit details' }));
    const firstNameInput = screen.getByLabelText('First name *');
    fireEvent.change(firstNameInput, { target: { value: 'Minh' } });

    // Dirty cancel prompts confirmation instead of losing changes silently
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByTestId('teacher-details-discard-banner')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByTestId('teacher-details-discard-banner')).not.toBeInTheDocument();

    // Invalid optional phone blocks submit; clearing it allows non-blocking save
    fireEvent.change(screen.getByLabelText('Phone (optional)'), { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/6–15 digits/i)).toBeInTheDocument();
    expect(mocks.updateProfile).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Phone (optional)'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('School / Organization (optional)'), {
      target: { value: 'Hanoi English Center' },
    });
    fireEvent.change(screen.getByLabelText('Role / Title (optional)'), {
      target: { value: 'Senior Instructor' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(mocks.updateProfile).toHaveBeenCalledWith(mocks.user.uid, {
        firstName: 'Minh',
        familyName: 'Huong',
        displayName: 'Minh Huong',
        school: 'Hanoi English Center',
        job: 'Senior Instructor',
        dateOfBirth: '',
      });
    });
    const savedPayload = mocks.updateProfile.mock.calls[0][1] as Record<string, unknown>;
    expect(savedPayload).not.toHaveProperty('avatarUrl');
    expect(Object.values(savedPayload)).not.toContain(undefined);
    expect(mocks.success).toHaveBeenCalledWith('Profile updated.');
  });

  it('stages teacher avatar locally without premature R2 upload, aborts decode failures, and removes photo cleanly', async () => {
    installDialogPolyfill();
    mocks.authProfile = { uid: mocks.user.uid, role: 'teacher' };
    mocks.profileData = {
      ...mocks.profileData,
      role: 'teacher',
      photoURL: 'https://google.example/teacher.jpg',
      avatarUrl: null,
    };

    const OriginalFileReader = globalThis.FileReader;
    const OriginalImage = globalThis.Image;
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const originalToBlob = HTMLCanvasElement.prototype.toBlob;

    URL.createObjectURL = vi.fn(() => 'blob:teacher-staged-preview');
    URL.revokeObjectURL = vi.fn();
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      drawImage: vi.fn(),
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toBlob = vi.fn((cb: BlobCallback) => {
      cb(new Blob(['resized'], { type: 'image/png' }));
    });

    class MockFileReader {
      result: string | null = 'data:image/png;base64,valid';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        this.onload?.();
      }
    }
    class MockValidImage {
      width = 400;
      height = 200;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        this.onload?.();
      }
    }

    vi.stubGlobal('FileReader', MockFileReader);
    vi.stubGlobal('Image', MockValidImage);

    try {
      render(
        <MemoryRouter>
          <ProfilePage />
        </MemoryRouter>,
      );

      fireEvent.click(await screen.findByRole('button', { name: 'Change photo' }));
      const fileInput = screen.getByLabelText('Choose profile photo');
      const goodFile = new File(['img-bytes'], 'teacher.png', { type: 'image/png' });
      fireEvent.change(fileInput, { target: { files: [goodFile] } });

      // Staged locally — ZERO R2 upload until Save photo is clicked
      await waitFor(() => {
        expect(screen.getByAltText('Profile photo preview')).toHaveAttribute(
          'src',
          'blob:teacher-staged-preview',
        );
      });
      expect(mocks.uploadAvatar).not.toHaveBeenCalled();

      // Cancel + discard triggers zero upload and zero profile write
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.getByTestId('teacher-avatar-discard-banner')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
      expect(mocks.uploadAvatar).not.toHaveBeenCalled();
      expect(mocks.updateProfile).not.toHaveBeenCalled();

      // Reopen, select valid image, and Save photo -> uploads once to R2 and saves avatarUrl
      fireEvent.click(screen.getByRole('button', { name: 'Change photo' }));
      fireEvent.change(screen.getByLabelText('Choose profile photo'), {
        target: { files: [goodFile] },
      });
      await waitFor(() => expect(screen.getByRole('button', { name: 'Save photo' })).toBeEnabled());
      fireEvent.click(screen.getByRole('button', { name: 'Save photo' }));

      await waitFor(() => expect(mocks.uploadAvatar).toHaveBeenCalledTimes(1));
      await waitFor(() =>
        expect(mocks.updateProfile).toHaveBeenCalledWith(mocks.user.uid, {
          avatarUrl: 'https://cdn.example/avatar.png',
        }),
      );
      expect(mocks.success).toHaveBeenCalledWith('Profile photo updated.');

      // Reopen and remove photo -> persists avatarUrl: null & photoURL: ''
      fireEvent.click(screen.getByRole('button', { name: 'Change photo' }));
      fireEvent.click(screen.getByRole('button', { name: 'Remove photo' }));
      expect(screen.queryByAltText('Profile photo preview')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Save photo' }));
      await waitFor(() =>
        expect(mocks.updateProfile).toHaveBeenCalledWith(mocks.user.uid, {
          avatarUrl: null,
          photoURL: '',
        }),
      );

      // Corrupt image decode failure aborts cleanly without uploading
      class MockFailingImage {
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_value: string) {
          this.onerror?.();
        }
      }
      vi.stubGlobal('Image', MockFailingImage);
      mocks.uploadAvatar.mockClear();

      fireEvent.click(screen.getByRole('button', { name: 'Change photo' }));
      const corruptFile = new File(['bad'], 'bad.png', { type: 'image/png' });
      fireEvent.change(screen.getByLabelText('Choose profile photo'), {
        target: { files: [corruptFile] },
      });
      expect(await screen.findByText(/Could not decode image/i)).toBeInTheDocument();
      expect(mocks.uploadAvatar).not.toHaveBeenCalled();
      expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining('Could not decode image'));
    } finally {
      vi.stubGlobal('FileReader', OriginalFileReader);
      vi.stubGlobal('Image', OriginalImage);
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      HTMLCanvasElement.prototype.getContext = originalGetContext;
      HTMLCanvasElement.prototype.toBlob = originalToBlob;
    }
  });

  it('blocks shell navigation via navigationGuard when teacher edit modal is dirty until confirmed', async () => {
    installDialogPolyfill();
    mocks.authProfile = { uid: mocks.user.uid, role: 'teacher' };
    mocks.profileData = { ...mocks.profileData, role: 'teacher' };

    render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Edit details' }));
    fireEvent.change(screen.getByLabelText('First name *'), { target: { value: 'Unsaved' } });

    // Trigger shell breadcrumb navigation while dirty
    fireEvent.click(screen.getByRole('button', { name: 'Home' }));
    expect(await screen.findByText('Discard unsaved changes?')).toBeInTheDocument();
    expect(mocks.navigateTo).not.toHaveBeenCalled();

    // Confirming discard resolves guard to true and completes shell navigation
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    await waitFor(() => expect(mocks.navigateTo).toHaveBeenCalledWith('TEACHER_HOME'));
  });

  it('renders compact Settings menu options and opens modals for Alerts, Zalo, Pinned Test Types, and Account Deletion with focus restoration', async () => {
    installDialogPolyfill();
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
    mocks.authProfile = { uid: mocks.user.uid, role: 'teacher' };
    mocks.profileData = { ...mocks.profileData, role: 'teacher' };

    render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: 'Settings' }));

    // Compact menu renders options instead of stacked inline forms
    const alertsRow = screen.getByRole('button', { name: /Notification & alert preferences/i });
    const zaloRow = screen.getByRole('button', { name: /Zalo & external notifications/i });
    const pinsRow = screen.getByRole('button', { name: /Pinned Test Types/i });
    const deleteRow = screen.getByRole('button', { name: /Delete account/i });
    expect(within(alertsRow).getByText('3 of 3 enabled')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Weekly summary report/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId('external-connection-manage-panel')).not.toBeInTheDocument();

    // 1. Notification & alert preferences modal: toggle + persist, failure rollback, close + focus return
    fireEvent.click(alertsRow);
    const alertsDialog = await screen.findByRole('dialog', { name: /Notification & alert preferences/i });
    const weeklyCheckbox = within(alertsDialog).getByLabelText(/Weekly summary report/i) as HTMLInputElement;
    expect(weeklyCheckbox.checked).toBe(true);
    fireEvent.click(weeklyCheckbox);
    await waitFor(() =>
      expect(mocks.updateProfile).toHaveBeenCalledWith(mocks.user.uid, {
        preferences: {
          notifications: {
            emailResults: true,
            weeklyReport: false,
            teacherAlerts: true,
          },
        },
      }),
    );
    expect(mocks.success).toHaveBeenCalledWith('Alert preferences saved.');

    mocks.updateProfile.mockRejectedValueOnce(new Error('network'));
    fireEvent.click(weeklyCheckbox);
    await waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith('Could not save alert preferences. Please try again.'),
    );
    expect(weeklyCheckbox.checked).toBe(false);

    dismissDialogWithEscape(alertsDialog);
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: /Notification & alert preferences/i })).not.toBeInTheDocument(),
    );
    expect(alertsRow).toHaveFocus();
    expect(within(alertsRow).getByText('2 of 3 enabled')).toBeInTheDocument();

    // 2. Zalo & external notifications modal
    fireEvent.click(zaloRow);
    const zaloDialog = await screen.findByRole('dialog', { name: /Zalo & external notifications/i });
    expect(within(zaloDialog).getByTestId('external-connection-manage-panel')).toBeInTheDocument();
    dismissDialogWithEscape(zaloDialog);
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: /Zalo & external notifications/i })).not.toBeInTheDocument(),
    );
    expect(zaloRow).toHaveFocus();

    // 3. Pinned Test Types modal
    fireEvent.click(pinsRow);
    expect(await screen.findByRole('dialog', { name: 'Test Type preferences' })).toBeInTheDocument();
    expect(mocks.track).toHaveBeenCalledWith('openTestTypePreferences', { source: 'teacher_profile' });
    const savePinsBtn = screen.getByRole('button', { name: 'Save preferences' });
    await waitFor(() => expect(savePinsBtn).toBeEnabled());
    fireEvent.click(savePinsBtn);
    await waitFor(() =>
      expect(mocks.savePins).toHaveBeenCalledWith(
        mocks.user.uid,
        ['ielts', 'toeic', 'toefl', 'thcs'],
        { uid: mocks.user.uid, role: 'teacher' },
        expect.objectContaining({ preferenceRepository: expect.any(Object) }),
      ),
    );
    expect(mocks.success).toHaveBeenCalledWith('Saved Test Type preferences.');
    await waitFor(() => expect(pinsRow).toHaveFocus());

    // 4. Account deletion danger row -> TeacherConfirmDialog -> pending state -> status modal -> cancel deletion
    mocks.hasPendingDeletion.mockResolvedValueOnce(true);
    mocks.getDaysUntilDeletion.mockResolvedValueOnce(29);
    fireEvent.click(deleteRow);
    expect(await screen.findByText('Schedule account deletion?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Schedule deletion' }));
    await waitFor(() =>
      expect(mocks.requestDeletion).toHaveBeenCalledWith(
        mocks.user.uid,
        'User requested via profile page',
      ),
    );
    const scheduledRow = await screen.findByRole('button', { name: /Account deletion scheduled/i });
    expect(within(scheduledRow).getByText('29 days remaining')).toBeInTheDocument();
    expect(scheduledRow).toHaveFocus();

    mocks.hasPendingDeletion.mockResolvedValueOnce(false);
    fireEvent.click(scheduledRow);
    const deletionStatusDialog = await screen.findByRole('dialog', { name: /Account deletion scheduled/i });
    fireEvent.click(within(deletionStatusDialog).getByRole('button', { name: 'Cancel deletion' }));
    await waitFor(() => expect(mocks.cancelDeletion).toHaveBeenCalledWith(mocks.user.uid));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: /Account deletion scheduled/i })).not.toBeInTheDocument(),
    );
    const restoredDeleteRow = await screen.findByRole('button', { name: /Delete account/i });
    expect(restoredDeleteRow).toHaveFocus();
  });

  it('hides Zalo and External audio storage menu rows when disabled or unavailable', async () => {
    installDialogPolyfill();
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(false);
    mocks.authProfile = { uid: mocks.user.uid, role: 'teacher' };
    mocks.profileData = { ...mocks.profileData, role: 'teacher' };

    render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: 'Settings' }));
    expect(screen.queryByRole('button', { name: /Zalo & external notifications/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /External audio storage/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Notification & alert preferences/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Pinned Test Types/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Delete account/i })).toBeInTheDocument();
  });

  it('renders TeacherStateBlock error state with Retry when teacher profile load fails', async () => {
    installDialogPolyfill();
    mocks.authProfile = { uid: mocks.user.uid, role: 'teacher' };
    mocks.getProfile.mockRejectedValueOnce(new Error('offline'));

    render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Could not load profile')).toBeInTheDocument();
    mocks.profileData = { ...mocks.profileData, role: 'teacher', firstName: 'Recovered', familyName: 'Teacher' };
    mocks.getProfile.mockResolvedValueOnce(mocks.profileData);

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('heading', { name: 'Recovered Teacher' })).toBeInTheDocument();
  });

  it('clears teacher state and ignores stale in-flight fetches when switching to a student account', async () => {
    installDialogPolyfill();
    let resolveTeacherFetch: ((value: Record<string, unknown>) => void) | null = null;
    mocks.user = {
      uid: 'teacher-uid-1',
      providerData: [{ providerId: 'google.com' }],
      getIdToken: vi.fn(async () => 'fixture-id-token'),
    };
    mocks.authProfile = { uid: 'teacher-uid-1', role: 'teacher' };
    mocks.getProfile.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveTeacherFetch = resolve;
        }),
    );

    const view = render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('profile-teacher-shell')).toBeInTheDocument();

    // Switch account to student while teacher fetch is still pending
    mocks.user = {
      uid: 'student-uid-2',
      providerData: [{ providerId: 'google.com' }],
      getIdToken: vi.fn(async () => 'fixture-id-token'),
    };
    mocks.authProfile = { uid: 'student-uid-2', role: 'student' };
    const studentProfile = {
      ...mocks.profileData,
      uid: 'student-uid-2',
      role: 'student',
      firstName: 'Safe',
      familyName: 'Student',
    };
    mocks.getProfile.mockResolvedValueOnce(studentProfile);

    view.rerender(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    );

    // Resolve stale teacher request AFTER switching to student
    resolveTeacherFetch?.({
      uid: 'teacher-uid-1',
      role: 'teacher',
      firstName: 'Leaked',
      familyName: 'Teacher',
      email: 'leaked@example.test',
    });

    expect(await screen.findByRole('heading', { name: 'Safe Student', exact: true })).toBeInTheDocument();
    expect(screen.queryByTestId('profile-teacher-shell')).not.toBeInTheDocument();
    expect(screen.queryByText(/Leaked Teacher/i)).not.toBeInTheDocument();

    // Restore default mock uid for subsequent tests
    mocks.user = {
      uid: 'google-student',
      providerData: [{ providerId: 'google.com' }],
      getIdToken: vi.fn(async () => 'fixture-id-token'),
    };
  });

  it('auto-opens External audio storage modal on ?tab=external-audio deep-link navigation', async () => {
    installDialogPolyfill();
    vi.stubEnv('DEV', true);
    vi.stubEnv('VITE_EXTERNAL_AUDIO_LOCAL_QA', 'enabled');
    vi.stubEnv('VITE_FIREBASE_LOCAL_ONLY', 'true');
    vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'demo-luyentap-local');
    vi.stubEnv('VITE_R2_UPLOAD_WORKER_URL', 'http://localhost:8787');
    vi.stubGlobal('location', new URL('http://localhost:5173/profile'));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ generation: 0, activeConnectionId: null, connections: [] })),
    );

    mocks.authProfile = { uid: mocks.user.uid, role: 'teacher' };
    mocks.profileData = { ...mocks.profileData, role: 'teacher' };
    render(
      <MemoryRouter initialEntries={['/profile?tab=external-audio']}>
        <ProfilePage />
      </MemoryRouter>,
    );

    const audioDialog = await screen.findByRole('dialog', { name: /External audio storage/i });
    expect(await within(audioDialog).findByRole('button', { name: 'Add B2 account' }, { timeout: 5000 })).toBeInTheDocument();
  });

  it('reuses already-uploaded R2 avatar URL on retry instead of uploading a duplicate object when RTDB save fails', async () => {
    installDialogPolyfill();
    mocks.authProfile = { uid: mocks.user.uid, role: 'teacher' };
    mocks.profileData = { ...mocks.profileData, role: 'teacher', avatarUrl: null, photoURL: null };

    const OriginalFileReader = globalThis.FileReader;
    const OriginalImage = globalThis.Image;
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const originalToBlob = HTMLCanvasElement.prototype.toBlob;

    URL.createObjectURL = vi.fn(() => 'blob:teacher-retry-preview');
    URL.revokeObjectURL = vi.fn();
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      drawImage: vi.fn(),
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toBlob = vi.fn((cb: BlobCallback) => {
      cb(new Blob(['resized'], { type: 'image/png' }));
    });
    class MockFileReader {
      result: string | null = 'data:image/png;base64,valid';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        this.onload?.();
      }
    }
    class MockValidImage {
      width = 300;
      height = 300;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        this.onload?.();
      }
    }

    vi.stubGlobal('FileReader', MockFileReader);
    vi.stubGlobal('Image', MockValidImage);

    try {
      render(
        <MemoryRouter>
          <ProfilePage />
        </MemoryRouter>,
      );

      fireEvent.click(await screen.findByRole('button', { name: 'Change photo' }));
      const goodFile = new File(['img-bytes'], 'retry.png', { type: 'image/png' });
      fireEvent.change(screen.getByLabelText('Choose profile photo'), {
        target: { files: [goodFile] },
      });
      await waitFor(() => expect(screen.getByRole('button', { name: 'Save photo' })).toBeEnabled());

      // First save: R2 succeeds, all 3 RTDB attempts fail
      mocks.updateProfile
        .mockRejectedValueOnce(new Error('net1'))
        .mockRejectedValueOnce(new Error('net2'))
        .mockRejectedValueOnce(new Error('net3'));
      fireEvent.click(screen.getByRole('button', { name: 'Save photo' }));
      await waitFor(() =>
        expect(mocks.error).toHaveBeenCalledWith('Could not save your changes. Please try again.'),
      );
      expect(mocks.uploadAvatar).toHaveBeenCalledTimes(1);

      // Retry save: reuses cached R2 URL without uploading a duplicate object
      fireEvent.click(screen.getByRole('button', { name: 'Save photo' }));
      await waitFor(() => expect(mocks.success).toHaveBeenCalledWith('Profile photo updated.'));
      expect(mocks.uploadAvatar).toHaveBeenCalledTimes(1);
    } finally {
      vi.stubGlobal('FileReader', OriginalFileReader);
      vi.stubGlobal('Image', OriginalImage);
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      HTMLCanvasElement.prototype.getContext = originalGetContext;
      HTMLCanvasElement.prototype.toBlob = originalToBlob;
    }
  });

  it('renders student identity-only Profile without forbidden account/stats/goals controls (PF-1, PF-3)', async () => {
    mocks.authProfile = { uid: mocks.user.uid, role: 'student' };
    render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    );

    expect(await screen.findByRole('heading', { name: 'My profile' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'QA Student', exact: true })).toBeInTheDocument();
    expect(screen.getByText('Personal information')).toBeInTheDocument();
    expect(screen.getByText('Contact & private details')).toBeInTheDocument();
    expect(screen.getByText('Achievements')).toBeInTheDocument();
    expect(await screen.findByText('First Steps')).toBeInTheDocument();

    // Forbidden on Student Profile (PF-1, PF-3, Q182 amended)
    expect(screen.queryByText(/Learning goal/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Profile Strength/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Total Homework/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Set up student login/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Teacher Invitation/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit pinned Test Types' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Deactivate Account|Delete Account/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId('student-zalo-status-box')).not.toBeInTheDocument();
  });

  it('edits identity in place and saves ONLY requested identity fields (PF-2)', async () => {
    mocks.authProfile = { uid: mocks.user.uid, role: 'student' };
    render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: /Edit identity/i }));
    const dialog = screen.getByTestId('profile-identity-overlay');
    expect(dialog).toBeInTheDocument();
    expect(screen.queryByLabelText(/Learning goal/i)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('First name'), { target: { value: 'Minh Anh' } });
    fireEvent.change(screen.getByLabelText('Family name'), { target: { value: 'Nguyen' } });
    fireEvent.change(screen.getByLabelText('School (optional)'), { target: { value: 'THCS Nguyen Du' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() =>
      expect(mocks.updateProfile).toHaveBeenCalledWith('google-student', {
        firstName: 'Minh Anh',
        familyName: 'Nguyen',
        school: 'THCS Nguyen Du',
        job: '',
      }),
    );
    expect(mocks.success).toHaveBeenCalledWith('Identity updated.');
    await waitFor(() => expect(screen.queryByTestId('profile-identity-overlay')).not.toBeInTheDocument());
  });

  it('edits contact & private details in place and opens full achievements collection on demand (PF-2, PF-3)', async () => {
    mocks.authProfile = { uid: mocks.user.uid, role: 'student' };
    render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: /Contact & private details/i }));
    expect(screen.getByTestId('profile-contact-overlay')).toBeInTheDocument();
    expect(screen.getByText(/Linked email: qa@example\.test \(read only\)/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Ho Chi Minh City' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() =>
      expect(mocks.updateProfile).toHaveBeenCalledWith('google-student', {
        dateOfBirth: '15/05/2010',
        phone: { countryCode: '+84', number: '912345678' },
        address: {
          street: '123 Paper Lane',
          city: 'Ho Chi Minh City',
          province: 'Hanoi',
          country: 'VN',
        },
      }),
    );
    expect(mocks.success).toHaveBeenCalledWith('Contact & private details updated.');

    fireEvent.click(screen.getByRole('button', { name: /View collection/i }));
    expect(screen.getByTestId('profile-achievements-overlay')).toBeInTheDocument();
    expect(screen.getByText('Perfect Score')).toBeInTheDocument();
    expect(screen.getAllByText(/Earned on/i).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/Course: course-10/i)).toBeInTheDocument();
    expect(screen.getByText(/Module: mod-3/i)).toBeInTheDocument();
  });

  it('shows discard confirmation in avatar editor, removes photoURL cleanly, and aborts upload on decode failure', async () => {
    mocks.authProfile = { uid: mocks.user.uid, role: 'student' };
    mocks.profileData = {
      ...mocks.profileData,
      photoURL: 'https://google.example/old-photo.jpg',
      avatarUrl: null,
    };

    render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: /Edit profile picture/i }));
    expect(screen.getByTestId('profile-avatar-overlay')).toBeInTheDocument();

    // Dirty state -> Cancel reveals visible discard confirmation banner
    fireEvent.click(screen.getByRole('button', { name: 'Remove photo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByTestId('avatar-discard-banner')).toBeInTheDocument();
    expect(screen.getByText('Discard unsaved changes?')).toBeInTheDocument();

    // Keep editing dismisses the discard banner without closing
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByTestId('avatar-discard-banner')).not.toBeInTheDocument();
    expect(screen.getByTestId('profile-avatar-overlay')).toBeInTheDocument();

    // Saving Remove photo persists both avatarUrl: null and photoURL: ''
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() =>
      expect(mocks.updateProfile).toHaveBeenCalledWith('google-student', {
        avatarUrl: null,
        photoURL: '',
      }),
    );

    // Reopen avatar editor and verify decode failure aborts upload instead of uploading raw file
    fireEvent.click(screen.getByRole('button', { name: /Edit profile picture/i }));
    const OriginalFileReader = globalThis.FileReader;
    const OriginalImage = globalThis.Image;
    class MockFileReader {
      onload: ((e: { target: { result: string } }) => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        this.onload?.({ target: { result: 'data:image/png;base64,invalid' } });
      }
    }
    class MockFailingImage {
      onerror: (() => void) | null = null;
      set src(_value: string) {
        this.onerror?.();
      }
    }
    vi.stubGlobal('FileReader', MockFileReader);
    vi.stubGlobal('Image', MockFailingImage);
    try {
      const fileInput = document.getElementById('student-avatar-file') as HTMLInputElement;
      const corruptFile = new File(['not-an-image'], 'corrupt.png', { type: 'image/png' });
      fireEvent.change(fileInput, { target: { files: [corruptFile] } });

      expect(await screen.findByText(/Could not decode image/i)).toBeInTheDocument();
      expect(mocks.uploadAvatar).not.toHaveBeenCalled();
      expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining('Could not decode image'));
    } finally {
      vi.stubGlobal('FileReader', OriginalFileReader);
      vi.stubGlobal('Image', OriginalImage);
    }
  });

  it('distinguishes badge read failures with an inline Retry button from 0 badges earned', async () => {
    mocks.authProfile = { uid: mocks.user.uid, role: 'student' };
    mocks.getStudentBadges.mockRejectedValueOnce(new Error('PERMISSION_DENIED'));

    render(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Could not load achievements right now.')).toBeInTheDocument();
    expect(screen.queryByText(/No milestones earned yet/i)).not.toBeInTheDocument();

    mocks.getStudentBadges.mockResolvedValueOnce([
      { id: 'b1', type: BadgeType.FIRST_TEST, earnedAt: 1700000000000 },
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('First Steps')).toBeInTheDocument();
  });

  it('redirects students opening legacy /profile#external-notifications to /student/settings#external-notifications', async () => {
    mocks.authProfile = { uid: mocks.user.uid, role: 'student' };
    function SettingsProbe() {
      const loc = useLocation();
      return <div data-testid="settings-redirect-probe">{`${loc.pathname}${loc.hash}`}</div>;
    }

    render(
      <MemoryRouter initialEntries={['/profile#external-notifications']}>
        <Routes>
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/student/settings" element={<SettingsProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('settings-redirect-probe')).toHaveTextContent(
      '/student/settings#external-notifications',
    );
  });

  it('auto-opens Notification & alert preferences modal on deep-link and re-opens on repeat notification settings intent', async () => {
    installDialogPolyfill();
    mocks.user.uid = 'teacher-alert-1';
    mocks.authProfile = { uid: 'teacher-alert-1', role: 'teacher' };
    mocks.profileData = {
      uid: 'teacher-alert-1',
      role: 'teacher',
      firstName: 'Lan',
      familyName: 'Nguyen',
      email: 'lan@example.test',
      preferences: {
        notifications: {
          emailResults: true,
          weeklyReport: false,
          teacherAlerts: true,
        },
      },
    };

    function RepeatTriggerHarness() {
      const navigate = useNavigate();
      return (
        <>
          <button
            type="button"
            onClick={() =>
              navigate('/profile', {
                state: { section: 'alert-preferences', focusRequestId: 1002 },
              })
            }
          >
            Repeat notification settings
          </button>
          <ProfilePage />
        </>
      );
    }

    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/profile',
            state: { section: 'alert-preferences', focusRequestId: 1001 },
          },
        ]}
      >
        <RepeatTriggerHarness />
      </MemoryRouter>,
    );

    const alertsDialog = await screen.findByRole('dialog', {
      name: /Notification & alert preferences/i,
    });
    expect(screen.getByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'true');

    // Toggling an alert preference must invalidate the localStorage profile cache to prevent stale reversion
    const weeklySwitch = within(alertsDialog).getByLabelText(/Weekly summary report/i);
    fireEvent.click(weeklySwitch);
    await waitFor(() => {
      expect(mocks.updateProfile).toHaveBeenCalledWith(
        'teacher-alert-1',
        expect.objectContaining({
          preferences: {
            notifications: {
              emailResults: true,
              weeklyReport: true,
              teacherAlerts: true,
            },
          },
        }),
      );
      expect(mocks.clearCache).toHaveBeenCalledWith('profile-teacher-alert-1');
    });

    // Dismissing via Escape restores focus to the Notification & alert preferences menu row
    dismissDialogWithEscape(alertsDialog);
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: /Notification & alert preferences/i }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: /Notification & alert preferences/i })).toHaveFocus();

    // Repeat notification bell settings trigger with a new focusRequestId re-opens the modal
    fireEvent.click(screen.getByRole('button', { name: 'Repeat notification settings' }));
    expect(
      await screen.findByRole('dialog', { name: /Notification & alert preferences/i }),
    ).toBeInTheDocument();
  });
});
