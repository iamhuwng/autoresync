import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, renderHook, screen, waitFor, fireEvent, within } from '@testing-library/react';
import {
  externalNotificationClient,
  type ClientStudentTeacherLink,
} from '@/services/externalNotifications';
import { toast } from '@/components/modern/ToastNotification';
import { StudentExternalNotificationCard } from '../StudentExternalNotificationCard';
import { useStudentExternalNotifications } from '../useStudentExternalNotifications';

const mockTrackAction = vi.fn();
const mockUseFeatureTracking = vi.fn<(...args: unknown[]) => { trackAction: typeof mockTrackAction }>(
  () => ({ trackAction: mockTrackAction }),
);
const mockWriteText = vi.fn<(text: string) => Promise<boolean>>(async () => true);

vi.mock('@/hooks/useFeatureTracking', () => ({
  useFeatureTracking: (...args: unknown[]) => mockUseFeatureTracking(...args),
}));

vi.mock('@/core/platform/hooks/useClipboard', () => ({
  useClipboard: () => ({ writeText: mockWriteText }),
}));

beforeEach(() => {
  vi.restoreAllMocks();
  mockTrackAction.mockReset();
  mockUseFeatureTracking.mockClear();
  mockWriteText.mockReset();
  mockWriteText.mockResolvedValue(true);
});

afterEach(() => {
  vi.useRealTimers();
});

const ENROLLED_BOT_TEACHER: ClientStudentTeacherLink = {
  teacherId: 'teacher-1',
  teacherDisplayName: 'Ms. Lan',
  classNames: ['10A', '10B'],
  currentlyEnrolled: true,
  teacherBotConnectionId: 'bot-1',
  botDisplayName: 'Ms. Lan Study Bot',
  botLink: 'https://zalo.me/mslanbot',
  botConnected: true,
  status: 'unlinked',
};

const NO_BOT_TEACHER: ClientStudentTeacherLink = {
  teacherId: 'teacher-2',
  teacherDisplayName: 'Mr. Minh',
  classNames: ['11C'],
  currentlyEnrolled: true,
  botConnected: false,
  status: 'unlinked',
};

const FORMER_VERIFIED_TEACHER: ClientStudentTeacherLink = {
  teacherId: 'teacher-3',
  teacherDisplayName: 'Ms. Hoa',
  classNames: ['9A'],
  currentlyEnrolled: false,
  teacherBotConnectionId: 'bot-3',
  botDisplayName: 'Ms. Hoa Bot',
  botConnected: true,
  status: 'verified',
  confirmedByStudentAt: Date.now() - 86_400_000,
};

it('renders nothing and makes zero requests when feature flag is OFF', () => {
  vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(false);
  const linksSpy = vi.spyOn(externalNotificationClient, 'listStudentTeacherLinks');
  const prefSpy = vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult');

  const { container } = render(<StudentExternalNotificationCard studentId="stu-1" />);
  expect(container.firstChild).toBeNull();
  expect(linksSpy).not.toHaveBeenCalled();
  expect(prefSpy).not.toHaveBeenCalled();
});

it('renders empty state when student has no teacher links and exposes zero raw chat ID inputs', async () => {
  vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
  vi.spyOn(externalNotificationClient, 'listStudentTeacherLinks').mockResolvedValue({ status: 'empty' });
  vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult').mockResolvedValue({ status: 'empty' });

  render(<StudentExternalNotificationCard studentId="stu-1" />);
  expect(await screen.findByTestId('student-teacher-links-empty')).toHaveTextContent(
    /Once you join a class whose teacher has enabled Zalo notifications/i,
  );
  expect(mockUseFeatureTracking).toHaveBeenCalledWith('profile', { trackPageView: false });
  expect(screen.queryByLabelText(/Private Zalo chat ID/i)).toBeNull();
  expect(screen.queryByPlaceholderText(/zalo-user/i)).toBeNull();
});

