import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ROUTES } from '@/constants/routes';
import { GroupLinkCodeFlow } from '../GroupLinkCodeFlow';

const mocks = vi.hoisted(() => ({
  issueLinkCode: vi.fn(),
  getLinkCodeSession: vi.fn(),
  confirmLinkCodeSession: vi.fn(),
  cancelLinkCodeSession: vi.fn(),
  writeText: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  trackAction: vi.fn(),
}));

vi.mock('@/services/externalNotifications', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/externalNotifications')>();
  return {
    ...actual,
    externalNotificationClient: {
      ...actual.externalNotificationClient,
      issueLinkCode: mocks.issueLinkCode,
      getLinkCodeSession: mocks.getLinkCodeSession,
      confirmLinkCodeSession: mocks.confirmLinkCodeSession,
      cancelLinkCodeSession: mocks.cancelLinkCodeSession,
    },
  };
});

vi.mock('@/core/platform/hooks/useClipboard', () => ({
  useClipboard: () => ({
    writeText: mocks.writeText,
    readImage: vi.fn(),
    availableImage: null,
    refreshImage: vi.fn(),
  }),
}));

vi.mock('@/components/modern/ToastNotification', () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    warning: vi.fn(),
    info: mocks.toastInfo,
  },
}));

vi.mock('@/hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: mocks.trackAction }),
}));

