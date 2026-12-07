import { useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import type { BookHomeworkSelectionTarget } from '../../types/homework.types';
import {
  buildBookHomeworkPreview,
  createDefaultBookHomeworkPolicy,
  updateBookHomeworkActivityPolicy,
  type BookHomeworkFeedbackRelease,
  type BookHomeworkPolicyDraft,
  type BookHomeworkPreviewDraft,
  type BookHomeworkPreviewSource,
  type BookHomeworkScheduleDraft,
} from '../../services/book-homework/bookHomeworkPreview.service';
import {
  compileBookHomeworkScheduleDraft,
  type BookHomeworkDeadlineMutationIntent,
} from '../../services/book-homework/bookHomeworkSchedule.service';
import { createBookHomeworkManifest } from '../../services/book-homework/bookHomeworkManifest.service';
import type { BookScheduleEditorProps } from './BookScheduleEditor';
import './BookHomeworkPreviewPanel.css';

export type BookHomeworkScheduleEditorProps = BookScheduleEditorProps;

export type BookHomeworkScheduleEditor = (
  props: BookHomeworkScheduleEditorProps,
) => ReactNode;

export interface BookHomeworkPreviewActionsHandle {
  readonly confirm: () => void;
  readonly cancel: () => void;
}

export interface BookHomeworkPreviewFooterState {
  readonly canConfirm: boolean;
  readonly targetRefreshing: boolean;
}

interface BookHomeworkPreviewPanelProps {
  readonly source: BookHomeworkPreviewSource;
  readonly renderScheduleEditor: BookHomeworkScheduleEditor;
  readonly onConfirm: (draft: BookHomeworkPreviewDraft) => void | Promise<void>;
  readonly onCancel: () => void;
  readonly onBack?: () => void;
  readonly onForkBeforeAssign?: () => void;
  readonly onAction?: (action: string, metadata?: Record<string, unknown>) => void;
  readonly loadTargetPreview?: (target: BookHomeworkSelectionTarget) => Promise<BookHomeworkPreviewSource>;
  readonly hideActions?: boolean;
  readonly actionsRef?: MutableRefObject<BookHomeworkPreviewActionsHandle | null>;
  readonly onFooterStateChange?: (state: BookHomeworkPreviewFooterState) => void;
  readonly onScheduleChange?: (schedule: { availableFrom?: string; finalDueAt?: string }) => void;
}

type TargetOption = {
  readonly value: string;
  readonly label: string;
  readonly target: BookHomeworkSelectionTarget;
};

const targetKey = (target: BookHomeworkSelectionTarget): string => {
  if (target.kind === 'book') return 'book';
  if (target.kind === 'activity') return `activity:${target.placementId ?? target.activityId}`;
  return `${target.kind}:${target.nodeKey}`;
};

const targetLabel = (target: BookHomeworkSelectionTarget, title: string): string => {
  if (target.kind === 'book') return `Whole Book — ${title}`;
  if (target.kind === 'activity') return `Activity — ${target.activityId}`;
  return `${target.kind[0].toUpperCase()}${target.kind.slice(1)} — ${target.nodeKey}`;
};

const errorMessage = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  return 'This Book target cannot form a safe preview.';
};

const feedbackOptions: readonly { value: BookHomeworkFeedbackRelease; label: string }[] = [
  { value: 'immediate', label: 'Immediate' },
  { value: 'after_completion', label: 'After completion' },
  { value: 'after_deadline', label: 'After deadline' },
  { value: 'never', label: 'Never' },
  { value: 'manual', label: 'Manual release' },
];

