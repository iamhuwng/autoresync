import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  externalNotificationClient,
  type ClientGroupEntityKind,
  type ClientIssuedLinkCode,
  type ClientLinkCodeSession,
  type GroupConnection,
} from '@/services/externalNotifications';
import { toast } from '@/components/modern/ToastNotification';
import { FEATURE_IDS } from '@/config/featureRegistry';
import { ROUTES } from '@/constants/routes';
import { useClipboard } from '@/core/platform/hooks/useClipboard';
import { useFeatureTracking } from '@/hooks/useFeatureTracking';
import { formatDeliveryTimestamp } from './externalNotificationUiHelpers';

export interface GroupLinkCodeFlowProps {
  readonly targetKind: ClientGroupEntityKind;
  readonly entityId: string;
  readonly defaultDisplayName?: string;
  readonly trackingFeatureId?: typeof FEATURE_IDS.classes | typeof FEATURE_IDS.homework;
  readonly disabled?: boolean;
  readonly onBusyChange?: (busy: boolean) => void;
  readonly onLinked: (connection: GroupConnection) => void;
  readonly onCancel?: () => void;
}

type FlowStep = 'idle' | 'pending_message' | 'awaiting_confirmation' | 'expired';

const POLL_INTERVAL_MS = 3000;

function formatCountdown(expiresAt: number, nowMs: number): string {
  const remainingSec = Math.max(0, Math.ceil((expiresAt - nowMs) / 1000));
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function GroupLinkCodeFlow({
  targetKind,
  entityId,
  defaultDisplayName = '',
  trackingFeatureId = FEATURE_IDS.homework,
  disabled = false,
  onBusyChange,
  onLinked,
  onCancel,
}: GroupLinkCodeFlowProps) {
  const { trackAction } = useFeatureTracking(trackingFeatureId, { trackPageView: false });
  const { writeText } = useClipboard();
  const labelInputId = useId();
  const isClassFeature = trackingFeatureId === FEATURE_IDS.classes;

  const [displayName, setDisplayName] = useState(defaultDisplayName);
  const [step, setStep] = useState<FlowStep>('idle');
  const [issued, setIssued] = useState<ClientIssuedLinkCode | null>(null);
  const [session, setSession] = useState<ClientLinkCodeSession | null>(null);
  const [botRequiredMessage, setBotRequiredMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'issuing' | 'checking' | 'confirming' | 'cancelling' | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const mountedRef = useRef(true);
  const pollInFlightRef = useRef(false);
  const generationRef = useRef(0);
  const activeSessionIdRef = useRef<string | null>(null);
  const expiresAtRef = useRef(0);
  const activeSessionId = issued?.codeSessionId ?? null;
  activeSessionIdRef.current = activeSessionId;
  expiresAtRef.current = session?.expiresAt ?? issued?.expiresAt ?? 0;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      generationRef.current += 1;
    };
  }, []);

  useEffect(() => {
    onBusyChange?.(busy !== null);
  }, [busy, onBusyChange]);

  useEffect(() => {
    generationRef.current += 1;
    pollInFlightRef.current = false;
    setDisplayName(defaultDisplayName);
    setStep('idle');
    setIssued(null);
    setSession(null);
    setBotRequiredMessage(null);
    setError(null);
    setBusy(null);
  }, [targetKind, entityId, defaultDisplayName]);

  const activeExpiresAt = session?.expiresAt ?? issued?.expiresAt ?? 0;

  const checkSessionOnce = useCallback(
    async (sessionId: string, manual: boolean) => {
      if (pollInFlightRef.current) return;
      if (expiresAtRef.current > 0 && Date.now() > expiresAtRef.current) {
        setStep('expired');
        return;
      }
      const gen = generationRef.current;
      pollInFlightRef.current = true;
      if (manual) {
        setBusy('checking');
        setError(null);
        trackAction(
          isClassFeature ? 'classExternalNotificationCheckLinkCode' : 'externalNotificationCheckLinkCode',
          { targetKind, entityId },
        );
      }
      try {
        const res = await externalNotificationClient.getLinkCodeSession(sessionId);
        if (!mountedRef.current || gen !== generationRef.current || sessionId !== activeSessionIdRef.current) return;
        if (res.status !== 'ok') {
          if (manual) setError(res.error);
          return;
        }
        setSession(res.data);
        if (res.data.status === 'awaiting_confirmation') {
          setStep('awaiting_confirmation');
        } else if (res.data.status === 'expired') {
          setStep('expired');
        } else if (res.data.status === 'cancelled') {
          generationRef.current += 1;
          pollInFlightRef.current = false;
          // A manual check owns the busy state; an automatic poll may overlap a cancel request.
          if (manual) setBusy(null);
          setStep('idle');
          setIssued(null);
          setSession(null);
        }
      } catch (err) {
        if (mountedRef.current && gen === generationRef.current && manual) {
          setError(err instanceof Error && err.message ? err.message : 'Could not check link status.');
        }
      } finally {
        if (gen === generationRef.current) {
          pollInFlightRef.current = false;
          if (mountedRef.current && manual) setBusy(null);
        }
      }
    },
    [entityId, isClassFeature, targetKind, trackAction],
  );

  const checkSessionRef = useRef(checkSessionOnce);
  checkSessionRef.current = checkSessionOnce;

  // Rule 6: only stable identifiers in interval deps; hot values read via refs.
  useEffect(() => {
    if (step !== 'pending_message' || !activeSessionId) return undefined;
    const id = setInterval(() => {
      void checkSessionRef.current(activeSessionId, false);
    }, POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [step, activeSessionId]);

  useEffect(() => {
    if ((step !== 'pending_message' && step !== 'awaiting_confirmation') || !activeSessionId || !activeExpiresAt) {
      return undefined;
    }
    const id = setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      if (now > activeExpiresAt) {
        setStep('expired');
      }
    }, 1000);
    return () => clearInterval(id);
  }, [step, activeSessionId, activeExpiresAt]);

  const handleIssueCode = async () => {
    const gen = ++generationRef.current;
    pollInFlightRef.current = false;
    setError(null);
    setBotRequiredMessage(null);
    setBusy('issuing');
    trackAction(
      isClassFeature ? 'classExternalNotificationIssueLinkCode' : 'externalNotificationIssueLinkCode',
      { targetKind, entityId },
    );
    try {
      const trimmedLabel = displayName.trim();
      const res = await externalNotificationClient.issueLinkCode({
        targetType: targetKind === 'class' ? 'class_group' : 'saved_group',
        targetId: entityId,
        ...(trimmedLabel ? { displayName: trimmedLabel } : {}),
      });
      if (!mountedRef.current || gen !== generationRef.current) return;
      if (!res.ok) {
        if (res.code === 'TEACHER_BOT_REQUIRED') {
          setIssued(null);
          setSession(null);
          setStep('idle');
          setBotRequiredMessage(
            res.error || 'Connect your Zalo Bot in Profile before generating a group link code.',
          );
          return;
        }
        const message = res.error || 'Could not generate a group link code.';
        setError(message);
        toast.error(message);
        return;
      }
      setIssued(res);
      setSession(null);
      setNowMs(Date.now());
      setStep('pending_message');
    } catch (err) {
      if (!mountedRef.current || gen !== generationRef.current) return;
      const message = err instanceof Error && err.message ? err.message : 'Could not generate a group link code.';
      setError(message);
      toast.error(message);
    } finally {
      if (mountedRef.current && gen === generationRef.current) setBusy(null);
    }
  };

  const handleCopyCode = async () => {
    if (!issued) return;
    const copied = await writeText(issued.displayCode).catch(() => false);
    trackAction(
      isClassFeature ? 'classExternalNotificationCopyLinkCode' : 'externalNotificationCopyLinkCode',
      { targetKind, entityId, copied },
    );
    if (copied) {
      toast.success('Copied group link code.');
    } else {
      toast.info(`Copy this link code manually: ${issued.displayCode}`);
    }
  };

  const handleCancelSession = async () => {
    if (!activeSessionId) {
      setStep('idle');
      return;
    }
    const gen = generationRef.current;
    setError(null);
    setBusy('cancelling');
    trackAction(
      isClassFeature ? 'classExternalNotificationCancelLinkCode' : 'externalNotificationCancelLinkCode',
      { targetKind, entityId },
    );
    try {
      const res = await externalNotificationClient.cancelLinkCodeSession(activeSessionId);
      if (!mountedRef.current || gen !== generationRef.current) return;
      if (!res.ok) {
        const message = res.error || 'Could not cancel link code.';
        setError(message);
        toast.error(message);
        return;
      }
      generationRef.current += 1;
      pollInFlightRef.current = false;
      toast.info('Cancelled group link code.');
      setIssued(null);
      setSession(null);
      setStep('idle');
    } catch (err) {
      if (!mountedRef.current || gen !== generationRef.current) return;
      const message = err instanceof Error && err.message ? err.message : 'Could not cancel link code.';
      setError(message);
      toast.error(message);
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  };

  const handleConfirm = async () => {
    if (!activeSessionId) return;
    const gen = generationRef.current;
    setError(null);
    setBusy('confirming');
    trackAction(
      isClassFeature ? 'classExternalNotificationConfirmLinkCode' : 'externalNotificationConfirmLinkCode',
      { targetKind, entityId },
    );
    try {
      const res = await externalNotificationClient.confirmLinkCodeSession(activeSessionId);
      if (!mountedRef.current || gen !== generationRef.current) return;
      if (!res.ok) {
        if (res.code === 'LINK_SESSION_EXPIRED') {
          setStep('expired');
        }
        const message = res.error || 'Could not confirm group link.';
        setError(message);
        toast.error(message);
        return;
      }
      generationRef.current += 1;
      pollInFlightRef.current = false;
      const conn = res.connection as GroupConnection;
      const label = conn.displayName || displayName.trim() || entityId;
      toast.success(`Linked Zalo group "${label}".`);
      setIssued(null);
      setSession(null);
      setStep('idle');
      onLinked(conn);
    } catch (err) {
      if (!mountedRef.current || gen !== generationRef.current) return;
      const message = err instanceof Error && err.message ? err.message : 'Could not confirm group link.';
      setError(message);
      toast.error(message);
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  };

  const botName = session?.botDisplayName || issued?.botDisplayName || 'your Zalo Bot';
  const isBusy = disabled || busy !== null;

  return (
    <div className="ext-notif-options" data-testid="group-link-code-flow">
      {step === 'idle' ? (
        <>
          <div className="ext-notif-field">
            <label htmlFor={labelInputId} className="ext-notif-label">
              Group label (optional)
            </label>
            <input
              id={labelInputId}
              type="text"
              className="ext-notif-input"
              placeholder="e.g. Class 10A Zalo"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              disabled={isBusy}
            />
          </div>

          {botRequiredMessage ? (
            <div
              role="alert"
              className="ext-notif-notice ext-notif-notice--warning"
              data-testid="teacher-bot-required-prompt"
            >
              <p className="ext-notif-muted" style={{ marginBottom: '0.5rem' }}>
                {botRequiredMessage}
              </p>
              <a
                href={ROUTES.PROFILE}
                target="_blank"
                rel="noopener noreferrer"
                className="ext-notif-btn ext-notif-btn--secondary"
              >
                Connect Zalo Bot in Profile
              </a>
            </div>
          ) : null}

          {error ? (
            <p role="alert" className="ext-notif-field-error">
              {error}
            </p>
          ) : null}

          <div className="ext-notif-repair__actions">
            {onCancel ? (
              <button
                type="button"
                className="ext-notif-btn ext-notif-btn--ghost"
                onClick={onCancel}
                disabled={isBusy}
              >
                Cancel
              </button>
            ) : null}
            <button
              type="button"
              className="ext-notif-btn ext-notif-btn--primary"
              onClick={() => void handleIssueCode()}
              disabled={isBusy}
            >
              {busy === 'issuing' ? 'Generating code...' : 'Generate group link code'}
            </button>
          </div>
        </>
      ) : null}

      {step === 'pending_message' && issued ? (
        <div className="ext-notif-preview__box" data-testid="group-link-pending-step">
          <div className="ext-notif-panel__header">
            <strong>Step 1 of 2: Send code in your Zalo group</strong>
            <span className="ext-notif-pill ext-notif-pill--pending_confirmation" data-testid="group-link-countdown">
              Expires in {formatCountdown(activeExpiresAt, nowMs)}
            </span>
          </div>

          <div className="ext-notif-code-box">
            <code className="ext-notif-code-value" data-testid="group-link-code-value">
              {issued.displayCode}
            </code>
            <button
              type="button"
              className="ext-notif-btn ext-notif-btn--secondary"
              onClick={() => void handleCopyCode()}
              disabled={isBusy}
            >
              Copy code
            </button>
          </div>

          <p className="ext-notif-muted">
            Add <strong>{botName}</strong> to your Zalo group, have the group owner approve it, then select{' '}
            <strong>{botName}</strong> from Zalo&apos;s <code>@</code> mention picker and send{' '}
            <code>{issued.displayCode}</code> in that group.
          </p>
          <p role="status" className="ext-notif-inline-note">
            Waiting for LuyenTap to receive the code from your Zalo group...
          </p>

          {error ? (
            <p role="alert" className="ext-notif-field-error">
              {error}
            </p>
          ) : null}

          <div className="ext-notif-repair__actions">
            <button
              type="button"
              className="ext-notif-btn ext-notif-btn--ghost"
              onClick={() => void handleCancelSession()}
              disabled={isBusy}
            >
              {busy === 'cancelling' ? 'Cancelling...' : 'Cancel'}
            </button>
            <button
              type="button"
              className="ext-notif-btn ext-notif-btn--secondary"
              onClick={() => void checkSessionOnce(issued.codeSessionId, true)}
              disabled={isBusy}
            >
              {busy === 'checking' ? 'Checking...' : 'Check now'}
            </button>
          </div>
        </div>
      ) : null}

      {step === 'awaiting_confirmation' && session ? (
        <div className="ext-notif-preview__box" data-testid="group-link-receipt-card">
          <div className="ext-notif-panel__header">
            <strong>Step 2 of 2: Confirm group link</strong>
            <span className="ext-notif-pill ext-notif-pill--pending_confirmation">
              Expires in {formatCountdown(activeExpiresAt, nowMs)}
            </span>
          </div>

          <p className="ext-notif-muted">
            <strong>{session.candidateLabel || 'Group message received'}</strong>
            {session.receiptSentAt
              ? ` • Receipt sent: ${formatDeliveryTimestamp(session.receiptSentAt)}`
              : session.capturedAt
                ? ` • Code received: ${formatDeliveryTimestamp(session.capturedAt)}`
                : ''}
          </p>
          <p className="ext-notif-muted">
            Verify that LuyenTap&apos;s generic receipt message appeared in the intended Zalo group before confirming.
          </p>

          {error ? (
            <p role="alert" className="ext-notif-field-error">
              {error}
            </p>
          ) : null}

          <div className="ext-notif-repair__actions">
            <button
              type="button"
              className="ext-notif-btn ext-notif-btn--ghost"
              onClick={() => void handleCancelSession()}
              disabled={isBusy}
            >
              {busy === 'cancelling' ? 'Cancelling...' : 'Cancel'}
            </button>
            <button
              type="button"
              className="ext-notif-btn ext-notif-btn--primary"
              onClick={() => void handleConfirm()}
              disabled={isBusy}
            >
              {busy === 'confirming' ? 'Confirming...' : 'Confirm group link'}
            </button>
          </div>
        </div>
      ) : null}

      {step === 'expired' ? (
        <div className="ext-notif-notice ext-notif-notice--warning" data-testid="group-link-expired-box">
          <p className="ext-notif-muted" style={{ marginBottom: '0.5rem' }}>
            This group link code has expired. Generate a new code to continue linking.
          </p>
          <div className="ext-notif-repair__actions">
            {onCancel ? (
              <button
                type="button"
                className="ext-notif-btn ext-notif-btn--ghost"
                onClick={onCancel}
                disabled={isBusy}
              >
                Cancel
              </button>
            ) : null}
            <button
              type="button"
              className="ext-notif-btn ext-notif-btn--primary"
              onClick={() => void handleIssueCode()}
              disabled={isBusy}
            >
              {busy === 'issuing' ? 'Generating code...' : 'Generate new code'}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