it('renders multi-teacher rows (enrolled with bot, no bot, former verified) and allows disconnecting a former teacher', async () => {
  vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
  vi.spyOn(externalNotificationClient, 'listStudentTeacherLinks').mockResolvedValue({
    status: 'ok',
    data: [ENROLLED_BOT_TEACHER, NO_BOT_TEACHER, FORMER_VERIFIED_TEACHER],
  });
  vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult').mockResolvedValue({ status: 'empty' });
  const toastSuccessSpy = vi.spyOn(toast, 'success').mockReturnValue('ok-disc');
  const disconnectSpy = vi.spyOn(externalNotificationClient, 'disconnectConnection').mockResolvedValue({
    ok: true,
    connection: { status: 'revoked', teacherBotConnectionId: 'bot-3' },
  });

  render(<StudentExternalNotificationCard studentId="stu-1" />);
  const row1 = await screen.findByTestId('student-teacher-link-row-teacher-1');
  const row2 = screen.getByTestId('student-teacher-link-row-teacher-2');
  const row3 = screen.getByTestId('student-teacher-link-row-teacher-3');

  // Enrolled teacher with active bot & multiple classes
  expect(row1).toHaveTextContent('Ms. Lan');
  expect(row1).toHaveTextContent('Classes: 10A, 10B');
  expect(row1).toHaveTextContent('Zalo Bot: Ms. Lan Study Bot');
  expect(within(row1).getByRole('button', { name: 'Connect Zalo' })).toBeEnabled();

  // Teacher without bot
  expect(row2).toHaveTextContent('Mr. Minh');
  expect(row2).toHaveTextContent(/This teacher has not connected a Zalo Bot yet/i);
  expect(within(row2).queryByRole('button', { name: /^(Connect|Relink) Zalo$/i })).toBeNull();

  // Former teacher with verified link: Past enrollment badge, no link flow, still disconnectable
  expect(row3).toHaveTextContent('Ms. Hoa');
  expect(row3).toHaveTextContent('Past enrollment');
  expect(within(row3).getByTestId('student-teacher-status-teacher-3')).toHaveTextContent('Verified');
  expect(within(row3).queryByRole('button', { name: /^(Connect|Relink) Zalo$/i })).toBeNull();

  // Inline two-step disconnect on former teacher
  fireEvent.click(within(row3).getByRole('button', { name: 'Disconnect Zalo' }));
  fireEvent.click(within(row3).getByRole('button', { name: 'Confirm disconnect' }));

  await waitFor(() => {
    expect(within(row3).getByTestId('student-teacher-status-teacher-3')).toHaveTextContent('Disconnected');
  });
  expect(disconnectSpy).toHaveBeenCalledWith({
    targetKind: 'student',
    studentId: 'stu-1',
    teacherBotConnectionId: 'bot-3',
    status: 'revoked',
  });
  expect(toastSuccessSpy).toHaveBeenCalledWith(expect.stringContaining('Ms. Hoa'));
  expect(mockTrackAction).toHaveBeenCalledWith('studentExternalNotificationRevoke', {
    teacherBotConnectionId: 'bot-3',
  });
});