describe('GroupLinkCodeFlow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.writeText.mockResolvedValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows inline Profile guidance when backend returns TEACHER_BOT_REQUIRED', async () => {
    mocks.issueLinkCode.mockResolvedValueOnce({
      ok: false,
      code: 'TEACHER_BOT_REQUIRED',
      error: 'Connect an active teacher Zalo Bot before issuing a link code.',
    });

    render(
      <GroupLinkCodeFlow
        targetKind="class"
        entityId="class-10a"
        defaultDisplayName="Class 10A Zalo"
        onLinked={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Generate group link code' }));

    const prompt = await screen.findByTestId('teacher-bot-required-prompt');
    expect(prompt).toHaveTextContent(/Connect an active teacher Zalo Bot/i);
    expect(screen.getByRole('link', { name: 'Connect Zalo Bot in Profile' })).toHaveAttribute(
      'href',
      ROUTES.PROFILE,
    );
  });

  it('polls pending_message -> awaiting_confirmation, stops polling, and confirms group link', async () => {
    vi.useFakeTimers();
    const now = Date.UTC(2026, 11, 8, 12, 0, 0);
    vi.setSystemTime(now);

    const onLinked = vi.fn();
    mocks.issueLinkCode.mockResolvedValueOnce({
      ok: true,
      codeSessionId: 'lcode-1',
      displayCode: 'HT-ABCD-EFGH-JKLM',
      expiresAt: now + 300_000,
      botDisplayName: 'MsLanBot',
      targetType: 'class_group',
      targetId: 'class-10a',
      teacherBotConnectionId: 'zbot-1',
    });
    mocks.getLinkCodeSession.mockResolvedValueOnce({
      status: 'ok',
      data: {
        codeSessionId: 'lcode-1',
        targetType: 'class_group',
        targetId: 'class-10a',
        teacherBotConnectionId: 'zbot-1',
        status: 'awaiting_confirmation',
        expiresAt: now + 300_000,
        botDisplayName: 'MsLanBot',
        capturedAt: now + 3000,
        receiptSentAt: now + 3000,
        candidateLabel: 'Group message received from Nguyen Van A',
      },
    });
    mocks.confirmLinkCodeSession.mockResolvedValueOnce({
      ok: true,
      session: {
        codeSessionId: 'lcode-1',
        targetType: 'class_group',
        targetId: 'class-10a',
        teacherBotConnectionId: 'zbot-1',
        status: 'confirmed',
        expiresAt: now + 300_000,
        botDisplayName: 'MsLanBot',
        confirmedAt: now + 5000,
      },
      connection: {
        teacherBotConnectionId: 'zbot-1',
        destinationRevision: 1,
        status: 'verified',
        displayName: 'Class 10A Zalo',
        verifiedAt: now + 5000,
      },
    });

    render(
      <GroupLinkCodeFlow
        targetKind="class"
        entityId="class-10a"
        defaultDisplayName="Class 10A Zalo"
        onLinked={onLinked}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Generate group link code' }));
    });

    expect(screen.getByTestId('group-link-code-value')).toHaveTextContent('HT-ABCD-EFGH-JKLM');
    expect(screen.getByTestId('group-link-pending-step')).toHaveTextContent('MsLanBot');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    });
    expect(mocks.writeText).toHaveBeenCalledWith('HT-ABCD-EFGH-JKLM');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });

    expect(mocks.getLinkCodeSession).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('group-link-receipt-card')).toHaveTextContent(
      'Group message received from Nguyen Van A',
    );

    // Polling must stop once in awaiting_confirmation
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9000);
    });
    expect(mocks.getLinkCodeSession).toHaveBeenCalledTimes(1);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm group link' }));
    });

    expect(mocks.confirmLinkCodeSession).toHaveBeenCalledWith('lcode-1');
    expect(onLinked).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'verified', displayName: 'Class 10A Zalo' }),
    );
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Linked Zalo group "Class 10A Zalo".');
  });

  it('handles cancel and expiry with Generate new code recovery for saved_group targets', async () => {
    vi.useFakeTimers();
    const now = Date.UTC(2026, 11, 8, 12, 0, 0);
    vi.setSystemTime(now);

    mocks.issueLinkCode
      .mockResolvedValueOnce({
        ok: true,
        codeSessionId: 'lcode-cancel',
        displayCode: 'HT-1111-2222-3333',
        expiresAt: now + 60_000,
        botDisplayName: 'MsLanBot',
        targetType: 'saved_group',
        targetId: 'grp-1',
        teacherBotConnectionId: 'zbot-1',
      })
      .mockResolvedValueOnce({
        ok: true,
        codeSessionId: 'lcode-expire',
        displayCode: 'HT-4444-5555-6666',
        expiresAt: now + 2000,
        botDisplayName: 'MsLanBot',
        targetType: 'saved_group',
        targetId: 'grp-1',
        teacherBotConnectionId: 'zbot-1',
      })
      .mockResolvedValueOnce({
        ok: true,
        codeSessionId: 'lcode-fresh',
        displayCode: 'HT-7777-8888-9999',
        expiresAt: now + 300_000,
        botDisplayName: 'MsLanBot',
        targetType: 'saved_group',
        targetId: 'grp-1',
        teacherBotConnectionId: 'zbot-1',
      });
    mocks.cancelLinkCodeSession.mockResolvedValueOnce({
      ok: true,
      session: { codeSessionId: 'lcode-cancel', status: 'cancelled' },
    });

    render(
      <GroupLinkCodeFlow
        targetKind="saved_group"
        entityId="grp-1"
        defaultDisplayName="Advanced Group"
        onLinked={vi.fn()}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Generate group link code' }));
    });
    expect(mocks.issueLinkCode).toHaveBeenCalledWith({
      targetType: 'saved_group',
      targetId: 'grp-1',
      displayName: 'Advanced Group',
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    });
    expect(mocks.cancelLinkCodeSession).toHaveBeenCalledWith('lcode-cancel');
    expect(screen.getByRole('button', { name: 'Generate group link code' })).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Generate group link code' }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByTestId('group-link-expired-box')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Generate new code' }));
    });
    expect(screen.getByTestId('group-link-code-value')).toHaveTextContent('HT-7777-8888-9999');
  });

  it('allows a new code and status check after a manual check finds a cancelled code', async () => {
    const code = { ok: true, displayCode: 'HT-ABCD-EFGH-JKLM', expiresAt: Date.now() + 300_000 };
    mocks.issueLinkCode
      .mockResolvedValueOnce({ ...code, codeSessionId: 'lcode-old' })
      .mockResolvedValueOnce({ ...code, codeSessionId: 'lcode-new' });
    mocks.getLinkCodeSession
      .mockResolvedValueOnce({ status: 'ok', data: { status: 'cancelled' } })
      .mockResolvedValueOnce({ status: 'ok', data: { status: 'pending_message' } });
    const onBusyChange = vi.fn();

    render(<GroupLinkCodeFlow targetKind="class" entityId="class-10a" onLinked={vi.fn()} onBusyChange={onBusyChange} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Generate group link code' })));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Check now' })));

    const generate = screen.getByRole('button', { name: 'Generate group link code' });
    expect(generate).toBeEnabled();
    expect(onBusyChange).toHaveBeenLastCalledWith(false);
    await act(async () => fireEvent.click(generate));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Check now' })));
    expect(mocks.getLinkCodeSession.mock.calls).toEqual([['lcode-old'], ['lcode-new']]);
  });

  it('shows Profile guidance when the bot is unavailable while replacing an expired code', async () => {
    vi.useFakeTimers();
    mocks.issueLinkCode
      .mockResolvedValueOnce({
        ok: true, codeSessionId: 'lcode-expiring',
        displayCode: 'HT-ABCD-EFGH-JKLM', expiresAt: Date.now() + 1000,
      })
      .mockResolvedValueOnce({ ok: false, code: 'TEACHER_BOT_REQUIRED', error: 'Connect an active teacher Zalo Bot.' });
    render(<GroupLinkCodeFlow targetKind="saved_group" entityId="grp-1" onLinked={vi.fn()} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Generate group link code' })));
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Generate new code' })));

    expect(screen.getByTestId('teacher-bot-required-prompt')).toHaveTextContent('Connect an active teacher Zalo Bot.');
    expect(screen.getByRole('link', { name: 'Connect Zalo Bot in Profile' })).toHaveAttribute('href', ROUTES.PROFILE);
    expect(screen.queryByTestId('group-link-expired-box')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Generate group link code' })).toBeEnabled();
  });

  it('keeps active code when cancel fails and ignores stale poll responses after target switch', async () => {
    const now = Date.UTC(2026, 11, 8, 12, 0, 0);
    let resolvePoll!: (value: unknown) => void;
    const pendingPoll = new Promise((resolve) => {
      resolvePoll = resolve;
    });

    mocks.issueLinkCode.mockResolvedValueOnce({
      ok: true,
      codeSessionId: 'lcode-race',
      displayCode: 'HT-RACE-1111-2222',
      expiresAt: now + 300_000,
      botDisplayName: 'Ms. Lan Bot',
      targetType: 'class_group',
      targetId: 'class-a',
      teacherBotConnectionId: 'zbot-1',
    });
    mocks.cancelLinkCodeSession.mockResolvedValueOnce({
      ok: false,
      error: 'Temporary network error',
    });
    mocks.getLinkCodeSession.mockReturnValueOnce(pendingPoll);

    const { rerender } = render(
      <GroupLinkCodeFlow
        targetKind="class"
        entityId="class-a"
        defaultDisplayName="Class A"
        onLinked={vi.fn()}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Generate group link code' }));
    });
    expect(screen.getByTestId('group-link-code-value')).toHaveTextContent('HT-RACE-1111-2222');

    // Failed cancel must preserve the active code so the teacher can retry
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    });
    expect(screen.getByTestId('group-link-code-value')).toHaveTextContent('HT-RACE-1111-2222');
    expect(mocks.toastError).toHaveBeenCalledWith('Temporary network error');

    // Start a manual check, then switch target before it resolves
    fireEvent.click(screen.getByRole('button', { name: 'Check now' }));
    rerender(
      <GroupLinkCodeFlow
        targetKind="class"
        entityId="class-b"
        defaultDisplayName="Class B"
        onLinked={vi.fn()}
      />,
    );

    await act(async () => {
      resolvePoll({
        status: 'ok',
        data: {
          codeSessionId: 'lcode-race',
          targetType: 'class_group',
          targetId: 'class-a',
          teacherBotConnectionId: 'zbot-1',
          status: 'awaiting_confirmation',
          expiresAt: now + 300_000,
          botDisplayName: 'Ms. Lan Bot',
          capturedAt: now + 1000,
          candidateLabel: 'Group message received',
        },
      });
    });

    // Stale poll response must NOT restore step 2 under class-b
    expect(screen.queryByTestId('group-link-receipt-card')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Generate group link code' })).toBeInTheDocument();
  });
});
