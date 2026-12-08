import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ClientTeacherBotStatus } from '@/services/externalNotifications';
import { TeacherZaloBotCard } from '../TeacherZaloBotCard';

const mocks = vi.hoisted(() => ({
  isEnabled: vi.fn(() => true),
  getTeacherBotStatus: vi.fn(),
  connectTeacherBot: vi.fn(),
  recheckTeacherBot: vi.fn(),
  rotateTeacherBotToken: vi.fn(),
  disconnectTeacherBot: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastWarning: vi.fn(),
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
      getTeacherBotStatus: mocks.getTeacherBotStatus,
      connectTeacherBot: mocks.connectTeacherBot,
      recheckTeacherBot: mocks.recheckTeacherBot,
      rotateTeacherBotToken: mocks.rotateTeacherBotToken,
      disconnectTeacherBot: mocks.disconnectTeacherBot,
    },
  };
});

vi.mock('@/components/modern/ToastNotification', () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    warning: mocks.toastWarning,
    info: mocks.toastInfo,
  },
}));

vi.mock('@/hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: mocks.trackAction }),
}));

const ACTIVE_BOT: ClientTeacherBotStatus = {
  connectionId: 'zbot-1',
  teacherId: 't-1',
  providerBotId: 'bot-123',
  botDisplayName: 'Ms. Lan Bot',
  botUsername: 'mslan_bot',
  botLink: 'https://zalo.me/mslan_bot',
  state: 'active',
  webhookState: 'verified',
  health: 'healthy',
  createdAt: Date.UTC(2026, 11, 7, 10, 0, 0),
  updatedAt: Date.UTC(2026, 11, 7, 11, 0, 0),
  checkedAt: Date.UTC(2026, 11, 7, 11, 0, 0),
  lastSuccessfulAt: Date.UTC(2026, 11, 7, 11, 0, 0),
};