it('completes full 2-step DM linking flow: issue, copy, safe https link, poll -> awaiting_confirmation -> single-click consent confirm', async () => {
  vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
  vi.spyOn(externalNotificationClient, 'listStudentTeacherLinks').mockResolvedValue({
    status: 'ok',
    data: [ENROLLED_BOT_TEACHER],
  });
  vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult').mockResolvedValue({ status: 'empty' });
  const toastSuccessSpy = vi.spyOn(toast, 'success').mockReturnValue('ok-link');

  const now = Date.now();
  const issueSpy = vi.spyOn(externalNotificationClient, 'issueLinkCode').mockResolvedValue({
    ok: true,
    codeSessionId: 'sess-dm-1',
    displayCode: 'HT-ABCD-EFGH-JKLM',
    expiresAt: now + 600_000,
    botDisplayName: 'Ms. Lan Study Bot',
    botLink: 'https://zalo.me/mslanbot',
    targetType: 'student_dm',
    targetId: 'stu-1',
    teacherBotConnectionId: 'bot-1',
  });

  const getSessionSpy = vi
    .spyOn(externalNotificationClient, 'getLinkCodeSession')
    .mockResolvedValueOnce({
      status: 'ok',
      data: {
        codeSessionId: 'sess-dm-1',
        targetType: 'student_dm',
        targetId: 'stu-1',
        teacherBotConnectionId: 'bot-1',
        status: 'awaiting_confirmation',
        expiresAt: now + 590_000,
        botDisplayName: 'Ms. Lan Study Bot',
        botLink: 'https://zalo.me/mslanbot',
        capturedAt: now - 5_000,
        receiptSentAt: now - 4_000,
        candidateLabel: 'Private chat from Minh Anh',
      },
    });

  const confirmSpy = vi.spyOn(externalNotificationClient, 'confirmLinkCodeSession').mockResolvedValue({
    ok: true,
    session: {
      codeSessionId: 'sess-dm-1',
      targetType: 'student_dm',
      targetId: 'stu-1',
      teacherBotConnectionId: 'bot-1',
      status: 'confirmed',
      expiresAt: now + 590_000,
      botDisplayName: 'Ms. Lan Study Bot',
      confirmedAt: now,
    },
    connection: {
      status: 'verified',
      teacherBotConnectionId: 'bot-1',
      confirmedByStudentAt: now,
    },
  });

  render(<StudentExternalNotificationCard studentId="stu-1" />);
  const row = await screen.findByTestId('student-teacher-link-row-teacher-1');

  // Step 1: Issue code
  fireEvent.click(within(row).getByRole('button', { name: 'Connect Zalo' }));
  expect(await within(row).findByTestId('student-dm-code-teacher-1')).toHaveTextContent('HT-ABCD-EFGH-JKLM');
  expect(issueSpy).toHaveBeenCalledWith({ targetType: 'student_dm', teacherId: 'teacher-1' });

  // Safe https:// bot link rendered
  const botLink = within(row).getByTestId('student-dm-bot-link-teacher-1');
  expect(botLink).toHaveAttribute('href', 'https://zalo.me/mslanbot');
  expect(botLink).toHaveAttribute('target', '_blank');
  expect(botLink).toHaveAttribute('rel', 'noopener noreferrer');

  // Copy code
  fireEvent.click(within(row).getByRole('button', { name: 'Copy code' }));
  await waitFor(() => expect(mockWriteText).toHaveBeenCalledWith('HT-ABCD-EFGH-JKLM'));
  expect(toastSuccessSpy).toHaveBeenCalledWith('Copied Zalo link code.');

  // Step 2: Check now -> transitions to awaiting_confirmation
  fireEvent.click(within(row).getByRole('button', { name: 'Check now' }));
  const receipt = await within(row).findByTestId('student-dm-receipt-teacher-1');
  expect(getSessionSpy).toHaveBeenCalledWith('sess-dm-1');
  expect(receipt).toHaveTextContent('Private chat from Minh Anh');
  expect(receipt).toHaveTextContent(/Receipt sent:/i);
  expect(receipt).toHaveTextContent(
    /By turning this on, you confirm this private Zalo chat belongs to you and consent to receiving private notifications from this teacher here/i,
  );

  // Step 3: Single primary consent confirmation button
  fireEvent.click(within(row).getByRole('button', { name: 'Turn on private Zalo notifications' }));
  await waitFor(() => {
    expect(within(row).getByTestId('student-teacher-status-teacher-1')).toHaveTextContent('Verified');
  });
  expect(confirmSpy).toHaveBeenCalledWith('sess-dm-1');
  expect(toastSuccessSpy).toHaveBeenCalledWith(expect.stringContaining('Ms. Lan'));
  expect(within(row).getByRole('button', { name: 'Disconnect Zalo' })).toBeEnabled();
  // Ensure no raw destinationId is rendered
  expect(row.textContent).not.toContain('destinationId');
});

it('blocks unsafe non-https botLink URLs and handles polling cancelled/superseded cleanly without locking buttons', async () => {
  vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
  vi.spyOn(externalNotificationClient, 'listStudentTeacherLinks').mockResolvedValue({
    status: 'ok',
    data: [{ ...ENROLLED_BOT_TEACHER, botLink: 'javascript:alert(1)' }],
  });
  vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult').mockResolvedValue({ status: 'empty' });

  const now = Date.now();
  vi.spyOn(externalNotificationClient, 'issueLinkCode').mockResolvedValue({
    ok: true,
    codeSessionId: 'sess-cancel-1',
    displayCode: 'HT-1111-2222-3333',
    expiresAt: now + 600_000,
    botDisplayName: 'Ms. Lan Study Bot',
    botLink: 'javascript:alert(1)',
    targetType: 'student_dm',
    targetId: 'stu-1',
    teacherBotConnectionId: 'bot-1',
  });
  vi.spyOn(externalNotificationClient, 'getLinkCodeSession').mockResolvedValue({
    status: 'ok',
    data: {
      codeSessionId: 'sess-cancel-1',
      targetType: 'student_dm',
      targetId: 'stu-1',
      teacherBotConnectionId: 'bot-1',
      status: 'cancelled',
      expiresAt: now + 590_000,
      botDisplayName: 'Ms. Lan Study Bot',
    },
  });

  render(<StudentExternalNotificationCard studentId="stu-1" />);
  const row = await screen.findByTestId('student-teacher-link-row-teacher-1');

  fireEvent.click(within(row).getByRole('button', { name: 'Connect Zalo' }));
  await within(row).findByTestId('student-dm-pending-teacher-1');
  expect(within(row).queryByTestId('student-dm-bot-link-teacher-1')).toBeNull();

  // Superseded / cancelled session returned on check -> resets cleanly to idle and unlocks Connect button
  fireEvent.click(within(row).getByRole('button', { name: 'Check now' }));
  const connectBtn = await within(row).findByRole('button', { name: 'Connect Zalo' });
  expect(connectBtn).toBeEnabled();
});

