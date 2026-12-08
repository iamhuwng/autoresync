import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import {
  externalNotificationClient,
  resolveNotificationPlan,
} from '@/services/externalNotifications';
import { toast } from '@/components/modern/ToastNotification';
import { ROUTES } from '@/constants/routes';
import { ExternalConnectionManagePanel } from '../ExternalConnectionManagePanel';
import { ExternalNotificationReadinessSection } from '../ExternalNotificationReadinessSection';

const trackAction = vi.fn();
vi.mock('@/hooks/useFeatureTracking', () => ({ useFeatureTracking: () => ({ trackAction }) }));

describe('ExternalConnectionManagePanel & Teacher Async Invite', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    trackAction.mockClear();
  });

  it('renders nothing when feature flag is OFF', () => {
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(false);
    const { container } = render(<ExternalConnectionManagePanel mode="super_admin" />);
    expect(container.firstChild).toBeNull();
  });

  it.each([
    { status: 'empty' } as const,
    { status: 'error', error: 'Student links are temporarily unavailable.' } as const,
  ])('falls back to single student connection inspection when the list is $status', async (listResult) => {
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
    vi.spyOn(externalNotificationClient, 'listStudentTeacherLinks').mockResolvedValue(listResult);
    const toastSuccessSpy = vi.spyOn(toast, 'success').mockReturnValue('ok-revoke');

    vi.spyOn(externalNotificationClient, 'getConnectionResult').mockResolvedValue({
      status: 'ok',
      data: {
        status: 'verified',
        teacherBotConnectionId: 'zbot-1',
        destinationRevision: 3,
        destinationId: 'zalo-stu-1',
        confirmedByStudentAt: Date.now() - 5000,
      },
    });
    const disconnectSpy = vi.spyOn(externalNotificationClient, 'disconnectConnection').mockResolvedValue({
      ok: true,
      connection: { status: 'revoked' },
    });

    render(<ExternalConnectionManagePanel mode="super_admin" />);

    expect(screen.getByRole('note')).toHaveTextContent(
      /cannot force-confirm a student's private Zalo connection/i,
    );

    fireEvent.change(screen.getByLabelText('Target type'), { target: { value: 'student' } });
    fireEvent.change(screen.getByLabelText('Student ID'), { target: { value: 'stu-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check connection' }));

    const details = await screen.findByTestId('managed-connection-details');
    expect(details).toHaveTextContent('Revision #3');
    expect(details).not.toHaveTextContent('zalo-stu-1');
    expect(details).not.toHaveTextContent('Destination ID');
    // Must NEVER expose any verify/confirm button for student consent
    expect(screen.queryByRole('button', { name: /confirm.*student|verify/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Revoke connection' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm revoke' }));

    await waitFor(() => {
      expect(disconnectSpy).toHaveBeenCalledWith({
        targetKind: 'student',
        studentId: 'stu-1',
        teacherBotConnectionId: 'zbot-1',
        status: 'revoked',
      });
    });
    expect(toastSuccessSpy).toHaveBeenCalledWith('Revoked Zalo connection.');
  });

  it('lets super_admin inspect every student link and revoke just the selected teacher bot', async () => {
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
    const first = {
      teacherId: 'teacher-lan', teacherDisplayName: 'Ms. Lan', botDisplayName: 'Lan Bot',
      teacherBotConnectionId: 'zbot-1', classNames: ['Class 10A'], status: 'verified',
      botConnected: true, currentlyEnrolled: true, destinationId: 'raw-zalo-chat-1',
      confirmedByStudentAt: 1_800_000_000_000, updatedAt: 1_800_000_000_100,
    } as const;
    const second = {
      ...first, teacherId: 'teacher-minh', teacherDisplayName: 'Mr. Minh', botDisplayName: 'Minh Bot',
      teacherBotConnectionId: 'zbot-2', classNames: ['Class 10B'],
    } as const;
    const unlinked = {
      teacherId: 'teacher-ha', teacherDisplayName: 'Ms. Ha', classNames: ['Class 10C'],
      status: 'unlinked', botConnected: false, currentlyEnrolled: true,
    } as const;
    const list = vi.spyOn(externalNotificationClient, 'listStudentTeacherLinks')
      .mockResolvedValue({ status: 'ok', data: [first, second, unlinked] });
    const single = vi.spyOn(externalNotificationClient, 'getConnectionResult');
    const revoke = vi.spyOn(externalNotificationClient, 'disconnectConnection')
      .mockResolvedValue({ ok: true, connection: { status: 'revoked', teacherBotConnectionId: 'zbot-2' } });

    render(<ExternalConnectionManagePanel mode="super_admin" />);
    fireEvent.change(screen.getByLabelText('Target type'), { target: { value: 'student' } });
    fireEvent.change(screen.getByLabelText('Student ID'), { target: { value: ' stu-1 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check connection' }));

    const lan = await screen.findByRole('group', { name: /Ms. Lan.*Lan Bot/i });
    const minh = screen.getByRole('group', { name: /Mr. Minh.*Minh Bot/i });
    const ha = screen.getByRole('group', { name: /Ms. Ha/i });
    expect(list).toHaveBeenCalledExactlyOnceWith('stu-1');
    expect(single).not.toHaveBeenCalled();
    expect(lan).toHaveTextContent('Class 10A');
    expect(lan).toHaveTextContent('Confirmed by student:');
    expect(lan).toHaveTextContent('Updated:');
    expect(lan).not.toHaveTextContent('raw-zalo-chat-1');
    expect(minh).toHaveTextContent('Class 10B');
    expect(within(ha).queryByRole('button', { name: 'Revoke connection' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /confirm.*student|verify/i })).not.toBeInTheDocument();

    fireEvent.click(within(minh).getByRole('button', { name: 'Revoke connection' }));
    expect(revoke).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Student ID'), { target: { value: 'stu-2' } });
    fireEvent.click(within(minh).getByRole('button', { name: 'Confirm revoke' }));

    expect(await within(minh).findByText('Disconnected')).toBeInTheDocument();
    expect(within(lan).getByText('Verified')).toBeInTheDocument();
    expect(revoke).toHaveBeenCalledExactlyOnceWith({
      targetKind: 'student', studentId: 'stu-1', teacherBotConnectionId: 'zbot-2', status: 'revoked',
    });
  });

  it('restricts teacher mode to class and saved_group targets', () => {
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
    render(<ExternalConnectionManagePanel mode="teacher" />);
    const select = screen.getByLabelText('Target type');
    expect(select).toHaveTextContent('Class');
    expect(select).toHaveTextContent('Saved student group');
    expect(select).not.toHaveTextContent('Student (private)');
  });

  it('keeps the displayed and revoked target bound to the inspected ID', async () => {
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
    vi.spyOn(externalNotificationClient, 'getConnectionResult').mockResolvedValue({
      status: 'ok',
      data: {
        status: 'verified',
        displayName: 'Class A Zalo',
        teacherBotConnectionId: 'zbot-1',
        destinationRevision: 2,
        expiresAt: Date.now() - 1,
      },
    });
    const revoke = vi.spyOn(externalNotificationClient, 'disconnectConnection').mockResolvedValue({
      ok: true, connection: { status: 'revoked' }, teacherNoticeStatus: 'failed',
    });
    const warning = vi.spyOn(toast, 'warning');

    render(<ExternalConnectionManagePanel mode="super_admin" />);
    fireEvent.change(screen.getByLabelText('Class ID'), { target: { value: 'class-a' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check connection' }));
    expect(await screen.findByText('Expired')).toHaveClass('ext-notif-pill--expired');
    fireEvent.click(screen.getByRole('button', { name: 'Revoke connection' }));
    fireEvent.change(screen.getByLabelText('Class ID'), { target: { value: 'class-b' } });
    expect(screen.getByTestId('managed-connection-details')).toHaveTextContent('Class: class-a');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm revoke' }));
    await waitFor(() => expect(warning).toHaveBeenCalledWith(expect.stringContaining('could not be notified')));
    expect(revoke).toHaveBeenCalledExactlyOnceWith({
      targetKind: 'class',
      entityId: 'class-a',
      teacherBotConnectionId: 'zbot-1',
      status: 'revoked',
    });
  });

  it('discards a lookup that finishes after a new target type has been inspected', async () => {
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
    type LookupResult = Awaited<ReturnType<typeof externalNotificationClient.getConnectionResult>>;
    let resolvePending!: (result: LookupResult) => void;
    const pending = new Promise<LookupResult>((resolve) => { resolvePending = resolve; });
    vi.spyOn(externalNotificationClient, 'getConnectionResult')
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce({ status: 'ok', data: { status: 'verified', displayName: 'Saved Group B' } });

    render(<ExternalConnectionManagePanel mode="super_admin" />);
    fireEvent.change(screen.getByLabelText('Class ID'), { target: { value: 'class-a' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check connection' }));
    fireEvent.change(screen.getByLabelText('Target type'), { target: { value: 'saved_group' } });
    fireEvent.change(screen.getByLabelText('Saved group ID'), { target: { value: 'saved-b' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check connection' }));
    const card = await screen.findByTestId('managed-connection-details');
    await act(async () => resolvePending({ status: 'ok', data: { status: 'verified', displayName: 'Group A' } }));
    expect(card).toHaveTextContent('Saved group: saved-b');
    expect(card).toHaveTextContent('Saved Group B');
    expect(card).not.toHaveTextContent('Group A');
  });

  it('shows non-blocking Zalo setup required callout and hides group repair CTA when teacher_bot_required warning is present', () => {
    const audience = {
      kind: 'class' as const,
      classId: 'class-10a',
      className: 'Class 10A',
      studentIds: ['stu-1'],
    };
    const plan = resolveNotificationPlan({
      eventKind: 'homework_assigned',
      audience,
      homeworkFlow: 'standard',
      now: Date.now(),
    });

    const onRetry = vi.fn();
    const onSubmit = vi.fn((event) => event.preventDefault());
    render(<form onSubmit={onSubmit}>
      <ExternalNotificationReadinessSection
        audience={audience}
        plan={plan}
        loading={false}
        error={null}
        onRetry={onRetry}
        onRepaired={vi.fn()}
        readiness={{
          ready: false,
          compactSummary: 'Connect your Zalo Bot in settings before sending Zalo notifications.',
          warnings: [
            {
              code: 'teacher_bot_required',
              severity: 'warning',
              message: 'Connect your Zalo Bot in settings before sending Zalo notifications.',
            },
            {
              code: 'missing_group_connection',
              severity: 'warning',
              message: 'No Zalo group is linked to Class 10A yet.',
            },
          ],
          groupReady: false,
          readyPrivateCount: 0,
          emailFallbackCount: 0,
          optedOutCount: 0,
          unreachableCount: 1,
          requiresGroupVisibilityNotice: false,
        }}
      />
    </form>,
    );

    const callout = screen.getByTestId('teacher-bot-setup-callout');
    expect(callout).toHaveTextContent('Zalo setup required');
    expect(screen.getByRole('link', { name: 'Open Profile to set up Zalo Bot' })).toHaveAttribute(
      'href',
      ROUTES.PROFILE,
    );
    expect(screen.queryByRole('button', { name: 'Connect Zalo group now' })).not.toBeInTheDocument();
    fireEvent.click(within(callout).getByRole('button', { name: 'Recheck readiness' }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('provides in-context Copy student setup link with clipboard fallback for unconfirmed students', async () => {
    const infoSpy = vi.spyOn(toast, 'info').mockReturnValue('info-1');
    Object.defineProperty(navigator, 'clipboard', {
      value: undefined,
      configurable: true,
    });

    const audience = {
      kind: 'students' as const,
      studentIds: ['stu-1'],
    };
    const plan = resolveNotificationPlan({
      eventKind: 'homework_assigned',
      audience,
      homeworkFlow: 'standard',
      now: Date.now(),
    });

    const onSubmit = vi.fn((event) => event.preventDefault());
    render(<form onSubmit={onSubmit}>
      <ExternalNotificationReadinessSection
        audience={audience}
        plan={plan}
        loading={false}
        error={null}
        onRetry={vi.fn()}
        onRepaired={vi.fn()}
        readiness={{
          ready: false,
          compactSummary: '1 student has no confirmed private Zalo connection.',
          warnings: [
            {
              code: 'unconfirmed_student',
              severity: 'warning',
              message: '1 student has not confirmed their private Zalo connection yet.',
              studentIds: ['stu-1'],
            },
          ],
          groupReady: false,
          readyPrivateCount: 0,
          emailFallbackCount: 1,
          optedOutCount: 0,
          unreachableCount: 0,
          requiresGroupVisibilityNotice: false,
        }}
      />
    </form>,
    );

    const copyBtn = screen.getByRole('button', { name: 'Copy student setup link' });
    fireEvent.click(copyBtn);

    const fallbackInput = await screen.findByLabelText(/Student setup link/i);
    expect(fallbackInput).toHaveValue('https://hocthem.net/profile#external-notifications');
    expect(infoSpy).toHaveBeenCalled();
    expect(trackAction).toHaveBeenCalledWith('externalNotificationStudentInviteCopied', {
      deliveryMode: 'individual', method: 'manual_fallback',
    });
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
