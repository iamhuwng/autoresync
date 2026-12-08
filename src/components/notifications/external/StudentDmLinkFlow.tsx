import { useCallback, useEffect, useRef, useState } from 'react';
import {
  externalNotificationClient,
  type ClientIssuedLinkCode,
  type ClientLinkCodeSession,
  type ConnectionStatus,
  type StudentPrivateConnection,
} from '@/services/externalNotifications';
import { toast } from '@/components/modern/ToastNotification';
import { FEATURE_IDS } from '@/config/featureRegistry';
import { useClipboard } from '@/core/platform/hooks/useClipboard';
import { useFeatureTracking } from '@/hooks/useFeatureTracking';
import { formatDeliveryTimestamp } from './externalNotificationUiHelpers';

export interface StudentDmLinkFlowProps {
  readonly teacherId: string;
  readonly teacherLabel: string;
  readonly botDisplayName?: string;
  readonly botLink?: string;
  readonly teacherBotConnectionId?: string;
  readonly initialStatus: ConnectionStatus;
  readonly disabled?: boolean;
  readonly onBusyChange?: (busy: boolean) => void;
  readonly onLinked: (connection: StudentPrivateConnection) => void;
}

type FlowStep = 'idle' | 'pending_message' | 'awaiting_confirmation' | 'expired';
type BusyState = 'issuing' | 'checking' | 'confirming' | 'cancelling' | null;

const POLL_INTERVAL_MS = 3000;

