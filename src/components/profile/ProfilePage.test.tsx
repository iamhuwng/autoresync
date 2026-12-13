import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProfilePage } from './ProfilePage';
import { BadgeType } from '@/types/badge.types';

const originalDialogClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');

const mocks = vi.hoisted(() => ({
  user: {
    uid: 'google-student',
    providerData: [{ providerId: 'google.com' }],
    getIdToken: vi.fn(async () => 'fixture-id-token'),
  },
  authProfile: undefined as { uid: string; role: string } | undefined,
  track: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  updateProfile: vi.fn(async () => undefined),
  savePins: vi.fn(async (_teacherId: string, pinnedTestTypeIds: string[]) => ({ pinnedTestTypeIds })),
  uploadAvatar: vi.fn(async () => ({ url: 'https://cdn.example/avatar.png' })),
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
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: mocks.user,
    profile: mocks.authProfile,
    studentId: 'STU-ASSIGNED',
    logout: vi.fn(),
  }),
}));
vi.mock('@/hooks/useNavigation', () => ({ useNavigation: () => ({ navigateTo: vi.fn() }) }));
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
  getProfile: async () => mocks.profileData,
  updateProfile: (...args: unknown[]) => mocks.updateProfile(...args),
}));
vi.mock('@/services/badgeService', () => ({
  getStudentBadges: (...args: unknown[]) => mocks.getStudentBadges(...args),
}));
vi.mock('@/services/r2Storage', () => ({
  default: { uploadAvatar: (...args: unknown[]) => mocks.uploadAvatar(...args) },
}));
vi.mock('@/services/accountDeletionService', () => ({
  hasPendingDeletion: async () => false,
  getDaysUntilDeletion: vi.fn(),
  requestDeletion: vi.fn(),
  cancelDeletion: vi.fn(),
}));
vi.mock('@/utils/errorHandling', () => ({
  fetchWithCache: mocks.fetchProfile,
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
  TeacherHeader: ({ pageTitle }: { pageTitle: string }) => (
    <header data-testid="teacher-header">{pageTitle}</header>
  ),
}));
vi.mock('./ProfileCompletionForm', () => ({ ProfileCompletionForm: () => null }));

describe('ProfilePage (PRD 0064 Phase 5.1 & Teacher Isolation)', () => {
  afterEach(() => {
    cleanup();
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
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    if (originalDialogClose) {
      Object.defineProperty(HTMLDialogElement.prototype, 'close', originalDialogClose);
    } else {
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
    }
  });

  it('only opens the QA panel for the current eligible teacher profile and loads connections on demand', async () => {
    HTMLDialogElement.prototype.close = vi.fn();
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
    expect(screen.queryByRole('tab', { name: 'External audio storage' })).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();

    mocks.authProfile = { uid: mocks.user.uid, role: 'teacher' };
    root.rerender(
      <MemoryRouter>
        <ProfilePage />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('profile-teacher-shell')).toBeInTheDocument();
    expect(screen.queryByText(/Active Scholar|Total Homework/i)).not.toBeInTheDocument();
    const storageTab = screen.getByRole('tab', { name: 'External audio storage' });
    expect(storageTab).toHaveAttribute('aria-selected', 'false');
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(storageTab);
    expect(await screen.findByText(/No Backblaze B2 account connected/i)).toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(1);
    expect(mocks.track).toHaveBeenCalledWith('externalAudioOpen');
  });

  it('opens the dedicated External audio storage tab directly when navigated with router state', async () => {
    HTMLDialogElement.prototype.close = vi.fn();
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
    render(
      <MemoryRouter initialEntries={[{ pathname: '/profile', state: { section: 'external-audio' } }]}>
        <ProfilePage />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('profile-teacher-shell')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'External audio storage' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(await screen.findByRole('button', { name: 'Add B2 account' })).toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('edits and saves the signed-in teacher’s Materials pins from Profile', async () => {
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute('open');
    };
    mocks.authProfile = { uid: mocks.user.uid, role: 'teacher' };
    render(<MemoryRouter><ProfilePage /></MemoryRouter>);

    fireEvent.click(await screen.findByRole('button', { name: 'Edit pinned Test Types' }));
    expect(await screen.findByRole('dialog', { name: 'Test Type preferences' })).toBeInTheDocument();
    expect(mocks.track).toHaveBeenCalledWith('openTestTypePreferences', { source: 'teacher_profile' });
    const save = screen.getByRole('button', { name: 'Save preferences' });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await waitFor(() => expect(mocks.savePins).toHaveBeenCalledWith(
      mocks.user.uid, ['ielts', 'toeic', 'toefl', 'thcs'], { uid: mocks.user.uid, role: 'teacher' },
      expect.objectContaining({ preferenceRepository: expect.any(Object) }),
    ));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Test Type preferences' })).not.toBeInTheDocument());
    expect(mocks.success).toHaveBeenCalledWith('Saved Test Type preferences.');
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
});
