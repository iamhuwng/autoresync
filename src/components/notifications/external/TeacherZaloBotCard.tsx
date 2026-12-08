import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  externalNotificationClient,
  type ClientTeacherBotHealth,
  type ClientTeacherBotState,
  type ClientTeacherBotStatus,
  type ClientTeacherBotWebhookState,
} from '@/services/externalNotifications';
import { toast } from '@/components/modern/ToastNotification';
import { FEATURE_IDS } from '@/config/featureRegistry';
import { useFeatureTracking } from '@/hooks/useFeatureTracking';
import { formatDeliveryTimestamp } from './externalNotificationUiHelpers';
import './ExternalNotificationPanel.css';

function getBotStateLabel(state: ClientTeacherBotState): string {
  switch (state) {
    case 'active':
      return 'Active';
    case 'pending_webhook':
      return 'Pending webhook';
    case 'revoked':
      return 'Disconnected';
  }
}

function getWebhookStateLabel(state: ClientTeacherBotWebhookState): string {
  switch (state) {
    case 'verified':
      return 'Webhook verified';
    case 'unregistered':
      return 'Webhook unregistered';
    case 'error':
      return 'Webhook error';
    case 'deleted':
      return 'Webhook deleted';
  }
}

function getBotHealthLabel(health: ClientTeacherBotHealth): string {
  switch (health) {
    case 'healthy':
      return 'Healthy';
    case 'invalid_token':
      return 'Invalid token';
    case 'webhook_error':
      return 'Webhook error';
    case 'unavailable':
      return 'Unavailable';
  }
}

function getBotErrorMessage(code: string | undefined, fallback: string): string {
  switch (code) {
    case 'BOT_IDENTITY_MISMATCH':
      return 'The new token belongs to a different Zalo Bot. Disconnect your current bot before connecting a different one.';
    case 'FOREIGN_WEBHOOK_CONFIGURED':
      return 'This Zalo Bot already has another webhook URL configured. Remove that webhook in Zalo Bot Manager before continuing.';
    case 'BOT_ALREADY_CLAIMED':
      return 'This Zalo Bot is already connected to another teacher account.';
    case 'INVALID_BOT_TOKEN':
      return 'Invalid Zalo Bot token. Check that you copied the complete token from Zalo Bot Manager.';
    case 'INVALID_BOT_LINK':
      return 'Bot link must be a valid https:// URL.';
    default:
      return fallback;
  }
}

function TeacherBotSetupGuide({
  open,
  onToggle,
}: {
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <div className="ext-notif-guide">
      <button
        type="button"
        className="ext-notif-link-btn"
        aria-expanded={open}
        onClick={onToggle}
      >
        {open ? 'Ẩn hướng dẫn tạo Zalo Bot' : 'Hướng dẫn từng bước tạo & kết nối Zalo Bot'}
      </button>
      {open ? (
        <ol className="ext-notif-guide__steps" data-testid="teacher-zalo-bot-guide">
          <li>
            Mở <strong>Zalo Bot Manager</strong>, tạo một Bot mới (hoặc chọn Bot dành riêng cho lớp học của bạn).
          </li>
          <li>
            Sao chép <strong>Bot Token</strong> trong phần cài đặt Bot. Nếu có liên kết chính thức dạng{' '}
            <code>https://...</code>, bạn có thể sao chép thêm để học sinh mở nhanh.
          </li>
          <li>
            Dán <strong>Bot Token</strong> vào ô bên trên rồi nhấn <strong>Connect Zalo Bot</strong>. LuyenTap sẽ tự
            động xác thực Bot và đăng ký webhook an toàn cho bạn.
          </li>
          <li>
            Lưu ý: không chia sẻ Bot Token cho người khác và không gắn cùng một Bot với webhook của hệ thống khác.
          </li>
        </ol>
      ) : null}
    </div>
  );
}