it('handles expired code regeneration and TEACHER_BOT_REQUIRED cleanly back to idle with inline alert', async () => {
  vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
  vi.spyOn(externalNotificationClient, 'listStudentTeacherLinks').mockResolvedValue({
    status: 'ok',
    data: [{ ...ENROLLED_BOT_TEACHER, status: 'expired' }],
  });
  vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult').mockResolvedValue({ status: 'empty' });
  const toastErrorSpy = vi.spyOn(toast, 'error').mockReturnValue('err-bot');

  const now = Date.now();
  vi.spyOn(externalNotificationClient, 'issueLinkCode')
    .mockResolvedValueOnce({
      ok: true,
      codeSessionId: 'sess-exp-1',
      displayCode: 'HT-9999-8888-7777',
      expiresAt: now + 600_000,
      botDisplayName: 'Ms. Lan Study Bot',
      targetType: 'student_dm',
      targetId: 'stu-1',
      teacherBotConnectionId: 'bot-1',
    })
    .mockResolvedValueOnce({
      ok: false,
      code: 'TEACHER_BOT_REQUIRED',
      error: 'This teacher disconnected their Zalo Bot.',
    });

  vi.spyOn(externalNotificationClient, 'getLinkCodeSession').mockResolvedValueOnce({
    status: 'ok',
    data: {
      codeSessionId: 'sess-exp-1',
      targetType: 'student_dm',
      targetId: 'stu-1',
      teacherBotConnectionId: 'bot-1',
      status: 'expired',
      expiresAt: now - 1000,
      botDisplayName: 'Ms. Lan Study Bot',
    },
  });

  render(<StudentExternalNotificationCard studentId="stu-1" />);
  const row = await screen.findByTestId('student-teacher-link-row-teacher-1');

  // Expired initial status shows Relink Zalo + Disconnect Zalo
  expect(within(row).getByTestId('student-teacher-status-teacher-1')).toHaveTextContent('Expired');
  expect(within(row).getByRole('button', { name: 'Disconnect Zalo' })).toBeEnabled();
  fireEvent.click(within(row).getByRole('button', { name: 'Relink Zalo' }));
  await within(row).findByTestId('student-dm-pending-teacher-1');

  // Session expires -> shows expired box with Generate new code
  fireEvent.click(within(row).getByRole('button', { name: 'Check now' }));
  await within(row).findByTestId('student-dm-expired-teacher-1');

  // Regenerating when teacher disconnected bot -> returns to idle with inline alert
  fireEvent.click(within(row).getByRole('button', { name: 'Generate new code' }));
  expect(await within(row).findByRole('alert')).toHaveTextContent('This teacher disconnected their Zalo Bot.');
  expect(within(row).getByRole('button', { name: 'Relink Zalo' })).toBeEnabled();
  expect(toastErrorSpy).toHaveBeenCalledWith('This teacher disconnected their Zalo Bot.');
});