const BookHomeworkPreviewPanel = ({
  source,
  renderScheduleEditor,
  onConfirm,
  onCancel,
  onBack,
  onForkBeforeAssign,
  onAction,
  loadTargetPreview,
  hideActions = false,
  actionsRef,
  onFooterStateChange,
  onScheduleChange,
}: BookHomeworkPreviewPanelProps) => {
  const [resolvedSource, setResolvedSource] = useState(source);
  const refreshSequence = useRef(0);
  useEffect(() => {
    refreshSequence.current += 1;
    setResolvedSource(source);
  }, [source]);
  const title = resolvedSource.bookTitle?.trim() || 'PDF Book';
  const initialTarget = resolvedSource.initialTarget ?? { kind: 'book', bookId: resolvedSource.delivery.book.bookId };
  const targetOptions = useMemo<readonly TargetOption[]>(() => [
    {
      value: 'book',
      label: targetLabel({ kind: 'book', bookId: source.delivery.book.bookId }, title),
      target: { kind: 'book', bookId: resolvedSource.delivery.book.bookId },
    },
    ...resolvedSource.delivery.outline
      .filter((node) => ['section', 'chapter', 'unit', 'test'].includes(node.nodeType))
      .map((node) => ({
        value: `${node.nodeType}:${node.nodeKey}`,
        label: `${node.nodeType[0].toUpperCase()}${node.nodeType.slice(1)} — ${node.titleSnapshot || node.nodeKey}`,
        target: {
          kind: node.nodeType as 'section' | 'chapter' | 'unit' | 'test',
          bookId: resolvedSource.delivery.book.bookId,
          nodeKey: node.nodeKey,
        },
      })),
    ...resolvedSource.delivery.activities.map((activity) => ({
      value: `activity:${activity.placementId}`,
      label: `Activity — ${activity.titleSnapshot || activity.activityId}`,
      target: {
        kind: 'activity' as const,
        bookId: resolvedSource.delivery.book.bookId,
        activityId: activity.activityId,
        placementId: activity.placementId,
      },
    })),
  ], [resolvedSource.delivery.activities, resolvedSource.delivery.book.bookId, resolvedSource.delivery.outline, title]);
  const targetMap = useMemo(
    () => new Map(targetOptions.map((option) => [option.value, option.target])),
    [targetOptions],
  );
  const initialTargetKey = targetKey(initialTarget);
  const matchingActivityOptions = initialTarget.kind === 'activity' && !initialTarget.placementId
    ? targetOptions.filter((option) => (
        option.target.kind === 'activity'
        && option.target.activityId === initialTarget.activityId
      ))
    : [];
  const initialTargetValue = targetMap.has(initialTargetKey)
    ? initialTargetKey
    : matchingActivityOptions.length === 1
      ? matchingActivityOptions[0]!.value
      : '';
  const [selectedTargetValue, setSelectedTargetValue] = useState(initialTargetValue);
  const [targetRefreshing, setTargetRefreshing] = useState(false);
  const [targetRefreshError, setTargetRefreshError] = useState<string | null>(null);
  const selectedTarget = targetMap.get(selectedTargetValue);
  const [policy, setPolicy] = useState<BookHomeworkPolicyDraft | null>(null);
  const [scheduleIntents, setScheduleIntents] = useState<readonly BookHomeworkDeadlineMutationIntent[]>([]);
  const [schedule, setSchedule] = useState<BookHomeworkScheduleDraft>(() => source.initialSchedule
    ? {
        ...source.initialSchedule,
        scheduleRules: source.initialSchedule.scheduleRules.map((rule) => ({ ...rule })),
      }
    : {
        availableFrom: '',
        dueDate: '',
        scheduleRules: [],
      });

  const manifestResult = useMemo(() => {
    if (!selectedTarget) {
      return {
        manifest: null,
        error: 'The exact Book scope is unavailable. Select a valid scope before continuing.',
      };
    }
    if (loadTargetPreview
      && targetKey(resolvedSource.initialTarget ?? { kind: 'book', bookId: resolvedSource.delivery.book.bookId }) !== selectedTargetValue) {
      return { manifest: null, error: targetRefreshError ?? 'Refresh this target preview before confirming.' };
    }
    try {
      return {
        manifest: createBookHomeworkManifest({
          resolution: { delivery: resolvedSource.delivery },
          target: selectedTarget,
          ...resolvedSource.identity,
          excludedActivities: resolvedSource.excludedActivities,
          studentDocument: resolvedSource.studentDocument,
          targetPreview: resolvedSource.targetPreview,
        }),
        error: null,
      };
    } catch (error) {
      return { manifest: null, error: errorMessage(error) };
    }
  }, [selectedTarget, selectedTargetValue, resolvedSource, targetRefreshError]);
  const manifest = manifestResult.manifest;

  useEffect(() => {
    setPolicy(manifest ? createDefaultBookHomeworkPolicy(manifest) : null);
    if (!manifest) return;
    const visibleNodeKeys = new Set(manifest.outline.map((node) => node.nodeKey));
    setSchedule((current) => {
      const scheduleRules = current.scheduleRules.filter((rule) => visibleNodeKeys.has(rule.nodeKey));
      return scheduleRules.length === current.scheduleRules.length
        ? current
        : { ...current, scheduleRules };
    });
    setScheduleIntents((current) => current.filter((intent) => visibleNodeKeys.has(intent.nodeKey)));
  }, [manifest]);

  const previewResult = useMemo(() => {
    if (!manifest || !policy) return { preview: null, error: null };
    try {
      return {
        preview: buildBookHomeworkPreview({ source: resolvedSource, manifest, policy }),
        error: null,
      };
    } catch (error) {
      return { preview: null, error: errorMessage(error) };
    }
  }, [manifest, policy, resolvedSource]);
  const preview = previewResult.preview;
  const manifestError = manifestResult.error ?? previewResult.error;
  const compiledSchedule = useMemo(() => {
    if (!manifest || !schedule.dueDate) return null;
    try {
      return compileBookHomeworkScheduleDraft(schedule, manifest.outline);
    } catch {
      return null;
    }
  }, [manifest, schedule]);

  useEffect(() => {
    onScheduleChange?.({
      availableFrom: compiledSchedule?.availableFrom || schedule.availableFrom || undefined,
      finalDueAt: compiledSchedule?.finalDueAt || schedule.dueDate || undefined,
    });
  }, [compiledSchedule?.availableFrom, compiledSchedule?.finalDueAt, onScheduleChange, schedule.availableFrom, schedule.dueDate]);

  const updatePolicy = (next: BookHomeworkPolicyDraft): void => {
    setPolicy(next);
    onAction?.('bookHomeworkPolicyChanged', {
      intent: next.intent,
      integrityCapture: next.integrityCapture,
    });
  };

  const handleIntentChange = (intent: BookHomeworkPolicyDraft['intent']): void => {
    if (!policy) return;
    updatePolicy({
      ...policy,
      intent,
      integrityCapture: policy.integrityOverride ? policy.integrityCapture : intent === 'accountable',
    });
  };

  const handleIntegrityChange = (integrityCapture: boolean): void => {
    if (!policy) return;
    updatePolicy({ ...policy, integrityCapture, integrityOverride: true });
  };

  const handleActivityPolicyChange = (
    placementId: string,
    update: Parameters<typeof updateBookHomeworkActivityPolicy>[2],
  ): void => {
    if (!policy) return;
    updatePolicy(updateBookHomeworkActivityPolicy(policy, placementId, update));
    onAction?.('bookHomeworkActivityPolicyChanged', { placementId, ...update });
  };

  const handleConfirm = (): void => {
    if (!preview || !preview.canConfirm || !compiledSchedule) return;
    onAction?.('bookHomeworkPreviewConfirmed', {
      target: targetKey(preview.manifest.selectedTarget),
      activityCount: preview.manifest.completion.requiredBindingCount,
    });
    void onConfirm({
      manifest: {
        ...preview.manifest,
        scheduleRules: compiledSchedule.scheduleRules,
      },
      policy: preview.policy,
      schedule,
      deadlineMutationIntents: scheduleIntents,
      warnings: preview.warnings,
    });
  };

  const handleCancel = (): void => {
    onAction?.('bookHomeworkPreviewCanceled', { target: selectedTargetValue });
    onCancel();
  };

  const canConfirmPreview = Boolean(preview?.canConfirm && compiledSchedule);

  if (actionsRef) {
    actionsRef.current = { confirm: handleConfirm, cancel: handleCancel };
  }

  useEffect(() => {
    return () => {
      if (actionsRef) actionsRef.current = null;
    };
  }, [actionsRef]);

  useEffect(() => {
    onFooterStateChange?.({ canConfirm: canConfirmPreview, targetRefreshing });
  }, [canConfirmPreview, onFooterStateChange, targetRefreshing]);

  const handleTargetChange = (value: string): void => {
    setSelectedTargetValue(value);
    setTargetRefreshError(null);
    onAction?.('bookHomeworkTargetSelected', { target: value });
    const target = targetMap.get(value);
    if (!target || !loadTargetPreview) return;
    const sequence = ++refreshSequence.current;
    setTargetRefreshing(true);
    void loadTargetPreview(target).then((next) => {
      if (sequence !== refreshSequence.current) return;
      setResolvedSource(next);
    }).catch((error) => {
      if (sequence !== refreshSequence.current) return;
      setTargetRefreshError(errorMessage(error));
    }).finally(() => {
      if (sequence === refreshSequence.current) setTargetRefreshing(false);
    });
  };

  const updateSchedule = (next: BookHomeworkScheduleDraft): void => {
    setSchedule(next);
  };

  const handleScheduleIntent = (intent: BookHomeworkDeadlineMutationIntent): void => {
    setScheduleIntents((current) => [
      ...current.filter((entry) => entry.nodeKey !== intent.nodeKey),
      intent,
    ]);
    onAction?.('bookHomeworkScheduleIntent', {
      kind: intent.kind,
      nodeKey: intent.nodeKey,
      affectedStudentStateKnown: intent.affectedStudentStateKnown,
      requiresTrustedDenial: intent.requiresTrustedDenial,
    });
  };

  return (
    <section className="book-homework-preview" aria-labelledby="book-homework-preview-title">
      <div className="book-homework-preview__heading">
        <div>
          <p className="book-homework-preview__eyebrow">Read-only Book assignment preview</p>
          <h3 id="book-homework-preview-title">{title}</h3>
          <p>Select the exact structured scope and inspect the frozen Delivery facts before assignment handoff.</p>
        </div>
        <span className="book-homework-preview__status" role="status">No assignment written</span>
      </div>

      <label className="book-homework-preview__field" htmlFor="book-homework-target">
        <span>Assignment scope</span>
        <select
          id="book-homework-target"
          value={selectedTargetValue}
          onChange={(event) => handleTargetChange(event.target.value)}
        >
          {!selectedTarget && <option value="" disabled>Select an exact Book scope</option>}
          {targetOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>

      {manifestError && (
        <div className="book-homework-preview__blocker" role="alert">
          <strong>Preview blocked</strong>
          <p>{manifestError}</p>
        </div>
      )}

      {preview && (
        <>
          <dl className="book-homework-preview__facts" aria-label="Book Delivery facts">
            <div><dt>Source strategy</dt><dd>{preview.sourceSummary.strategy === 'full_pdf' ? 'Full PDF' : 'Component PDFs'}</dd></div>
            <div><dt>Book revision</dt><dd>{preview.manifest.book.bookRevision}</dd></div>
            <div><dt>Publication revision</dt><dd>{preview.manifest.book.publicationRevision}</dd></div>
            <div><dt>Activities</dt><dd>{preview.manifest.completion.requiredBindingCount}</dd></div>
            <div><dt>Excluded</dt><dd>{preview.manifest.targetPreview?.excludedCount ?? 0}</dd></div>
          </dl>

          <div className="book-homework-preview__columns">
            <section aria-labelledby="book-homework-outline-title">
              <h4 id="book-homework-outline-title">Frozen outline</h4>
              <ol className="book-homework-preview__outline">
                {preview.manifest.outline.map((node) => (
                  <li key={node.nodeKey}>
                    <span>{node.titleSnapshot || node.nodeKey}</span>
                    <small>{node.nodeType}</small>
                  </li>
                ))}
              </ol>
            </section>
            <section aria-labelledby="book-homework-source-title">
              <h4 id="book-homework-source-title">Delivered source breadth</h4>
              <ul className="book-homework-preview__source-list">
                {preview.sourceSummary.sources.map((source) => (
                  <li key={source.sourceKey}>
                    <strong>{source.sourceKey}</strong>
                    <span>{source.sourceVersionId}</span>
                    {source.ownerNodeKey && <small>Owner: {source.ownerNodeKey}</small>}
                  </li>
                ))}
              </ul>
            </section>
          </div>

          {(preview.manifest.targetPreview?.excludedCount ?? 0) > 0 && (
            <section aria-labelledby="book-homework-exclusions-title">
              <h4 id="book-homework-exclusions-title">Excluded from this target</h4>
              <ul>
                {preview.manifest.targetPreview!.rows.filter((row) => row.state === 'excluded').map((row) => (
                  <li key={row.placementId}>{row.activityId}: {row.reason}</li>
                ))}
              </ul>
            </section>
          )}

          <section aria-labelledby="book-homework-activity-title">
            <h4 id="book-homework-activity-title">Ordered Activity policy</h4>
            <ol className="book-homework-preview__activities">
              {preview.manifest.bindings.map((binding) => {
                const activityPolicy = policy?.activityPolicies.find((entry) => entry.placementId === binding.placementId);
                return (
                  <li key={binding.placementId} className={binding.state === 'excluded' ? 'is-excluded' : undefined}>
                    <div className="book-homework-preview__activity-heading">
                      <div>
                        <strong>{binding.titleSnapshot || binding.activityId}</strong>
                        <span>{binding.state === 'required' ? `Activity Version ${binding.activityVersionId}` : `Excluded: ${binding.exclusionReason}`}</span>
                      </div>
                      {binding.state === 'required' && activityPolicy && (
                        <div className="book-homework-preview__activity-controls">
                          <label>
                            <span>Max attempts</span>
                            <input
                              aria-label={`Max attempts for ${binding.titleSnapshot || binding.activityId}`}
                              type="number"
                              min="1"
                              placeholder="Unlimited"
                              value={activityPolicy.maxAttempts ?? ''}
                              onChange={(event) => handleActivityPolicyChange(binding.placementId, {
                                maxAttempts: event.target.value === '' ? null : Number(event.target.value),
                              })}
                            />
                          </label>
                          <label>
                            <span>Feedback</span>
                            <select
                              aria-label={`Feedback release for ${binding.titleSnapshot || binding.activityId}`}
                              value={activityPolicy.feedbackRelease}
                              onChange={(event) => handleActivityPolicyChange(binding.placementId, {
                                feedbackRelease: event.target.value as BookHomeworkFeedbackRelease,
                              })}
                            >
                              {feedbackOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                            </select>
                          </label>
                          <label className="book-homework-preview__late-policy">
                            <input
                              type="checkbox"
                              checked={activityPolicy.lateSubmissionAllowed}
                              onChange={(event) => handleActivityPolicyChange(binding.placementId, {
                                lateSubmissionAllowed: event.target.checked,
                              })}
                            />
                            <span>Allow late</span>
                          </label>
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>

          <section className="book-homework-preview__policy" aria-labelledby="book-homework-intent-title">
            <h4 id="book-homework-intent-title">Assignment intent</h4>
            <div className="book-homework-preview__intent-options">
              <label>
                <input
                  type="radio"
                  name="book-homework-intent"
                  checked={policy?.intent === 'accountable'}
                  onChange={() => handleIntentChange('accountable')}
                />
                <span><strong>Accountable</strong><small>Integrity capture defaults on.</small></span>
              </label>
              <label>
                <input
                  type="radio"
                  name="book-homework-intent"
                  checked={policy?.intent === 'practice'}
                  onChange={() => handleIntentChange('practice')}
                />
                <span><strong>Practice</strong><small>Integrity capture defaults off.</small></span>
              </label>
            </div>
            <label className="book-homework-preview__integrity-toggle">
              <input
                type="checkbox"
                checked={policy?.integrityCapture ?? false}
                onChange={(event) => handleIntegrityChange(event.target.checked)}
              />
              <span>Capture Book integrity signals for this handoff</span>
            </label>
            {policy?.integrityOverride && <p className="book-homework-preview__hint">Explicit integrity override will be included in the assignment handoff audit.</p>}
          </section>

          {renderScheduleEditor({
            value: schedule,
            onChange: updateSchedule,
            outline: preview.manifest.outline,
            activities: preview.manifest.bindings,
            onIntent: handleScheduleIntent,
          })}

          {preview.warnings.length > 0 && (
            <section className="book-homework-preview__warnings" aria-labelledby="book-homework-warning-title">
              <h4 id="book-homework-warning-title">Before assignment</h4>
              <ul>
                {preview.warnings.map((warning, index) => (
                  <li
                    key={`${warning.code}-${index}`}
                    className={warning.severity === 'blocker' ? 'is-blocker' : undefined}
                    role={warning.severity === 'blocker' ? 'alert' : undefined}
                  >
                    {warning.message}
                    {warning.code === 'prior-feedback-risk' && onForkBeforeAssign && (
                      <button type="button" onClick={() => {
                        onAction?.('bookHomeworkForkRequested', { reason: warning.code });
                        onForkBeforeAssign();
                      }}>
                        Fork before assign
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      <p className="book-homework-preview__no-score">Preview creates no whole-Book attempt, grade, manifest record, Homework record, or Delivery mutation.</p>
      {!hideActions ? (
        <div className="book-homework-preview__actions">
          {onBack && (
            <button type="button" className="book-homework-preview__back" onClick={onBack}>
              ← Recipients
            </button>
          )}
          <div className="book-homework-preview__actions-right">
            <button type="button" onClick={handleCancel}>Cancel preview</button>
            <button
              type="button"
              className="is-primary"
              disabled={targetRefreshing || !canConfirmPreview}
              onClick={handleConfirm}
            >
              Confirm preview for assignment handoff
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
};

export default BookHomeworkPreviewPanel;
