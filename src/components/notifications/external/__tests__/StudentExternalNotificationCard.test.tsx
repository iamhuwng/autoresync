import { it, expect, vi, beforeEach } from 'vitest';
import { act, render, renderHook, screen, waitFor, fireEvent } from '@testing-library/react';
import { externalNotificationClient } from '@/services/externalNotifications';
import { toast } from '@/components/modern/ToastNotification';
import { StudentExternalNotificationCard } from '../StudentExternalNotificationCard';
import { useStudentExternalNotifications } from '../useStudentExternalNotifications';

const mockTrackAction = vi.fn();
const mockUseFeatureTracking = vi.fn<(...args: unknown[]) => { trackAction: typeof mockTrackAction }>(
  () => ({ trackAction: mockTrackAction }),
);

vi.mock('@/hooks/useFeatureTracking', () => ({
  useFeatureTracking: (...args: unknown[]) => mockUseFeatureTracking(...args),
}));

beforeEach(() => {
  vi.restoreAllMocks();
  mockTrackAction.mockReset();
  mockUseFeatureTracking.mockClear();
});

it('renders nothing and makes zero requests when feature flag is OFF', () => {
  vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(false);
  const connSpy = vi.spyOn(externalNotificationClient, 'getConnectionResult');
  const prefSpy = vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult');

  const { container } = render(<StudentExternalNotificationCard studentId="stu-1" />);
  expect(container.firstChild).toBeNull();
  expect(connSpy).not.toHaveBeenCalled();
  expect(prefSpy).not.toHaveBeenCalled();
});