function formatCountdown(expiresAt: number, nowMs: number): string {
  const remainingSec = Math.max(0, Math.ceil((expiresAt - nowMs) / 1000));
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

const ALLOWED_ZALO_HOST_PATTERN = /(^|\.)(zalo\.me|zalo\.vn|zaloapp\.com|zalo\.bot)$/i;

function getSafeZaloBotUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (!ALLOWED_ZALO_HOST_PATTERN.test(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function StudentDmLinkFlow({
  teacherId,
  teacherLabel,
  botDisplayName,
  botLink,
  teacherBotConnectionId,
  initialStatus,
  disabled = false,
  onBusyChange,
  onLinked,
}: StudentDmLinkFlowProps) {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.profile, { trackPageView: false });
  const { writeText } = useClipboard();

  const [step, setStep] = useState<FlowStep>('idle');
  const [issued, setIssued] = useState<ClientIssuedLinkCode | null>(null);
  const [session, setSession] = useState<ClientLinkCodeSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<BusyState>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const mountedRef = useRef(true);
  const pollInFlightRef = useRef(false);
  const generationRef = useRef(0);
  const sessionMutationRef = useRef<number | null>(null);
  const activeSessionIdRef = useRef<string | null>(null);
  const expiresAtRef = useRef(0);
  const onBusyChangeRef = useRef(onBusyChange);
  onBusyChangeRef.current = onBusyChange;

  const activeSessionId = issued?.codeSessionId ?? null;
  const activeExpiresAt = session?.expiresAt ?? issued?.expiresAt ?? 0;
  activeSessionIdRef.current = activeSessionId;
  expiresAtRef.current = activeExpiresAt;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      generationRef.current += 1;
      onBusyChangeRef.current?.(false);
    };
  }, []);

  useEffect(() => {
    onBusyChangeRef.current?.(busy !== null);
  }, [busy]);

  useEffect(() => {
    generationRef.current += 1;
    pollInFlightRef.current = false;
    sessionMutationRef.current = null;
    setStep('idle');
    setIssued(null);
    setSession(null);
    setError(null);
    setBusy(null);
  }, [teacherId]);

  const checkSessionOnce = useCallback(
    async (sessionId: string, manual: boolean) => {
      if (pollInFlightRef.current || sessionMutationRef.current !== null) return;
      if (expiresAtRef.current > 0 && Date.now() > expiresAtRef.current) {
        setStep('expired');
        return;
      }
      const gen = generationRef.current;
      pollInFlightRef.current = true;
      if (manual) {
        setBusy('checking');
        setError(null);
        trackAction('studentExternalNotificationCheckLinkCode', { teacherId });
      }
      try {
        const res = await externalNotificationClient.getLinkCodeSession(sessionId);
        if (!mountedRef.current || gen !== generationRef.current || sessionId !== activeSessionIdRef.current) {
          return;
        }
        if (res.status !== 'ok') {
          if (manual) setError(res.error);
          return;
        }
        setSession(res.data);
        if (res.data.status === 'awaiting_confirmation') {
          const expiresAt = res.data.expiresAt || expiresAtRef.current;
          setStep(Date.now() <= expiresAt ? 'awaiting_confirmation' : 'expired');
        } else if (res.data.status === 'expired') {
          setStep('expired');
        } else if (res.data.status === 'cancelled') {
          generationRef.current += 1;
          pollInFlightRef.current = false;
          setBusy(null);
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
    [teacherId, trackAction],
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
    setBusy('issuing');
    trackAction('studentExternalNotificationIssueLinkCode', { teacherId });
    try {
      const res = await externalNotificationClient.issueLinkCode({
        targetType: 'student_dm',
        teacherId,
      });
      if (!mountedRef.current || gen !== generationRef.current) return;
      if (!res.ok) {
        const message = res.error || 'Could not generate a Zalo link code.';
        if (res.code === 'TEACHER_BOT_REQUIRED' || res.code === 'STUDENT_NOT_ENROLLED') {
          setIssued(null);
          setSession(null);
          setStep('idle');
        }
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
      const message = err instanceof Error && err.message ? err.message : 'Could not generate a Zalo link code.';
      setError(message);
      toast.error(message);
    } finally {
      if (mountedRef.current && gen === generationRef.current) setBusy(null);
    }
  };

  const handleCopyCode = async () => {
    if (!issued) return;
    const copied = await writeText(issued.displayCode).catch(() => false);
    trackAction('studentExternalNotificationCopyLinkCode', { teacherId, copied });
    if (copied) {
      toast.success('Copied Zalo link code.');
    } else {
      toast.info(`Copy this link code manually: ${issued.displayCode}`);
    }
  };

  const handleCancelSession = async () => {
    if (!activeSessionId) {
      setStep('idle');
      setError(null);
      return;
    }
    const gen = ++generationRef.current;
    pollInFlightRef.current = false;
    sessionMutationRef.current = gen;
    setError(null);
    setBusy('cancelling');
    trackAction('studentExternalNotificationCancelLinkCode', { teacherId });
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
      setBusy(null);
      toast.info('Cancelled Zalo link code.');
      setIssued(null);
      setSession(null);
      setStep('idle');
    } catch (err) {
      if (!mountedRef.current || gen !== generationRef.current) return;
      const message = err instanceof Error && err.message ? err.message : 'Could not cancel link code.';
      setError(message);
      toast.error(message);
    } finally {
      if (sessionMutationRef.current === gen) sessionMutationRef.current = null;
      if (mountedRef.current && gen === generationRef.current) setBusy(null);
    }
  };

  const completeConfirmedLink = (conn: StudentPrivateConnection) => {
    generationRef.current += 1;
    pollInFlightRef.current = false;
    setBusy(null);
    toast.success(`Turned on private Zalo notifications for ${teacherLabel}.`);
    setIssued(null);
    setSession(null);
    setStep('idle');
    onLinked(conn);
  };

  const recheckIfAlreadyConfirmed = async (sessionId: string, gen: number): Promise<boolean> => {
    try {
      const recheck = await externalNotificationClient.getLinkCodeSession(sessionId);
      if (!mountedRef.current || gen !== generationRef.current) return true;
      if (recheck.status === 'ok' && recheck.data.status === 'confirmed') {
        completeConfirmedLink({
          status: 'verified',
          teacherBotConnectionId: recheck.data.teacherBotConnectionId,
          confirmedByStudentAt: recheck.data.confirmedAt ?? Date.now(),
        });
        return true;
      }
    } catch {
      // Fall through to showing the original confirmation error.
    }
    return false;
  };

  const handleConfirm = async () => {
    if (!activeSessionId) return;
    const sessionId = activeSessionId;
    const gen = ++generationRef.current;
    pollInFlightRef.current = false;
    sessionMutationRef.current = gen;
    setError(null);
    setBusy('confirming');
    trackAction('studentExternalNotificationConfirm', { teacherId });
    try {
      const res = await externalNotificationClient.confirmLinkCodeSession(sessionId);
      if (!mountedRef.current || gen !== generationRef.current) return;
      if (!res.ok) {
        if (res.code === 'LINK_SESSION_EXPIRED') {
          setStep('expired');
        } else if (res.code === 'TEACHER_BOT_REQUIRED' || res.code === 'STUDENT_NOT_ENROLLED') {
          setIssued(null);
          setSession(null);
          setStep('idle');
        } else if (await recheckIfAlreadyConfirmed(sessionId, gen)) {
          return;
        }
        const message = res.error || 'Could not turn on private Zalo notifications.';
        setError(message);
        toast.error(message);
        return;
      }
      completeConfirmedLink(res.connection as StudentPrivateConnection);
    } catch (err) {
      if (!mountedRef.current || gen !== generationRef.current) return;
      if (await recheckIfAlreadyConfirmed(sessionId, gen)) return;
      const message =
        err instanceof Error && err.message ? err.message : 'Could not turn on private Zalo notifications.';
      setError(message);
      toast.error(message);
    } finally {
      if (sessionMutationRef.current === gen) sessionMutationRef.current = null;
      if (mountedRef.current && gen === generationRef.current) setBusy(null);
    }
  };

  const botName = session?.botDisplayName || issued?.botDisplayName || botDisplayName || `${teacherLabel}'s Zalo Bot`;
  const rowBotLink = !issued || issued.teacherBotConnectionId === teacherBotConnectionId ? botLink : undefined;
  const safeBotUrl = getSafeZaloBotUrl(session?.botLink ?? issued?.botLink ?? rowBotLink);
  const isBusy = disabled || busy !== null;

  return (
    <div className="stu-ext-dm-flow" data-testid={`student-dm-link-flow-${teacherId}`}>
      {step === 'idle' ? (
        <>
          {error ? (
            <div role="alert" className="ext-notif-notice ext-notif-notice--error">
              {error}
            </div>
          ) : null}
          <div className="stu-ext-actions">
            <button
              type="button"
              className="stu-ext-btn stu-ext-btn--primary"
              onClick={() => void handleIssueCode()}
              disabled={isBusy}
            >
              {busy === 'issuing'
                ? 'Generating code...'
                : initialStatus === 'expired'
                  ? 'Relink Zalo'
                  : 'Connect Zalo'}
            </button>
          </div>
        </>
      ) : null}

      {step === 'pending_message' && issued ? (
        <div className="stu-ext-flow-box" data-testid={`student-dm-pending-${teacherId}`}>
          <div className="stu-ext-status-row">
            <strong>Step 1 of 2: Send code in Zalo</strong>
            <span
              className="ext-notif-pill ext-notif-pill--pending_confirmation"
              data-testid={`student-dm-countdown-${teacherId}`}
            >
              Expires in {formatCountdown(activeExpiresAt, nowMs)}
            </span>
          </div>

          <div className="ext-notif-code-box stu-ext-code-box">
            <code className="ext-notif-code-value stu-ext-code-value" data-testid={`student-dm-code-${teacherId}`}>
              {issued.displayCode}
            </code>
            <button
              type="button"
              className="stu-ext-btn stu-ext-btn--outline"
              onClick={() => void handleCopyCode()}
              disabled={isBusy}
            >
              Copy code
            </button>
          </div>

          <p className="stu-ext-muted">
            Open a private chat with <strong>{botName}</strong> in Zalo and send <code>{issued.displayCode}</code>.
          </p>

          {safeBotUrl ? (
            <div className="stu-ext-actions">
              <a
                href={safeBotUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="stu-ext-btn stu-ext-btn--outline"
                data-testid={`student-dm-bot-link-${teacherId}`}
                onClick={() => trackAction('studentExternalNotificationOpenBotLink', { teacherId })}
              >
                Open in Zalo
              </a>
            </div>
          ) : null}

          <p role="status" className="stu-ext-inline-status">
            Waiting for LuyenTap to receive your code from Zalo...
          </p>

          {error ? (
            <div role="alert" className="ext-notif-notice ext-notif-notice--error">
              {error}
            </div>
          ) : null}

          <div className="stu-ext-actions">
            <button
              type="button"
              className="stu-ext-btn stu-ext-btn--outline"
              onClick={() => void checkSessionOnce(issued.codeSessionId, true)}
              disabled={isBusy}
            >
              {busy === 'checking' ? 'Checking...' : 'Check now'}
            </button>
            <button
              type="button"
              className="stu-ext-btn stu-ext-btn--outline"
              onClick={() => void handleCancelSession()}
              disabled={isBusy}
            >
              {busy === 'cancelling' ? 'Cancelling...' : 'Cancel'}
            </button>
          </div>
        </div>
      ) : null}

      {step === 'awaiting_confirmation' && session ? (
        <div className="stu-ext-flow-box" data-testid={`student-dm-receipt-${teacherId}`}>
          <div className="stu-ext-status-row">
            <strong>Step 2 of 2: Confirm private Zalo notifications</strong>
            <span className="ext-notif-pill ext-notif-pill--pending_confirmation">
              Expires in {formatCountdown(activeExpiresAt, nowMs)}
            </span>
          </div>

          <p className="stu-ext-muted">
            <strong>{session.candidateLabel || 'Private Zalo message received'}</strong>
            {session.receiptSentAt
              ? ` • Receipt sent: ${formatDeliveryTimestamp(session.receiptSentAt)}`
              : session.capturedAt
                ? ` • Code received: ${formatDeliveryTimestamp(session.capturedAt)}`
                : ''}
          </p>

          <p className="stu-ext-consent-copy">
            By turning this on, you confirm this private Zalo chat belongs to you and consent to receiving private
            notifications from this teacher here.
          </p>

          {error ? (
            <div role="alert" className="ext-notif-notice ext-notif-notice--error">
              {error}
            </div>
          ) : null}

          <div className="stu-ext-actions">
            <button
              type="button"
              className="stu-ext-btn stu-ext-btn--primary"
              onClick={() => void handleConfirm()}
              disabled={isBusy}
            >
              {busy === 'confirming' ? 'Turning on...' : 'Turn on private Zalo notifications'}
            </button>
            <button
              type="button"
              className="stu-ext-btn stu-ext-btn--outline"
              onClick={() => void handleCancelSession()}
              disabled={isBusy}
            >
              {busy === 'cancelling' ? 'Cancelling...' : 'Cancel'}
            </button>
          </div>
        </div>
      ) : null}

      {step === 'expired' ? (
        <div className="ext-notif-notice ext-notif-notice--warning" data-testid={`student-dm-expired-${teacherId}`}>
          <p className="stu-ext-muted" style={{ marginBottom: '0.5rem' }}>
            This Zalo link code has expired. Generate a new code to continue linking.
          </p>
          {error ? (
            <p role="alert" className="ext-notif-field-error" style={{ marginBottom: '0.5rem' }}>
              {error}
            </p>
          ) : null}
          <div className="stu-ext-actions">
            <button
              type="button"
              className="stu-ext-btn stu-ext-btn--primary"
              onClick={() => void handleIssueCode()}
              disabled={isBusy}
            >
              {busy === 'issuing' ? 'Generating code...' : 'Generate new code'}
            </button>
            <button
              type="button"
              className="stu-ext-btn stu-ext-btn--outline"
              onClick={() => {
                setIssued(null);
                setSession(null);
                setError(null);
                setStep('idle');
              }}
              disabled={isBusy}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
