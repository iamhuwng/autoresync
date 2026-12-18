import { useEffect, useState } from 'react';
import { IconShieldCheck } from '@tabler/icons-react';
import type { IntegrityLedgerEvent } from '../../../../shared/integrity/assessmentIntegrity.types';
import {
  getHomeworkIntegrityTimeline,
  type HomeworkIntegrityReportDoc,
  type HomeworkIntegrityTimelineDoc,
} from '../../../services/homeworkIntegrityTeacherService';
import { NativeDialog } from '../../assignment/NativeDialog';
import './IntegrityReportDrawer.css';

export interface IntegrityReportDrawerProps {
  readonly opened: boolean;
  readonly report: HomeworkIntegrityReportDoc | null;
  readonly studentName: string;
  readonly onClose: () => void;
}

function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0s';
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const rem = totalSec % 60;
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
}

function formatTimeVn(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function describeEvent(event: IntegrityLedgerEvent): string {
  switch (event.type) {
    case 'attempt_started': return 'Attempt started';
    case 'attempt_submitted': return 'Attempt submitted';
    case 'attempt_sealed': return 'Report sealed';
    case 'session_resume': return 'Session resumed after reload';
    case 'blocked_paste': return 'External paste blocked';
    case 'blocked_drop': return 'External text drop blocked';
    case 'bulk_input_detected': return 'Multi-word bulk/voice input noted (text kept)';
    case 'blocked_copy_out': return 'Long prompt copy-out blocked';
    case 'exit_started': return event.duringAudio ? 'Left tab/window (during audio)' : 'Left tab/window';
    case 'exit_ended': return event.duringAudio ? 'Returned to tab/window (during audio)' : 'Returned to tab/window';
  }
}

export function IntegrityReportDrawer({
  opened,
  report,
  studentName,
  onClose,
}: IntegrityReportDrawerProps) {
  const [timeline, setTimeline] = useState<HomeworkIntegrityTimelineDoc | null>(null);
  const [loadingTimeline, setLoadingTimeline] = useState(false);

  useEffect(() => {
    if (!opened || !report || report.isLegacyAdapted) {
      setTimeline(null);
      setLoadingTimeline(false);
      return;
    }
    let cancelled = false;
    setLoadingTimeline(true);
    void getHomeworkIntegrityTimeline(report.attemptId)
      .then((doc) => {
        if (!cancelled) setTimeline(doc);
      })
      .catch(() => {
        if (!cancelled) setTimeline(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingTimeline(false);
      });
    return () => {
      cancelled = true;
    };
  }, [opened, report]);

  if (!opened || !report) return null;

  const { summary, policy } = report;
  const tone = summary.level === 'High' ? 'high' : summary.level === 'Notice' ? 'notice' : 'clear';
  const headline =
    summary.level === 'Clear'
      ? 'Clear — No recorded signals'
      : summary.level === 'Notice'
        ? 'Notice — Worth a quick review'
        : 'High — Multiple integrity signals recorded';
  const explanation =
    summary.level === 'Clear'
      ? 'No unusual paste, copy-out, or extended departure signals were recorded during this attempt. Signals are contextual indicators, not proof of conduct.'
      : 'Review the recorded counts and timeline below alongside the student’s work before drawing any conclusions.';

  return (
    <NativeDialog
      opened={opened}
      onClose={onClose}
      title={`Integrity report — ${studentName}`}
      subtitle={policy.mode === 'monitored' ? 'Monitored Homework' : 'Open Homework'}
      icon={<IconShieldCheck size={20} stroke={1.8} />}
      size="lg"
    >
      <div className="hw-ir-drawer">
        <div className={`hw-ir-drawer__banner hw-ir-drawer__banner--${tone}`}>
          <div>
            <p className="hw-ir-drawer__level-title">{headline}</p>
            <p className="hw-ir-drawer__level-desc">{explanation}</p>
          </div>
          <div className="hw-ir-drawer__badges">
            {policy.accommodated ? (
              <span className="hw-ir-drawer__badge">Accommodated</span>
            ) : null}
            {summary.telemetryIncomplete ? (
              <span className="hw-ir-drawer__badge hw-ir-drawer__badge--warn">Telemetry incomplete</span>
            ) : null}
            {report.isLegacyAdapted ? (
              <span className="hw-ir-drawer__badge">Legacy summary</span>
            ) : null}
          </div>
        </div>

        <dl className="hw-ir-drawer__grid" aria-label="Recorded integrity metrics">
          <div className="hw-ir-drawer__stat">
            <dt>Blocked paste</dt>
            <dd>{summary.blockedPasteCount}</dd>
          </div>
          <div className="hw-ir-drawer__stat">
            <dt>Blocked drop</dt>
            <dd>{summary.blockedDropCount}</dd>
          </div>
          <div className="hw-ir-drawer__stat">
            <dt>Bulk / voice input</dt>
            <dd>{summary.bulkInputDetectedCount}</dd>
          </div>
          <div className="hw-ir-drawer__stat">
            <dt>Blocked copy-out</dt>
            <dd>{summary.blockedCopyOutCount}</dd>
          </div>
          <div className="hw-ir-drawer__stat">
            <dt>Extended exits (≥10s)</dt>
            <dd>{summary.extendedExitCount}</dd>
          </div>
          <div className="hw-ir-drawer__stat">
            <dt>Total exits</dt>
            <dd>{summary.totalExitCount}</dd>
          </div>
          {summary.timed ? (
            <div className="hw-ir-drawer__stat">
              <dt>Total away time</dt>
              <dd>{formatDurationMs(summary.totalAwayMs)}</dd>
            </div>
          ) : null}
          <div className="hw-ir-drawer__stat">
            <dt>Session resumes</dt>
            <dd>{summary.resumeCount}</dd>
          </div>
        </dl>

        {timeline && timeline.writingTimeline.length > 0 ? (
          <section aria-label="Writing growth timeline">
            <h3 className="hw-ir-drawer__section-title">Writing growth timeline</h3>
            <p className="hw-ir-drawer__note">
              Drafting context only — coarse word count checkpoints, never proof of misconduct.
            </p>
            <table className="hw-ir-drawer__writing-table">
              <thead>
                <tr>
                  <th>Time (VN)</th>
                  <th>Words</th>
                  <th>Active typing</th>
                </tr>
              </thead>
              <tbody>
                {timeline.writingTimeline.map((pt, idx) => (
                  <tr key={`${pt.at}-${idx}`}>
                    <td>{formatTimeVn(pt.at)}</td>
                    <td>{pt.wordCount}</td>
                    <td>{formatDurationMs(pt.activeTypingSeconds * 1000)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ) : null}

        <section aria-label="Chronological event timeline">
          <h3 className="hw-ir-drawer__section-title">Recorded timeline</h3>
          {loadingTimeline ? (
            <p className="hw-ir-drawer__empty">Loading timeline…</p>
          ) : !timeline || timeline.events.length === 0 ? (
            <p className="hw-ir-drawer__empty">No detailed timeline events stored for this attempt.</p>
          ) : (
            <ol className="hw-ir-drawer__timeline">
              {timeline.events.map((event, index) => (
                <li key={`${event.type}-${event.at}-${index}`} className="hw-ir-drawer__event">
                  <span>{describeEvent(event)}</span>
                  <span className="hw-ir-drawer__event-time">{formatTimeVn(event.at)}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </NativeDialog>
  );
}
