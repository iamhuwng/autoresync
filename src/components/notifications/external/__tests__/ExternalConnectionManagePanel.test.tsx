import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor, fireEvent } from '@testing-library/react';
import {
  externalNotificationClient,
  resolveNotificationPlan,
} from '@/services/externalNotifications';
import { toast } from '@/components/modern/ToastNotification';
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

  it('allows super_admin to inspect and revoke connections without any student consent bypass control', async () => {
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
    const toastSuccessSpy = vi.spyOn(toast, 'success').mockReturnValue('ok-revoke');

    vi.spyOn(externalNotificationClient, 'getConnectionResult').mockResolvedValue({
      status: 'ok',
      data: {
        status: 'verified',
        destinationId: 'zalo-stu-1',
        confirmedByStudentAt: Date.now() - 5000,
      },
    });
    const upsertSpy = vi.spyOn(externalNotificationClient, 'upsertConnection').mockResolvedValue({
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

    expect(await screen.findByTestId('managed-connection-details')).toHaveTextContent('zalo-stu-1');
    // Must NEVER expose any verify/confirm button for student consent
    expect(screen.queryByRole('button', { name: /confirm.*student|verify/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Revoke connection' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm revoke' }));

    await waitFor(() => {
      expect(upsertSpy).toHaveBeenCalledWith({
        targetKind: 'student',
        studentId: 'stu-1',
        status: 'revoked',
      });
    });
    expect(toastSuccessSpy).toHaveBeenCalledWith('Revoked Zalo connection.');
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
      status: 'ok', data: { status: 'verified', destinationId: 'group-a', expiresAt: Date.now() - 1 },
    });
    const revoke = vi.spyOn(externalNotificationClient, 'upsertConnection').mockResolvedValue({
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
    expect(revoke).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      targetKind: 'class', entityId: 'class-a', destinationId: 'group-a', status: 'revoked',
    }));
  });

  it('discards a lookup that finishes after a new target type has been inspected', async () => {
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
    type LookupResult = Awaited<ReturnType<typeof externalNotificationClient.getConnectionResult>>;
    let resolvePending!: (result: LookupResult) => void;
    const pending = new Promise<LookupResult>((resolve) => { resolvePending = resolve; });
    vi.spyOn(externalNotificationClient, 'getConnectionResult')
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce({ status: 'ok', data: { status: 'verified', destinationId: 'group-b' } });

    render(<ExternalConnectionManagePanel mode="super_admin" />);
    fireEvent.change(screen.getByLabelText('Class ID'), { target: { value: 'class-a' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check connection' }));
    fireEvent.change(screen.getByLabelText('Target type'), { target: { value: 'saved_group' } });
    fireEvent.change(screen.getByLabelText('Saved group ID'), { target: { value: 'saved-b' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check connection' }));
    const card = await screen.findByTestId('managed-connection-details');
    await act(async () => resolvePending({ status: 'ok', data: { status: 'verified', destinationId: 'group-a' } }));
    expect(card).toHaveTextContent('Saved group: saved-b');
    expect(card).toHaveTextContent('group-b');
    expect(card).not.toHaveTextContent('group-a');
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
    expect(fallbackInput).toHaveValue('https://luyentap-zalo-qa-20261207.web.app/profile#external-notifications');
    expect(infoSpy).toHaveBeenCalled();
    expect(trackAction).toHaveBeenCalledWith('externalNotificationStudentInviteCopied', {
      deliveryMode: 'individual', method: 'manual_fallback',
    });
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