it('announces successful cancellation even when a poll tick falls during the request', async () => {
  vi.useFakeTimers();
  vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
  vi.spyOn(externalNotificationClient, 'listStudentTeacherLinks').mockResolvedValue({
    status: 'ok',
    data: [ENROLLED_BOT_TEACHER],
  });
  vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult').mockResolvedValue({ status: 'empty' });
  const toastInfoSpy = vi.spyOn(toast, 'info').mockReturnValue('info-cancel');

  const now = Date.now();
  vi.spyOn(externalNotificationClient, 'issueLinkCode').mockResolvedValue({
    ok: true,
    codeSessionId: 'sess-explicit-cancel',
    displayCode: 'HT-AAAA-BBBB-CCCC',
    expiresAt: now + 600_000,
    botDisplayName: 'Ms. Lan Study Bot',
    targetType: 'student_dm',
    targetId: 'stu-1',
    teacherBotConnectionId: 'bot-1',
  });
  const session = {
    codeSessionId: 'sess-explicit-cancel',
    targetType: 'student_dm',
    targetId: 'stu-1',
    teacherBotConnectionId: 'bot-1',
    status: 'cancelled',
    expiresAt: now + 600_000,
    botDisplayName: 'Ms. Lan Study Bot',
  } as const;
  const pollSpy = vi.spyOn(externalNotificationClient, 'getLinkCodeSession')
    .mockResolvedValue({ status: 'ok', data: session });
  let finishCancel!: () => void;
  const cancelSpy = vi.spyOn(externalNotificationClient, 'cancelLinkCodeSession').mockImplementation(
    () => new Promise((resolve) => {
      finishCancel = () => resolve({ ok: true, session });
    }),
  );

  await act(async () => {
    render(<StudentExternalNotificationCard studentId="stu-1" />);
  });
  const row = screen.getByTestId('student-teacher-link-row-teacher-1');
  await act(async () => { fireEvent.click(within(row).getByRole('button', { name: 'Connect Zalo' })); });
  fireEvent.click(within(row).getByRole('button', { name: 'Cancel' }));
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(pollSpy).not.toHaveBeenCalled();
  expect(within(row).getByRole('button', { name: 'Cancelling...' })).toBeDisabled();

  await act(async () => finishCancel());
  expect(within(row).getByRole('button', { name: 'Connect Zalo' })).toBeEnabled();
  expect(cancelSpy).toHaveBeenCalledWith('sess-explicit-cancel');
  expect(toastInfoSpy).toHaveBeenCalledWith('Cancelled Zalo link code.');
});

it('saves Zalo opt-out, email opt-out, and mute preferences', async () => {
  vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
  vi.spyOn(externalNotificationClient, 'listStudentTeacherLinks').mockResolvedValue({ status: 'empty' });
  vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult').mockResolvedValue({
    status: 'ok',
    data: { zaloOptOut: false, emailOptOut: false },
  });
  const toastSuccessSpy = vi.spyOn(toast, 'success').mockReturnValue('ok-prefs');
  const savePrefSpy = vi
    .spyOn(externalNotificationClient, 'saveStudentPreference')
    .mockImplementation(async (pref) => ({ ok: true, preference: pref }));

  render(<StudentExternalNotificationCard studentId="stu-1" />);
  await screen.findByTestId('student-teacher-links-section');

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

it('keeps preferences editable and retries only links after a link lookup failure', async () => {
  vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
  const linksSpy = vi
    .spyOn(externalNotificationClient, 'listStudentTeacherLinks')
    .mockResolvedValueOnce({ status: 'offline', error: 'Worker offline.' })
    .mockResolvedValueOnce({ status: 'empty' });
  const preferences = vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult')
    .mockResolvedValue({ status: 'ok', data: { emailOptOut: true } });
  const save = vi.spyOn(externalNotificationClient, 'saveStudentPreference')
    .mockImplementation(async (preference) => ({ ok: true, preference }));

  render(<StudentExternalNotificationCard studentId="stu-1" />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Worker offline.');
  expect(screen.getByLabelText(/Opt out of email fallback notifications/i)).toBeChecked();
  fireEvent.click(screen.getByLabelText(/Mute all external notifications/i));
  fireEvent.click(screen.getByRole('button', { name: 'Save notification preferences' }));
  await waitFor(() => {
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ emailOptOut: true, mutedUntil: expect.any(Number) }), 'stu-1');
    expect(screen.getByRole('button', { name: 'Save notification preferences' })).toBeEnabled();
  });

  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByTestId('student-teacher-links-section');
  expect(linksSpy).toHaveBeenCalledTimes(2);
  expect(preferences).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText(/Mute all external notifications/i)).toBeChecked();
});