it('requires explicit consent checkbox before confirming private Zalo connection', async () => {
  vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
  vi.spyOn(externalNotificationClient, 'getConnectionResult').mockResolvedValue({
    status: 'empty',
  });
  vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult').mockResolvedValue({ status: 'empty' });
  const upsertSpy = vi.spyOn(externalNotificationClient, 'upsertConnection');

  render(<StudentExternalNotificationCard studentId="stu-1" />);
  await screen.findByTestId('student-zalo-status-box');

  // Verify no duplicate page view is fired and feature tracks under studentSettings
  expect(mockUseFeatureTracking).toHaveBeenCalledWith('studentSettings', { trackPageView: false });

  fireEvent.change(screen.getByLabelText(/Private Zalo chat ID/i), {
    target: { value: 'zalo-stu-1' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm private Zalo' }));

  expect(screen.getByRole('alert')).toHaveTextContent(/confirm your consent checkbox/i);
  expect(upsertSpy).not.toHaveBeenCalled();
});

it('confirms private Zalo with consent, surfaces PILOT_DESTINATION_DENIED, and disconnects cleanly', async () => {
  vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
  vi.spyOn(externalNotificationClient, 'getConnectionResult').mockResolvedValue({
    status: 'empty',
  });
  vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult').mockResolvedValue({ status: 'empty' });
  const toastErrorSpy = vi.spyOn(toast, 'error').mockReturnValue('err-1');
  const toastSuccessSpy = vi.spyOn(toast, 'success').mockReturnValue('ok-1');

  const upsertSpy = vi
    .spyOn(externalNotificationClient, 'upsertConnection')
    .mockResolvedValueOnce({
      ok: false,
      code: 'PILOT_DESTINATION_DENIED',
      error: 'The student Zalo destination is not on the pilot allowlist.',
    })
    .mockResolvedValueOnce({
      ok: true,
      connection: {
        status: 'verified',
        destinationId: 'zalo-stu-1',
        confirmedByStudentAt: Date.now(),
      },
    })
    .mockResolvedValueOnce({
      ok: true,
      connection: {
        status: 'revoked',
      },
    });

  render(<StudentExternalNotificationCard studentId="stu-1" />);
  await screen.findByTestId('student-zalo-status-box');

  fireEvent.change(screen.getByLabelText(/Private Zalo chat ID/i), {
    target: { value: 'zalo-unlisted' },
  });
  fireEvent.click(screen.getByLabelText(/I confirm this private Zalo chat belongs to me/i));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm private Zalo' }));

  expect(await screen.findByRole('alert')).toHaveTextContent(/pilot allowlist/i);
  expect(toastErrorSpy).toHaveBeenCalled();

  // Retry with allowlisted destination
  fireEvent.change(screen.getByLabelText(/Private Zalo chat ID/i), {
    target: { value: 'zalo-stu-1' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm private Zalo' }));

  await waitFor(() => {
    expect(screen.getByTestId('student-zalo-status-badge')).toHaveTextContent('Verified');
  });
  expect(upsertSpy).toHaveBeenCalledWith(
    expect.objectContaining({
      targetKind: 'student',
      studentId: 'stu-1',
      destinationId: 'zalo-stu-1',
      status: 'verified',
      confirmedByStudentAt: expect.any(Number),
    }),
  );
  expect(toastSuccessSpy).toHaveBeenCalledWith(
    expect.stringContaining('Confirmed your private Zalo'),
  );

  // Inline two-step disconnect
  fireEvent.click(screen.getByRole('button', { name: 'Disconnect Zalo' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm disconnect' }));

  await waitFor(() => {
    expect(screen.getByTestId('student-zalo-status-badge')).toHaveTextContent('Disconnected');
  });
  expect(upsertSpy).toHaveBeenLastCalledWith({
    targetKind: 'student',
    studentId: 'stu-1',
    status: 'revoked',
  });
});

it('saves Zalo opt-out, email opt-out, and mute preferences', async () => {
  vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
  vi.spyOn(externalNotificationClient, 'getConnectionResult').mockResolvedValue({
    status: 'empty',
  });
  vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult').mockResolvedValue({
    status: 'ok',
    data: { zaloOptOut: false, emailOptOut: false },
  });
  const toastSuccessSpy = vi.spyOn(toast, 'success').mockReturnValue('ok-prefs');
  const savePrefSpy = vi
    .spyOn(externalNotificationClient, 'saveStudentPreference')
    .mockImplementation(async (pref) => ({ ok: true, preference: pref }));

  render(<StudentExternalNotificationCard studentId="stu-1" />);
  await screen.findByTestId('student-zalo-status-box');

  fireEvent.click(screen.getByLabelText(/Opt out of private Zalo notifications/i));
  fireEvent.click(screen.getByLabelText(/Opt out of email fallback notifications/i));
  fireEvent.click(screen.getByLabelText(/Mute all external notifications/i));
  fireEvent.click(screen.getByRole('button', { name: 'Save notification preferences' }));

  await waitFor(() => {
    expect(savePrefSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        zaloOptOut: true,
        emailOptOut: true,
        mutedUntil: expect.any(Number),
      }),
      'stu-1',
    );
  });
  expect(toastSuccessSpy).toHaveBeenCalledWith(
    expect.stringContaining('Saved your external notification preferences'),
  );
  expect(mockTrackAction).toHaveBeenCalledWith('studentExternalNotificationSavePreferences', {
    zaloOptOut: true,
    emailOptOut: true,
    muted: true,
  });
});

it('renders load error with retry button distinctly', async () => {
  vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
  const connSpy = vi
    .spyOn(externalNotificationClient, 'getConnectionResult')
    .mockResolvedValueOnce({ status: 'offline', error: 'Worker offline.' })
    .mockResolvedValueOnce({ status: 'empty' });
  vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult').mockResolvedValue({ status: 'empty' });

  render(<StudentExternalNotificationCard studentId="stu-1" />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Worker offline.');

  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByTestId('student-zalo-status-box');
  expect(connSpy).toHaveBeenCalledTimes(2);
});

it.each(['denied', 'offline', 'error'] as const)('blocks editing when just the preferences read is %s', async (status) => {
  vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
  vi.spyOn(externalNotificationClient, 'getConnectionResult').mockResolvedValue({ status: 'empty' });
  vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult')
    .mockResolvedValueOnce({ status, error: 'Preferences could not be read.' })
    .mockResolvedValueOnce({ status: 'ok', data: { emailOptOut: true } });

  render(<StudentExternalNotificationCard studentId="stu-1" />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Preferences could not be read.');
  expect(screen.queryByRole('button', { name: 'Save notification preferences' })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByLabelText(/Opt out of email fallback notifications/i)).toBeChecked();
});

it('preserves a timed mute, deduplicates saves and ignores old-account completions', async () => {
  const mutedUntil = Date.now() + 60_000;
  vi.spyOn(externalNotificationClient, 'getConnectionResult').mockResolvedValue({ status: 'empty' });
  vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult').mockImplementation(async (studentId) =>
    studentId === 'stu-1' ? { status: 'ok', data: { mutedUntil } } : { status: 'empty' });
  const success = vi.spyOn(toast, 'success');
  type SaveResult = Awaited<ReturnType<typeof externalNotificationClient.saveStudentPreference>>;
  let resolvePending!: (result: SaveResult) => void;
  const pending = new Promise<SaveResult>((resolve) => { resolvePending = resolve; });
  const save = vi.spyOn(externalNotificationClient, 'saveStudentPreference').mockReturnValueOnce(pending);
  const { result, rerender } = renderHook(({ studentId }) => useStudentExternalNotifications(studentId), {
    initialProps: { studentId: 'stu-1' },
  });
  await waitFor(() => expect(result.current.prefs.muted).toBe(true));
  const draft = { ...result.current.prefs, emailOptOut: true };
  act(() => {
    void result.current.savePreferences(draft);
    void result.current.savePreferences(draft);
  });
  expect(save).toHaveBeenCalledExactlyOnceWith({ zaloOptOut: false, emailOptOut: true, mutedUntil }, 'stu-1');

  rerender({ studentId: 'stu-2' });
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => resolvePending({ ok: true, preference: { emailOptOut: true, mutedUntil } }));
  expect(result.current.prefs).toEqual({ zaloOptOut: false, emailOptOut: false, muted: false });
  expect(success).not.toHaveBeenCalled();
});

it('focuses the linked card and offers disconnect for a timed-out connection', async () => {
  vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
  vi.spyOn(externalNotificationClient, 'getConnectionResult').mockResolvedValue({
    status: 'ok', data: { status: 'verified', destinationId: 'zalo-stu-1', expiresAt: Date.now() - 1 },
  });
  vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult').mockResolvedValue({ status: 'empty' });
  const previousUrl = window.location.href;
  window.history.replaceState(null, '', '/student/settings#external-notifications');
  try {
    render(<StudentExternalNotificationCard studentId="stu-1" />);
    expect(screen.getByTestId('student-external-notification-card')).toHaveFocus();
    expect(await screen.findByTestId('student-zalo-status-badge')).toHaveTextContent('Expired');
    expect(screen.getByRole('button', { name: 'Disconnect Zalo' })).toBeEnabled();
  } finally {
    window.history.replaceState(null, '', previousUrl);
  }
});
