import { useCallback, useEffect, useRef, useState } from 'react';
import {
  externalNotificationClient,
  type ClientDeliveryRun,
  type ClientLookupResult,
  type DeliveryOutcomeRecord,
} from '@/services/externalNotifications';
import { toast } from '@/components/modern/ToastNotification';
import { FEATURE_IDS } from '@/config/featureRegistry';
import { useFeatureTracking } from '@/hooks/useFeatureTracking';
import {
  formatDeliveryTimestamp,
  getDestinationKindLabel,
  getOutcomeStatusLabel,
  getSummaryStatusLabel,
} from './externalNotificationUiHelpers';
import './ExternalNotificationPanel.css';
import './TeacherHomeworkDeliveryPanel.css';

export interface TeacherHomeworkDeliveryPanelProps {
  readonly homeworkId: string;
  readonly studentNames?: ReadonlyMap<string, string>;
}

type LoadState = ClientLookupResult<ClientDeliveryRun[]> | { readonly status: 'loading' };

function resolveRecipientLabel(
  outcome: DeliveryOutcomeRecord,
  studentNames?: ReadonlyMap<string, string>,
): string {
  if (outcome.studentId) {
    return studentNames?.get(outcome.studentId) || outcome.studentId;
  }
  if (outcome.destinationKind === 'zalo_group') {
    return outcome.destinationId ? `Zalo group (${outcome.destinationId})` : 'Linked Zalo group';
  }
  return outcome.destinationId || outcome.destinationKey;
}