it.each(['denied', 'offline', 'error'] as const)(
  'blocks editing when just the preferences read is %s',
  async (status) => {
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
    const links = vi.spyOn(externalNotificationClient, 'listStudentTeacherLinks')
      .mockResolvedValue({ status: 'ok', data: [ENROLLED_BOT_TEACHER] });
    vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult')
      .mockResolvedValueOnce({ status, error: 'Preferences could not be read.' })
      .mockResolvedValueOnce({ status: 'ok', data: { emailOptOut: true } });

    render(<StudentExternalNotificationCard studentId="stu-1" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Preferences could not be read.');
    expect(screen.queryByRole('button', { name: 'Save notification preferences' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Connect Zalo' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByLabelText(/Opt out of email fallback notifications/i)).toBeChecked();
    expect(links).toHaveBeenCalledTimes(1);
  },
);

it('shows a single card-level access denial and retries both reads when both are denied', async () => {
  vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
  const denied = { status: 'denied', error: 'This account cannot read notification settings.' } as const;
  const links = vi.spyOn(externalNotificationClient, 'listStudentTeacherLinks')
    .mockResolvedValueOnce(denied).mockResolvedValueOnce({ status: 'empty' });
  const preferences = vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult')
    .mockResolvedValueOnce(denied).mockResolvedValueOnce({ status: 'empty' });

  render(<StudentExternalNotificationCard studentId="stu-1" />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Access denied: This account');
  expect(screen.queryByRole('checkbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByTestId('student-teacher-links-section');
  expect(await screen.findByLabelText(/Mute all external notifications/i)).toBeEnabled();
  expect(links).toHaveBeenCalledTimes(2);
  expect(preferences).toHaveBeenCalledTimes(2);
});

it('preserves a timed mute, deduplicates saves and ignores old-account completions', async () => {
  const mutedUntil = Date.now() + 60_000;
  vi.spyOn(externalNotificationClient, 'listStudentTeacherLinks').mockResolvedValue({ status: 'empty' });
  vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult').mockImplementation(async (studentId) =>
    studentId === 'stu-1' ? { status: 'ok', data: { mutedUntil } } : { status: 'empty' },
  );
  const success = vi.spyOn(toast, 'success');
  type SaveResult = Awaited<ReturnType<typeof externalNotificationClient.saveStudentPreference>>;
  let resolvePending!: (result: SaveResult) => void;
  const pending = new Promise<SaveResult>((resolve) => {
    resolvePending = resolve;
  });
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
  await waitFor(() => expect(result.current.preferences.status).toBe('ready'));
  await act(async () => resolvePending({ ok: true, preference: { emailOptOut: true, mutedUntil } }));
  expect(result.current.prefs).toEqual({ zaloOptOut: false, emailOptOut: false, muted: false });
  expect(success).not.toHaveBeenCalled();
});

it('polls automatically every 3 seconds until awaiting_confirmation, then stops polling', async () => {
  vi.useFakeTimers();
  const baseTime = new Date('2026-12-08T12:00:00Z').getTime();
  vi.setSystemTime(baseTime);

  vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
  vi.spyOn(externalNotificationClient, 'listStudentTeacherLinks').mockResolvedValue({
    status: 'ok',
    data: [ENROLLED_BOT_TEACHER],
  });
  vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult').mockResolvedValue({ status: 'empty' });

  vi.spyOn(externalNotificationClient, 'issueLinkCode').mockResolvedValue({
    ok: true,
    codeSessionId: 'sess-poll-1',
    displayCode: 'HT-POLL-1234-5678',
    expiresAt: baseTime + 600_000,
    botDisplayName: 'Ms. Lan Study Bot',
    targetType: 'student_dm',
    targetId: 'stu-1',
    teacherBotConnectionId: 'bot-1',
  });

  const getSessionSpy = vi
    .spyOn(externalNotificationClient, 'getLinkCodeSession')
    .mockResolvedValueOnce({
      status: 'ok',
      data: {
        codeSessionId: 'sess-poll-1',
        targetType: 'student_dm',
        targetId: 'stu-1',
        teacherBotConnectionId: 'bot-1',
        status: 'pending_message',
        expiresAt: baseTime + 600_000,
        botDisplayName: 'Ms. Lan Study Bot',
      },
    })
    .mockResolvedValueOnce({
      status: 'ok',
      data: {
        codeSessionId: 'sess-poll-1',
        targetType: 'student_dm',
        targetId: 'stu-1',
        teacherBotConnectionId: 'bot-1',
        status: 'awaiting_confirmation',
        expiresAt: baseTime + 600_000,
        botDisplayName: 'Ms. Lan Study Bot',
        capturedAt: baseTime + 5_000,
        candidateLabel: 'Private chat from Student A',
      },
    });

  render(<StudentExternalNotificationCard studentId="stu-1" />);
  await act(async () => {
    await Promise.resolve();
  });

  const row = screen.getByTestId('student-teacher-link-row-teacher-1');
  await act(async () => {
    fireEvent.click(within(row).getByRole('button', { name: 'Connect Zalo' }));
    await Promise.resolve();
  });
  expect(within(row).getByTestId('student-dm-pending-teacher-1')).toBeInTheDocument();

  // First 3s poll -> still pending_message
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000);
  });
  expect(getSessionSpy).toHaveBeenCalledTimes(1);
  expect(within(row).getByTestId('student-dm-pending-teacher-1')).toBeInTheDocument();

  // Second 3s poll -> transitions to awaiting_confirmation
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000);
  });
  expect(getSessionSpy).toHaveBeenCalledTimes(2);
  expect(within(row).getByTestId('student-dm-receipt-teacher-1')).toBeInTheDocument();

  // Further timer advances must NOT poll again
  await act(async () => {
    await vi.advanceTimersByTimeAsync(9000);
  });
  expect(getSessionSpy).toHaveBeenCalledTimes(2);
});

