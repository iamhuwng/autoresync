import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ClassExternalNotificationSettings } from '../ClassExternalNotificationSettings';

const mocks = vi.hoisted(() => ({
  isEnabled: vi.fn(() => true),
  getConnectionResult: vi.fn(),
  getTeacherPreferenceResult: vi.fn(),
  issueLinkCode: vi.fn(),
  getLinkCodeSession: vi.fn(),
  confirmLinkCodeSession: vi.fn(),
  cancelLinkCodeSession: vi.fn(),
  disconnectConnection: vi.fn(),
  saveTeacherPreference: vi.fn(),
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
      isEnabled: mocks.isEnabled,
      getConnectionResult: mocks.getConnectionResult,
      getTeacherPreferenceResult: mocks.getTeacherPreferenceResult,
      issueLinkCode: mocks.issueLinkCode,
      getLinkCodeSession: mocks.getLinkCodeSession,
      confirmLinkCodeSession: mocks.confirmLinkCodeSession,
      cancelLinkCodeSession: mocks.cancelLinkCodeSession,
      disconnectConnection: mocks.disconnectConnection,
      saveTeacherPreference: mocks.saveTeacherPreference,
    },
  };
});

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

describe('ClassExternalNotificationSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isEnabled.mockReturnValue(true);
    mocks.getConnectionResult.mockResolvedValue({ status: 'empty' });
    mocks.getTeacherPreferenceResult.mockResolvedValue({ status: 'empty' });
  });

  it('renders nothing when feature flag is disabled', () => {
    mocks.isEnabled.mockReturnValue(false);
    const { container } = render(
      <ClassExternalNotificationSettings classId="UVKBXP" className="Test" teacherId="t-1" />,
    );
    expect(container.firstChild).toBeNull();
  });

  it.each(['denied', 'offline', 'error'])('blocks saving after a %s preference read and reloads saved defaults on retry', async (status) => {
    mocks.getTeacherPreferenceResult.mockResolvedValueOnce({ status, error: 'Class defaults could not be read.' })
      .mockResolvedValueOnce({
        status: 'ok',
        data: { deliveryMode: 'both', sendOnAssignment: false, send24hReminder: true, emailFallbackEnabled: false },
        capabilities: { emailFallbackConfigured: true, automatedRemindersConfigured: true },
      });
    render(<ClassExternalNotificationSettings classId="UVKBXP" className="Test" teacherId="t-1" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Class defaults could not be read.');
    expect(screen.queryByRole('button', { name: 'Save class defaults' })).not.toBeInTheDocument();
    expect(mocks.saveTeacherPreference).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByLabelText('Default delivery mode')).toHaveValue('both');
    expect(screen.getByLabelText('Use verified email fallback for individual delivery')).not.toBeChecked();
  });

  it('links via 2-step code without any raw chat ID input, saves defaults, and disconnects via disconnectConnection', async () => {
    const user = userEvent.setup();
    const expiresAt = Date.now() + 300_000;
    mocks.issueLinkCode.mockResolvedValueOnce({
      ok: true,
      codeSessionId: 'lcode-class-1',
      displayCode: 'HT-ABCD-EFGH-JKLM',
      expiresAt,
      botDisplayName: 'MsLanBot',
      targetType: 'class_group',
      targetId: 'UVKBXP',
      teacherBotConnectionId: 'zbot-1',
    });
    mocks.getLinkCodeSession.mockResolvedValueOnce({
      status: 'ok',
      data: {
        codeSessionId: 'lcode-class-1',
        targetType: 'class_group',
        targetId: 'UVKBXP',
        teacherBotConnectionId: 'zbot-1',
        status: 'awaiting_confirmation',
        expiresAt,
        botDisplayName: 'MsLanBot',
        receiptSentAt: Date.now(),
        candidateLabel: 'Group message received from Teacher Lan',
      },
    });
    mocks.confirmLinkCodeSession.mockResolvedValueOnce({
      ok: true,
      session: { codeSessionId: 'lcode-class-1', status: 'confirmed' },
      connection: {
        teacherBotConnectionId: 'zbot-1',
        destinationRevision: 1,
        displayName: 'Test Zalo',
        status: 'verified',
        verifiedAt: Date.UTC(2026, 11, 7, 12, 0, 0),
      },
    });
    mocks.disconnectConnection.mockResolvedValueOnce({
      ok: true,
      connection: {
        teacherBotConnectionId: 'zbot-1',
        destinationRevision: 2,
        displayName: 'Test Zalo',
        status: 'revoked',
      },
    });
    mocks.saveTeacherPreference.mockResolvedValueOnce({
      ok: true,
      preference: {
        deliveryMode: 'both',
        emailFallbackEnabled: true,
        sendOnAssignment: true,
        send24hReminder: true,
      },
    });

    render(<ClassExternalNotificationSettings classId="UVKBXP" className="Test" teacherId="t-1" />);
    await waitFor(() => expect(screen.getByTestId('class-zalo-status-pill')).toHaveTextContent('Not connected'));

    // Zero raw Zalo group chat ID inputs
    expect(screen.queryByLabelText(/Zalo group chat ID/i)).not.toBeInTheDocument();

    await user.clear(screen.getByLabelText(/Group label/i));
    await user.type(screen.getByLabelText(/Group label/i), 'Test Zalo');
    await user.click(screen.getByRole('button', { name: 'Generate group link code' }));

    expect(await screen.findByTestId('group-link-code-value')).toHaveTextContent('HT-ABCD-EFGH-JKLM');
    await user.click(screen.getByRole('button', { name: 'Check now' }));
    expect(await screen.findByTestId('group-link-receipt-card')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Confirm group link' }));
    await waitFor(() => expect(screen.getByTestId('class-zalo-status-pill')).toHaveTextContent('Verified'));
    expect(screen.getByTestId('class-zalo-connection-settings')).toHaveTextContent('Test Zalo');

    await user.selectOptions(screen.getByLabelText('Default delivery mode'), 'both');
    await user.click(screen.getByRole('button', { name: 'Save class defaults' }));
    await waitFor(() => expect(mocks.saveTeacherPreference).toHaveBeenCalledWith(expect.objectContaining({
      teacherId: 't-1',
      entityKind: 'class',
      entityId: 'UVKBXP',
      preference: expect.objectContaining({ deliveryMode: 'both' }),
    })));

    await user.click(screen.getByRole('button', { name: 'Disconnect group' }));
    await user.click(screen.getByRole('button', { name: 'Confirm disconnect' }));
    await waitFor(() => expect(screen.getByTestId('class-zalo-status-pill')).toHaveTextContent('Disconnected'));
    expect(mocks.disconnectConnection).toHaveBeenCalledWith({
      targetKind: 'class',
      entityId: 'UVKBXP',
      teacherBotConnectionId: 'zbot-1',
      status: 'revoked',
    });
  });

  it('keeps email fallback and automated reminder controls disabled when capabilities are omitted or false', async () => {
    mocks.getTeacherPreferenceResult.mockResolvedValueOnce({ status: 'empty' });
    render(<ClassExternalNotificationSettings classId="UVKBXP" className="Test" teacherId="t-1" />);
    const reminderBox = await screen.findByLabelText(/Send 24-hour pre-deadline reminder \(not enabled yet\)/i);
    const emailBox = screen.getByLabelText(/Email fallback unavailable/i);
    expect(reminderBox).toBeDisabled();
    expect(reminderBox).not.toBeChecked();
    expect(emailBox).toBeDisabled();
    expect(emailBox).not.toBeChecked();
  });
});