function DeliveryRunCard({
  run,
  studentNames,
  isRetrying,
  onRetry,
}: {
  readonly run: ClientDeliveryRun;
  readonly studentNames?: ReadonlyMap<string, string>;
  readonly isRetrying: boolean;
  readonly onRetry: (run: ClientDeliveryRun) => void;
}) {
  return (
    <article key={run.runId} className="ext-delivery-run" data-testid={`delivery-run-${run.runId}`}>
      <div className="ext-delivery-run__top">
        <div className="ext-delivery-run__meta">
          <span className="ext-delivery-run__kind">
            {run.runType === 'deadline_reminder'
              ? '24-hour deadline reminder'
              : run.runType === 'update'
                ? 'Assignment update'
                : 'Assignment notification'}
          </span>
          <span
            className={`ext-notif-pill ext-notif-pill--${run.summary.status}`}
            data-testid={`delivery-summary-badge-${run.runId}`}
          >
            {getSummaryStatusLabel(run.summary.status)}
          </span>
          <span className="ext-delivery-run__time">
            {formatDeliveryTimestamp(run.updatedAt || run.createdAt)}
          </span>
        </div>

        {run.summary.hasRetryableTargets ? (
          <button
            type="button"
            className="ext-notif-btn ext-notif-btn--primary"
            disabled={isRetrying}
            onClick={() => onRetry(run)}
          >
            {isRetrying ? 'Retrying...' : 'Retry Failed / Skipped'}
          </button>
        ) : null}
      </div>

      <p className="ext-delivery-run__note">{run.summary.truthfulNote}</p>

      {run.outcomes.length > 0 ? (
        <div className="ext-delivery-table-wrap">
          <table className="ext-delivery-table">
            <thead>
              <tr>
                <th>Recipient / Destination</th>
                <th>Channel</th>
                <th>Outcome</th>
                <th>Attempted</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {run.outcomes.map((outcome, index) => (
                <tr key={`${outcome.destinationKey}-${outcome.attemptedAt}-${index}`}>
                  <td>{resolveRecipientLabel(outcome, studentNames)}</td>
                  <td>{getDestinationKindLabel(outcome.destinationKind)}</td>
                  <td>
                    <span className={`ext-notif-pill ext-notif-pill--${outcome.status}`}>
                      {getOutcomeStatusLabel(outcome.status)}
                    </span>
                  </td>
                  <td>{formatDeliveryTimestamp(outcome.attemptedAt)}</td>
                  <td className="ext-delivery-reason">{outcome.reason || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </article>
  );
}

function useDeliveryHistory(homeworkId: string) {
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const reqIdRef = useRef(0);

  const loadDeliveries = useCallback(async () => {
    const reqId = ++reqIdRef.current;
    setState({ status: 'loading' });
    try {
      const result = await externalNotificationClient.getDeliveriesResult(homeworkId);
      if (reqId === reqIdRef.current) setState(result);
    } catch (err) {
      if (reqId !== reqIdRef.current) return;
      setState({
        status: 'error',
        error:
          err instanceof Error && err.message
            ? err.message
            : 'Could not load external notification history.',
      });
    }
  }, [homeworkId]);

  useEffect(() => {
    void loadDeliveries();
    return () => {
      reqIdRef.current += 1;
    };
  }, [loadDeliveries]);

  return { state, loadDeliveries };
}

function TeacherHomeworkDeliveryPanelInner({
  homeworkId,
  studentNames,
}: TeacherHomeworkDeliveryPanelProps) {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.homework, { trackPageView: false });
  const { state, loadDeliveries } = useDeliveryHistory(homeworkId);
  const [retryingRunId, setRetryingRunId] = useState<string | null>(null);

  const handleRetryRun = async (run: ClientDeliveryRun) => {
    setRetryingRunId(run.runId);
    trackAction('externalNotificationRetryRun', {
      homeworkId,
      runId: run.runId,
      runType: run.runType,
    });
    try {
      const result = await externalNotificationClient.retryRun(homeworkId, run.runId);
      const { status, truthfulNote } = result.summary;
      if (status === 'completed') {
        toast.success(`Retry completed: ${truthfulNote}`);
      } else if (status === 'partial') {
        toast.warning(`Retry partially succeeded: ${truthfulNote}`);
      } else if (status === 'failed') {
        toast.error(`Retry failed: ${result.error || truthfulNote}`);
      } else {
        toast.info(`Retry skipped: ${result.error || truthfulNote}`);
      }
      await loadDeliveries();
    } catch (err) {
      toast.error(
        err instanceof Error && err.message
          ? err.message
          : 'Could not retry external notifications.',
      );
    } finally {
      setRetryingRunId(null);
    }
  };

  if (state.status === 'disabled') {
    return null;
  }

  return (
    <section
      className="ext-delivery-panel"
      aria-label="External notification delivery history"
      data-testid="teacher-homework-delivery-panel"
    >
      <div className="ext-delivery-panel__header">
        <div>
          <h2 className="ext-delivery-panel__title">External Notifications (Zalo &amp; Email)</h2>
          <p className="ext-delivery-panel__subtitle">
            Outbound delivery outcomes and safe retry for failed or skipped destinations.
          </p>
        </div>
        <button
          type="button"
          className="ext-notif-btn ext-notif-btn--secondary"
          disabled={state.status === 'loading'}
          onClick={() => {
            trackAction('externalNotificationHistoryRefreshed', { homeworkId });
            void loadDeliveries();
          }}
        >
          Refresh deliveries
        </button>
      </div>

      {state.status === 'loading' ? (
        <div role="status" className="ext-notif-muted">
          Loading external notification delivery history...
        </div>
      ) : state.status === 'denied' ? (
        <div role="alert" className="ext-notif-notice ext-notif-notice--error">
          Access denied: {state.error}
        </div>
      ) : state.status === 'offline' || state.status === 'error' ? (
        <div role="alert" className="ext-notif-notice ext-notif-notice--warning">
          <div className="ext-notif-readiness__error-row">
            <span>{state.error}</span>
            <button
              type="button"
              className="ext-notif-btn ext-notif-btn--secondary"
              onClick={() => {
                trackAction('externalNotificationHistoryRetried', { homeworkId });
                void loadDeliveries();
              }}
            >
              Retry Load
            </button>
          </div>
        </div>
      ) : state.status === 'empty' ? (
        <p className="ext-notif-muted">
          No external notifications recorded for this assignment.
        </p>
      ) : state.status === 'ok' ? (
        <div className="ext-delivery-runs">
          {state.data.map((run) => (
            <DeliveryRunCard
              key={run.runId}
              run={run}
              studentNames={studentNames}
              isRetrying={retryingRunId === run.runId}
              onRetry={(targetRun) => void handleRetryRun(targetRun)}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}

export function TeacherHomeworkDeliveryPanel(props: TeacherHomeworkDeliveryPanelProps) {
  if (!externalNotificationClient.isEnabled()) {
    return null;
  }
  return <TeacherHomeworkDeliveryPanelInner {...props} />;
}