it.each([
  ['bot-1', 'https://zalo.me/mslanbot'],
  ['replacement-bot', null],
])('uses a row URL only for a code issued by the same bot (%s)', async (botId, expectedUrl) => {
  vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
  vi.spyOn(externalNotificationClient, 'listStudentTeacherLinks')
    .mockResolvedValue({ status: 'ok', data: [ENROLLED_BOT_TEACHER] });
  vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult').mockResolvedValue({ status: 'empty' });
  vi.spyOn(externalNotificationClient, 'issueLinkCode').mockResolvedValue({
    ok: true,
    codeSessionId: 'sess-no-bot-link',
    displayCode: 'HT-AAAA-BBBB-CCCC',
    expiresAt: Date.now() + 60_000,
    botDisplayName: 'Ms. Lan Study Bot',
    targetType: 'student_dm',
    targetId: 'stu-1',
    teacherBotConnectionId: botId,
  });

  render(<StudentExternalNotificationCard studentId="stu-1" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Connect Zalo' }));
  await screen.findByTestId('student-dm-pending-teacher-1');
  const botLink = screen.queryByRole('link', { name: 'Open in Zalo' });
  expect(botLink?.getAttribute('href') ?? null).toBe(expectedUrl);
});

it('keeps the code expired when a delayed poll reports awaiting confirmation', async () => {
  vi.useFakeTimers();
  const expiresAt = Date.now() + 4000;
  const session = {
    codeSessionId: 'sess-delayed',
    expiresAt,
    botDisplayName: 'Ms. Lan Study Bot',
    targetType: 'student_dm',
    targetId: 'stu-1',
    teacherBotConnectionId: 'bot-1',
  } as const;
  vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
  vi.spyOn(externalNotificationClient, 'listStudentTeacherLinks')
    .mockResolvedValue({ status: 'ok', data: [ENROLLED_BOT_TEACHER] });
  vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult').mockResolvedValue({ status: 'empty' });
  vi.spyOn(externalNotificationClient, 'issueLinkCode')
    .mockResolvedValue({ ...session, ok: true, displayCode: 'HT-AAAA-BBBB-CCCC' });
  let finishPoll!: () => void;
  const pollSpy = vi.spyOn(externalNotificationClient, 'getLinkCodeSession').mockImplementation(
    () => new Promise((resolve) => {
      finishPoll = () => resolve({ status: 'ok', data: { ...session, status: 'awaiting_confirmation' } });
    }),
  );

  await act(async () => { render(<StudentExternalNotificationCard studentId="stu-1" />); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Connect Zalo' })); });
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(pollSpy).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
  expect(screen.getByRole('button', { name: 'Generate new code' })).toBeEnabled();

  await act(async () => finishPoll());
  expect(screen.getByRole('button', { name: 'Generate new code' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Turn on private Zalo notifications' })).toBeNull();
});

it('rejects non-Zalo HTTPS botLink URLs, recovers from lost confirm response, preserves historical bot rows, and never displays raw UIDs', async () => {
  vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
  const now = Date.now();
  const currentBotRow: ClientStudentTeacherLink = {
    teacherId: 'teacher-1',
    teacherDisplayName: 'Ms. Lan',
    classNames: ['10A'],
    currentlyEnrolled: true,
    teacherBotConnectionId: 'bot-new',
    botDisplayName: 'Ms. Lan New Bot',
    botLink: 'https://evil.example/zalo',
    botConnected: true,
    status: 'unlinked',
  };
  const historicalBotRow: ClientStudentTeacherLink = {
    teacherId: 'teacher-1',
    classNames: [],
    currentlyEnrolled: false,
    teacherBotConnectionId: 'bot-old',
    botConnected: false,
    status: 'verified',
    confirmedByStudentAt: now - 10_000,
  };
  vi.spyOn(externalNotificationClient, 'listStudentTeacherLinks').mockResolvedValue({
    status: 'ok',
    data: [currentBotRow, historicalBotRow],
  });
  vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult').mockResolvedValue({ status: 'empty' });
  const disconnectSpy = vi.spyOn(externalNotificationClient, 'disconnectConnection').mockResolvedValue({
    ok: true,
    connection: { status: 'revoked', teacherBotConnectionId: 'bot-old' },
  });

  vi.spyOn(externalNotificationClient, 'issueLinkCode').mockResolvedValue({
    ok: true,
    codeSessionId: 'sess-rec-1',
    displayCode: 'HT-RECV-1234-5678',
    expiresAt: now + 600_000,
    botDisplayName: 'Ms. Lan New Bot',
    botLink: 'https://evil.example/zalo',
    targetType: 'student_dm',
    targetId: 'stu-1',
    teacherBotConnectionId: 'bot-new',
  });
  vi.spyOn(externalNotificationClient, 'getLinkCodeSession')
    .mockResolvedValueOnce({
      status: 'ok',
      data: {
        codeSessionId: 'sess-rec-1',
        targetType: 'student_dm',
        targetId: 'stu-1',
        teacherBotConnectionId: 'bot-new',
        status: 'awaiting_confirmation',
        expiresAt: now + 590_000,
        botDisplayName: 'Ms. Lan New Bot',
        capturedAt: now - 2000,
      },
    })
    .mockResolvedValueOnce({
      status: 'ok',
      data: {
        codeSessionId: 'sess-rec-1',
        targetType: 'student_dm',
        targetId: 'stu-1',
        teacherBotConnectionId: 'bot-new',
        status: 'confirmed',
        expiresAt: now + 590_000,
        botDisplayName: 'Ms. Lan New Bot',
        confirmedAt: now,
      },
    });
  vi.spyOn(externalNotificationClient, 'confirmLinkCodeSession').mockRejectedValueOnce(new Error('Network timeout'));

  render(<StudentExternalNotificationCard studentId="stu-1" />);
  const rows = await screen.findAllByTestId('student-teacher-link-row-teacher-1');
  expect(rows).toHaveLength(2);
  const newRow = rows[0]!;
  const oldRow = rows[1]!;

  // Historical row without teacherDisplayName/botDisplayName uses human fallback, never raw UID
  expect(oldRow).toHaveTextContent('Former teacher');
  expect(oldRow.textContent).not.toContain('teacher-1');

  // Issue code on new bot row -> non-Zalo https link is NOT rendered
  fireEvent.click(within(newRow).getByRole('button', { name: 'Connect Zalo' }));
  await within(newRow).findByTestId('student-dm-pending-teacher-1');
  expect(within(newRow).queryByTestId('student-dm-bot-link-teacher-1')).toBeNull();

  // Check -> awaiting_confirmation -> confirm times out -> recheck recovers confirmed state
  fireEvent.click(within(newRow).getByRole('button', { name: 'Check now' }));
  await within(newRow).findByTestId('student-dm-receipt-teacher-1');
  fireEvent.click(within(newRow).getByRole('button', { name: 'Turn on private Zalo notifications' }));

  await waitFor(() => {
    expect(within(newRow).getByTestId('student-teacher-status-teacher-1')).toHaveTextContent('Verified');
  });

  // Historical row still disconnects bot-old (not overwritten with bot-new)
  fireEvent.click(within(oldRow).getByRole('button', { name: 'Disconnect Zalo' }));
  fireEvent.click(within(oldRow).getByRole('button', { name: 'Confirm disconnect' }));
  await waitFor(() => {
    expect(disconnectSpy).toHaveBeenCalledWith({
      targetKind: 'student',
      studentId: 'stu-1',
      teacherBotConnectionId: 'bot-old',
      status: 'revoked',
    });
  });
});

it('focuses the linked card when #external-notifications hash is present', async () => {
  vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
  vi.spyOn(externalNotificationClient, 'listStudentTeacherLinks').mockResolvedValue({
    status: 'ok',
    data: [{ ...ENROLLED_BOT_TEACHER, status: 'expired' }],
  });
  vi.spyOn(externalNotificationClient, 'getStudentPreferenceResult').mockResolvedValue({ status: 'empty' });
  const previousUrl = window.location.href;
  window.history.replaceState(null, '', '/profile#external-notifications');
  try {
    render(<StudentExternalNotificationCard studentId="stu-1" />);
    expect(screen.getByTestId('student-external-notification-card')).toHaveFocus();
    expect(await screen.findByTestId('student-teacher-status-teacher-1')).toHaveTextContent('Expired');
    expect(screen.getByRole('button', { name: 'Disconnect Zalo' })).toBeEnabled();
  } finally {
    window.history.replaceState(null, '', previousUrl);
  }
});