describe('TeacherZaloBotCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isEnabled.mockReturnValue(true);
    mocks.getTeacherBotStatus.mockReset().mockResolvedValue({ status: 'empty' });
  });

  it('renders nothing when feature flag is disabled', () => {
    mocks.isEnabled.mockReturnValue(false);
    const { container } = render(<TeacherZaloBotCard />);
    expect(container.firstChild).toBeNull();
    expect(mocks.getTeacherBotStatus).not.toHaveBeenCalled();
  });

  it('validates empty token, toggles Vietnamese setup guide, and connects a teacher bot', async () => {
    const user = userEvent.setup();
    mocks.connectTeacherBot.mockResolvedValueOnce({ ok: true, bot: ACTIVE_BOT });

    render(<TeacherZaloBotCard />);
    expect(await screen.findByTestId('teacher-zalo-bot-connect-form')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Connect Zalo Bot' }));
    expect(mocks.connectTeacherBot).not.toHaveBeenCalled();
    expect(mocks.toastError).toHaveBeenCalledWith(expect.stringContaining('Enter your Zalo Bot token'));

    const guideBtn = screen.getByRole('button', { name: /Hướng dẫn từng bước tạo & kết nối Zalo Bot/i });
    await user.click(guideBtn);
    expect(screen.getByTestId('teacher-zalo-bot-guide')).toHaveTextContent(/Zalo Bot Manager/i);
    expect(mocks.trackAction).toHaveBeenCalledWith('teacherZaloBotGuideToggled', { open: true });

    const tokenInput = screen.getByLabelText(/Zalo Bot Token/i);
    expect(tokenInput).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Show Bot Token' }));
    expect(tokenInput).toHaveAttribute('type', 'text');

    await user.type(tokenInput, 'bot-secret-token-1234567890');
    await user.type(screen.getByLabelText(/Official Zalo Bot Link/i), 'https://zalo.me/mslan_bot');
    await user.click(screen.getByRole('button', { name: 'Connect Zalo Bot' }));

    await waitFor(() => expect(screen.getByTestId('teacher-zalo-bot-active')).toBeInTheDocument());
    expect(mocks.connectTeacherBot).toHaveBeenCalledWith({
      botToken: 'bot-secret-token-1234567890',
      botLink: 'https://zalo.me/mslan_bot',
    });
    expect(screen.getByTestId('teacher-zalo-bot-active')).toHaveTextContent('Ms. Lan Bot');
    expect(screen.getByTestId('teacher-zalo-bot-active')).toHaveTextContent('@mslan_bot');
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Connected Zalo Bot "Ms. Lan Bot".');
  });

  it('refreshes pending webhook status without offering active bot actions until activation', async () => {
    const user = userEvent.setup();
    const pending = { ...ACTIVE_BOT, state: 'pending_webhook', webhookState: 'unregistered' };
    mocks.getTeacherBotStatus
      .mockResolvedValueOnce({ status: 'ok', data: pending })
      .mockResolvedValueOnce({ status: 'ok', data: ACTIVE_BOT });

    render(<TeacherZaloBotCard />);
    const refresh = await screen.findByRole('button', { name: 'Refresh status' });
    expect(screen.getByTestId('teacher-zalo-bot-status-pill')).toHaveTextContent('Pending webhook');
    expect(screen.queryByRole('button', { name: /^(Recheck|Rotate token|Disconnect bot)$/i })).not.toBeInTheDocument();

    await user.click(refresh);
    expect(await screen.findByRole('button', { name: 'Recheck' })).toBeInTheDocument();
    expect(mocks.getTeacherBotStatus).toHaveBeenCalledTimes(2);
    expect(mocks.recheckTeacherBot).not.toHaveBeenCalled();
  });

  it('rechecks bot health, handles rotate token mismatch/success, and disconnects with inline confirmation', async () => {
    const user = userEvent.setup();
    mocks.getTeacherBotStatus.mockResolvedValueOnce({ status: 'ok', data: ACTIVE_BOT });
    mocks.recheckTeacherBot.mockResolvedValueOnce({
      ok: true,
      bot: { ...ACTIVE_BOT, checkedAt: Date.UTC(2026, 11, 7, 12, 0, 0) },
    });
    mocks.rotateTeacherBotToken
      .mockResolvedValueOnce({
        ok: false,
        code: 'BOT_IDENTITY_MISMATCH',
        error: 'Different bot',
      })
      .mockResolvedValueOnce({
        ok: true,
        bot: { ...ACTIVE_BOT, updatedAt: Date.UTC(2026, 11, 7, 12, 5, 0) },
      });
    mocks.disconnectTeacherBot.mockResolvedValueOnce({
      ok: true,
      bot: {
        ...ACTIVE_BOT,
        state: 'revoked',
        webhookState: 'deleted',
        health: 'unavailable',
      },
    });

    render(<TeacherZaloBotCard />);
    expect(await screen.findByTestId('teacher-zalo-bot-active')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Recheck' }));
    await waitFor(() => expect(mocks.recheckTeacherBot).toHaveBeenCalledTimes(1));
    expect(mocks.toastSuccess).toHaveBeenCalledWith(expect.stringContaining('healthy and webhook is verified'));

    await user.click(screen.getByRole('button', { name: 'Rotate token' }));
    await user.type(screen.getByLabelText(/^New Bot Token/i), 'wrong-bot-token-1234567890');
    await user.click(screen.getByRole('button', { name: 'Save new token' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/belongs to a different Zalo Bot/i);

    await user.clear(screen.getByLabelText(/^New Bot Token/i));
    await user.type(screen.getByLabelText(/^New Bot Token/i), 'rotated-same-bot-token-123456');
    await user.click(screen.getByRole('button', { name: 'Save new token' }));
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('Rotated token for Zalo Bot "Ms. Lan Bot".'));
    expect(screen.queryByTestId('teacher-zalo-bot-rotate-form')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Disconnect bot' }));
    const confirmation = screen.getByTestId('teacher-zalo-bot-disconnect-confirm');
    expect(confirmation).toHaveTextContent(/invalidates all links tied to this bot connection/i);
    expect(confirmation).toHaveTextContent(/class groups and saved groups will need to be re-linked/i);
    expect(confirmation).toHaveTextContent(/students will need to confirm their private Zalo link again/i);
    expect(confirmation).toHaveTextContent(/even if you reconnect the same bot/i);
    await user.click(screen.getByRole('button', { name: 'Confirm disconnect' }));

    await waitFor(() => expect(screen.getByTestId('teacher-zalo-bot-connect-form')).toBeInTheDocument());
    expect(screen.getByTestId('teacher-zalo-bot-status-pill')).toHaveTextContent('Disconnected');
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Disconnected your Zalo Bot.');
  });

  it('surfaces FOREIGN_WEBHOOK_CONFIGURED error clearly on connect', async () => {
    const user = userEvent.setup();
    mocks.connectTeacherBot.mockResolvedValueOnce({
      ok: false,
      code: 'FOREIGN_WEBHOOK_CONFIGURED',
      error: 'Foreign webhook exists',
    });

    render(<TeacherZaloBotCard />);
    await screen.findByTestId('teacher-zalo-bot-connect-form');
    await user.type(screen.getByLabelText(/Zalo Bot Token/i), 'token-with-foreign-webhook-123');
    await user.click(screen.getByRole('button', { name: 'Connect Zalo Bot' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/another webhook URL configured/i);
    expect(mocks.toastError).toHaveBeenCalledWith(expect.stringContaining('another webhook URL configured'));
  });
});