function TeacherBotConnectForm({
  busy,
  error,
  onSubmit,
}: {
  readonly busy: boolean;
  readonly error: string | null;
  readonly onSubmit: (botToken: string, botLink: string) => Promise<boolean>;
}) {
  const tokenId = useId();
  const linkId = useId();
  const [botToken, setBotToken] = useState('');
  const [botLink, setBotLink] = useState('');
  const [showToken, setShowToken] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const ok = await onSubmit(botToken, botLink);
    if (ok) {
      setBotToken('');
      setBotLink('');
      setShowToken(false);
    }
  };

  return (
    <form className="ext-notif-options" onSubmit={(e) => void handleSubmit(e)} data-testid="teacher-zalo-bot-connect-form">
      <div className="ext-notif-field">
        <label htmlFor={tokenId} className="ext-notif-label">
          Zalo Bot Token <span aria-hidden="true">*</span>
        </label>
        <div className="ext-notif-token-row">
          <input
            id={tokenId}
            type={showToken ? 'text' : 'password'}
            className="ext-notif-input"
            placeholder="Paste your Zalo Bot token"
            value={botToken}
            onChange={(e) => setBotToken(e.target.value)}
            disabled={busy}
            autoComplete="off"
            spellCheck={false}
          />
          <button
            type="button"
            className="ext-notif-btn ext-notif-btn--ghost"
            onClick={() => setShowToken((prev) => !prev)}
            disabled={busy}
            aria-label={showToken ? 'Hide Bot Token' : 'Show Bot Token'}
          >
            {showToken ? 'Hide' : 'Show'}
          </button>
        </div>
      </div>

      <div className="ext-notif-field">
        <label htmlFor={linkId} className="ext-notif-label">
          Official Zalo Bot Link (optional)
        </label>
        <input
          id={linkId}
          type="url"
          className="ext-notif-input"
          placeholder="https://..."
          value={botLink}
          onChange={(e) => setBotLink(e.target.value)}
          disabled={busy}
        />
      </div>

      {error ? (
        <div role="alert" className="ext-notif-notice ext-notif-notice--error">
          {error}
        </div>
      ) : null}

      <div className="ext-notif-repair__actions">
        <button type="submit" className="ext-notif-btn ext-notif-btn--primary" disabled={busy}>
          {busy ? 'Connecting...' : 'Connect Zalo Bot'}
        </button>
      </div>
    </form>
  );
}

