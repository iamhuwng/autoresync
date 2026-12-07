import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ClassExternalNotificationSettings } from '../ClassExternalNotificationSettings';

const mocks = vi.hoisted(() => ({
  isEnabled: vi.fn(() => true),
  getConnectionResult: vi.fn(),
  getTeacherPreferenceResult: vi.fn(),
  upsertConnection: vi.fn(),
  saveTeacherPreference: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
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
      upsertConnection: mocks.upsertConnection,
      saveTeacherPreference: mocks.saveTeacherPreference,
    },
  };
});

vi.mock('@/components/modern/ToastNotification', () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    warning: vi.fn(),
    info: vi.fn(),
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

  it('saves and disconnects class Zalo group connection and default notification preferences', async () => {
    const user = userEvent.setup();
    mocks.upsertConnection
      .mockResolvedValueOnce({
        ok: true,
        connection: {
          entityKind: 'class',
          entityId: 'UVKBXP',
          destinationId: 'zgr-class-1',
          displayName: 'Test Zalo',
          status: 'verified',
          verifiedAt: Date.UTC(2026, 11, 7, 12, 0, 0),
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        connection: {
          entityKind: 'class',
          entityId: 'UVKBXP',
          destinationId: 'zgr-class-1',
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

    await user.type(screen.getByLabelText('Zalo group chat ID'), 'zgr-class-1');
    await user.clear(screen.getByLabelText('Group label'));
    await user.type(screen.getByLabelText('Group label'), 'Test Zalo');
    await user.click(screen.getByRole('button', { name: 'Save Zalo group' }));

    await waitFor(() => expect(screen.getByTestId('class-zalo-status-pill')).toHaveTextContent('Verified'));
    expect(mocks.upsertConnection).toHaveBeenCalledWith(expect.objectContaining({
      targetKind: 'class',
      entityId: 'UVKBXP',
      destinationId: 'zgr-class-1',
      displayName: 'Test Zalo',
      status: 'verified',
    }));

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