function TeacherBotActiveDetails({
  bot,
  busyAction,
  actionError,
  onRecheck,
  onRotateToken,
  onDisconnect,
  onClearError,
}: {
  readonly bot: ClientTeacherBotStatus;
  readonly busyAction: 'recheck' | 'rotate' | 'disconnect' | null;
  readonly actionError: string | null;
  readonly onRecheck: () => Promise<void>;
  readonly onRotateToken: (newToken: string) => Promise<boolean>;
  readonly onDisconnect: () => Promise<boolean>;
  readonly onClearError: () => void;
}) {
  const rotateInputId = useId();
  const [showRotateForm, setShowRotateForm] = useState(false);
  const [newToken, setNewToken] = useState('');
  const [showNewToken, setShowNewToken] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const busy = busyAction !== null;

  const handleRotateSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const ok = await onRotateToken(newToken);
    if (ok) {
      setNewToken('');
      setShowNewToken(false);
      setShowRotateForm(false);
    }
  };

  return (
    <div className="ext-notif-preview__box" data-testid="teacher-zalo-bot-active">
      <div className="ext-notif-panel__header">
        <div>
          <strong>{bot.botDisplayName}</strong>
          {bot.botUsername ? <span className="ext-notif-muted"> (@{bot.botUsername})</span> : null}
        </div>
        <div className="ext-notif-pills-row">
          <span className={`ext-notif-pill ext-notif-pill--${bot.state}`}>
            {getBotStateLabel(bot.state)}
          </span>
          <span className={`ext-notif-pill ext-notif-pill--${bot.webhookState}`}>
            {getWebhookStateLabel(bot.webhookState)}
          </span>
          <span className={`ext-notif-pill ext-notif-pill--${bot.health}`}>
            {getBotHealthLabel(bot.health)}
          </span>
        </div>
      </div>

      <p className="ext-notif-muted">
        Last checked: {formatDeliveryTimestamp(bot.checkedAt)}
        {bot.lastSuccessfulAt ? ` • Last healthy: ${formatDeliveryTimestamp(bot.lastSuccessfulAt)}` : ''}
      </p>

      {bot.webhookCleanupError ? (
        <div role="alert" className="ext-notif-notice ext-notif-notice--warning">
          Webhook cleanup notice: {bot.webhookCleanupError}
        </div>
      ) : null}

      {actionError ? (
        <div role="alert" className="ext-notif-notice ext-notif-notice--error">
          {actionError}
        </div>
      ) : null}

      <div className="ext-notif-repair__actions">
        <button
          type="button"
          className="ext-notif-btn ext-notif-btn--secondary"
          disabled={busy}
          onClick={() => void onRecheck()}
        >
          {busyAction === 'recheck' ? 'Rechecking...' : 'Recheck'}
        </button>
        <button
          type="button"
          className="ext-notif-btn ext-notif-btn--secondary"
          disabled={busy}
          onClick={() => {
            onClearError();
            setConfirmDisconnect(false);
            setShowRotateForm((prev) => !prev);
          }}
        >
          {showRotateForm ? 'Close token rotation' : 'Rotate token'}
        </button>
        {!confirmDisconnect ? (
          <button
            type="button"
            className="ext-notif-btn ext-notif-btn--ghost"
            disabled={busy}
            onClick={() => {
              onClearError();
              setShowRotateForm(false);
              setConfirmDisconnect(true);
            }}
          >
            Disconnect bot
          </button>
        ) : null}
      </div>

      {showRotateForm ? (
        <form
          className="ext-notif-repair"
          onSubmit={(e) => void handleRotateSubmit(e)}
          data-testid="teacher-zalo-bot-rotate-form"
        >
          <div className="ext-notif-repair__title">Rotate Bot Token</div>
          <p className="ext-notif-repair__hint">
            Enter a regenerated token for the same Zalo Bot. To switch to a different bot, disconnect first.
          </p>
          <div className="ext-notif-field">
            <label htmlFor={rotateInputId} className="ext-notif-label">
              New Bot Token <span aria-hidden="true">*</span>
            </label>
            <div className="ext-notif-token-row">
              <input
                id={rotateInputId}
                type={showNewToken ? 'text' : 'password'}
                className="ext-notif-input"
                placeholder="Paste new token for this bot"
                value={newToken}
                onChange={(e) => setNewToken(e.target.value)}
                disabled={busy}
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                className="ext-notif-btn ext-notif-btn--ghost"
                onClick={() => setShowNewToken((prev) => !prev)}
                disabled={busy}
                aria-label={showNewToken ? 'Hide new Bot Token' : 'Show new Bot Token'}
              >
                {showNewToken ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>
          <div className="ext-notif-repair__actions">
            <button
              type="button"
              className="ext-notif-btn ext-notif-btn--ghost"
              disabled={busy}
              onClick={() => {
                setShowRotateForm(false);
                setNewToken('');
                onClearError();
              }}
            >
              Cancel
            </button>
            <button type="submit" className="ext-notif-btn ext-notif-btn--primary" disabled={busy}>
              {busyAction === 'rotate' ? 'Rotating...' : 'Save new token'}
            </button>
          </div>
        </form>
      ) : null}

      {confirmDisconnect ? (
        <div
          className="ext-notif-notice ext-notif-notice--warning"
          role="group"
          aria-label="Confirm disconnect teacher Zalo Bot"
          data-testid="teacher-zalo-bot-disconnect-confirm"
        >
          <p className="ext-notif-muted" style={{ marginBottom: '0.5rem' }}>
            Disconnect <strong>{bot.botDisplayName}</strong>? This invalidates all links tied to this bot connection.
            Class groups and saved groups will need to be re-linked, and students will need to confirm their private
            Zalo link again, even if you reconnect the same bot.
          </p>
          <div className="ext-notif-repair__actions">
            <button
              type="button"
              className="ext-notif-btn ext-notif-btn--ghost"
              disabled={busy}
              onClick={() => setConfirmDisconnect(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="ext-notif-btn ext-notif-btn--primary"
              disabled={busy}
              onClick={async () => {
                if (await onDisconnect()) setConfirmDisconnect(false);
              }}
            >
              {busyAction === 'disconnect' ? 'Disconnecting...' : 'Confirm disconnect'}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function TeacherZaloBotCardInner() {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.profile, { trackPageView: false });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [bot, setBot] = useState<ClientTeacherBotStatus | null>(null);
  const [connectBusy, setConnectBusy] = useState(false);
  const [busyAction, setBusyAction] = useState<'recheck' | 'rotate' | 'disconnect' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const reqIdRef = useRef(0);

  const loadStatus = useCallback(async () => {
    const reqId = ++reqIdRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await externalNotificationClient.getTeacherBotStatus();
      if (reqId !== reqIdRef.current) return;
      if (res.status === 'ok') {
        setBot(res.data);
      } else if (res.status === 'empty') {
        setBot(null);
      } else {
        setLoadError(res.error);
      }
    } catch (err) {
      if (reqId !== reqIdRef.current) return;
      setLoadError(err instanceof Error && err.message ? err.message : 'Could not load Zalo Bot status.');
    } finally {
      if (reqId === reqIdRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
    return () => {
      reqIdRef.current += 1;
    };
  }, [loadStatus]);

  const handleConnect = async (rawToken: string, rawLink: string): Promise<boolean> => {
    const trimmedToken = rawToken.trim();
    const trimmedLink = rawLink.trim();
    if (!trimmedToken) {
      const message = 'Enter your Zalo Bot token before connecting.';
      setActionError(message);
      toast.error(message);
      return false;
    }
    setActionError(null);
    setConnectBusy(true);
    trackAction('teacherZaloBotConnect');
    try {
      const res = await externalNotificationClient.connectTeacherBot({
        botToken: trimmedToken,
        ...(trimmedLink ? { botLink: trimmedLink } : {}),
      });
      if (!res.ok) {
        const message = getBotErrorMessage(res.code, res.error || 'Could not connect Zalo Bot.');
        setActionError(message);
        toast.error(message);
        return false;
      }
      setBot(res.bot);
      if (res.bot.state === 'active') {
        toast.success(`Connected Zalo Bot "${res.bot.botDisplayName}".`);
      } else {
        toast.warning(`Zalo Bot "${res.bot.botDisplayName}" is pending webhook verification.`);
      }
      return true;
    } catch (err) {
      const message = err instanceof Error && err.message ? err.message : 'Could not connect Zalo Bot.';
      setActionError(message);
      toast.error(message);
      return false;
    } finally {
      setConnectBusy(false);
    }
  };

  const handleRecheck = async () => {
    setActionError(null);
    setBusyAction('recheck');
    trackAction('teacherZaloBotRecheck');
    try {
      const res = await externalNotificationClient.recheckTeacherBot();
      if (!res.ok) {
        const message = res.error || 'Could not recheck Zalo Bot health.';
        setActionError(message);
        toast.error(message);
        return;
      }
      setBot(res.bot);
      if (res.bot.health === 'healthy' && res.bot.webhookState === 'verified') {
        toast.success(`Zalo Bot "${res.bot.botDisplayName}" is healthy and webhook is verified.`);
      } else {
        toast.warning(`Zalo Bot check reported: ${getBotHealthLabel(res.bot.health)}.`);
      }
    } catch (err) {
      const message = err instanceof Error && err.message ? err.message : 'Could not recheck Zalo Bot health.';
      setActionError(message);
      toast.error(message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRotateToken = async (rawToken: string): Promise<boolean> => {
    const trimmedToken = rawToken.trim();
    if (!trimmedToken) {
      const message = 'Enter the new Zalo Bot token before rotating.';
      setActionError(message);
      toast.error(message);
      return false;
    }
    setActionError(null);
    setBusyAction('rotate');
    trackAction('teacherZaloBotRotateToken');
    try {
      const res = await externalNotificationClient.rotateTeacherBotToken({ botToken: trimmedToken });
      if (!res.ok) {
        const message = getBotErrorMessage(res.code, res.error || 'Could not rotate Zalo Bot token.');
        setActionError(message);
        toast.error(message);
        return false;
      }
      setBot(res.bot);
      toast.success(`Rotated token for Zalo Bot "${res.bot.botDisplayName}".`);
      return true;
    } catch (err) {
      const message = err instanceof Error && err.message ? err.message : 'Could not rotate Zalo Bot token.';
      setActionError(message);
      toast.error(message);
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisconnect = async (): Promise<boolean> => {
    setActionError(null);
    setBusyAction('disconnect');
    trackAction('teacherZaloBotDisconnect');
    try {
      const res = await externalNotificationClient.disconnectTeacherBot();
      if (!res.ok) {
        const message = res.error || 'Could not disconnect Zalo Bot.';
        setActionError(message);
        toast.error(message);
        return false;
      }
      setBot(res.bot);
      if (res.bot.webhookCleanupError) {
        toast.warning('Disconnected Zalo Bot locally, but webhook cleanup reported a warning.');
      } else {
        toast.success('Disconnected your Zalo Bot.');
      }
      return true;
    } catch (err) {
      const message = err instanceof Error && err.message ? err.message : 'Could not disconnect Zalo Bot.';
      setActionError(message);
      toast.error(message);
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const isActive = bot?.state === 'active';
  const headerPillClass = isActive
    ? 'verified'
    : bot?.state === 'pending_webhook'
      ? 'pending_webhook'
      : 'unlinked';
  const headerPillLabel = isActive
    ? 'Connected'
    : bot?.state === 'pending_webhook'
      ? 'Pending webhook'
      : bot?.state === 'revoked'
        ? 'Disconnected'
        : 'Not connected';

  return (
    <section
      className="ext-notif-panel"
      aria-label="Teacher Zalo Bot setup"
      data-testid="teacher-zalo-bot-card"
    >
      <div className="ext-notif-panel__header">
        <h3 className="ext-notif-panel__title">My Zalo Bot (BYO)</h3>
        {!loading && !loadError ? (
          <span
            className={`ext-notif-pill ext-notif-pill--${headerPillClass}`}
            data-testid="teacher-zalo-bot-status-pill"
          >
            {headerPillLabel}
          </span>
        ) : null}
      </div>

      <p className="ext-notif-muted">
        Connect your own Zalo Bot once here so LuyenTap can link your class groups, saved groups, and enrolled students
        via one-time link codes.
      </p>

      {loading ? (
        <p role="status" className="ext-notif-muted">Loading Zalo Bot status...</p>
      ) : loadError ? (
        <div role="alert" className="ext-notif-notice ext-notif-notice--warning">
          <div className="ext-notif-readiness__error-row">
            <span>{loadError}</span>
            <button type="button" className="ext-notif-btn ext-notif-btn--ghost" onClick={() => void loadStatus()}>
              Retry
            </button>
          </div>
        </div>
      ) : bot?.state === 'pending_webhook' ? (
        <div className="ext-notif-preview__box">
          <strong>{bot.botDisplayName}</strong>
          <p className="ext-notif-muted">Webhook verification is in progress. Refresh to check if your bot is ready.</p>
          <button
            type="button"
            className="ext-notif-btn ext-notif-btn--secondary"
            onClick={() => {
              trackAction('teacherZaloBotRefreshStatus');
              void loadStatus();
            }}
          >
            Refresh status
          </button>
        </div>
      ) : bot?.state === 'active' ? (
        <TeacherBotActiveDetails
          bot={bot}
          busyAction={busyAction}
          actionError={actionError}
          onRecheck={handleRecheck}
          onRotateToken={handleRotateToken}
          onDisconnect={handleDisconnect}
          onClearError={() => setActionError(null)}
        />
      ) : (
        <div className="ext-notif-preview__box">
          {bot?.webhookCleanupError ? (
            <div role="alert" className="ext-notif-notice ext-notif-notice--warning">
              Previous webhook cleanup notice: {bot.webhookCleanupError}
            </div>
          ) : null}
          <TeacherBotConnectForm busy={connectBusy} error={actionError} onSubmit={handleConnect} />
          <TeacherBotSetupGuide
            open={guideOpen}
            onToggle={() => {
              const next = !guideOpen;
              setGuideOpen(next);
              trackAction('teacherZaloBotGuideToggled', { open: next });
            }}
          />
        </div>
      )}
    </section>
  );
}

export function TeacherZaloBotCard() {
  if (!externalNotificationClient.isEnabled()) {
    return null;
  }
  return <TeacherZaloBotCardInner />;
}
