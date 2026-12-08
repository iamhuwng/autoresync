import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ReadingV2ReviewIssue } from '../../../services/reading-v2/readingV2ReviewIssueMapping.service';

export interface ReadingV2ReviewIssuesPanelProps {
  readonly issues: readonly ReadingV2ReviewIssue[];
  readonly selectedIssueId?: string | null;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onIssueActivate: (issue: ReadingV2ReviewIssue) => void;
  readonly renderResolution?: (issue: ReadingV2ReviewIssue) => ReactNode;
}

export interface ReadingV2ReviewTriageBuckets {
  readonly blockers: readonly ReadingV2ReviewIssue[];
  readonly suggestions: readonly ReadingV2ReviewIssue[];
  readonly importNotes: readonly ReadingV2ReviewIssue[];
}

export function classifyReadingV2ReviewIssues(
  issues: readonly ReadingV2ReviewIssue[],
): ReadingV2ReviewTriageBuckets {
  const blockers: ReadingV2ReviewIssue[] = [];
  const suggestions: ReadingV2ReviewIssue[] = [];
  const importNotes: ReadingV2ReviewIssue[] = [];

  for (const issue of issues) {
    if (
      issue.severity === 'publish-blocker' ||
      issue.tier === 'blocker' ||
      issue.tier === 'grading-blocker'
    ) {
      blockers.push(issue);
    } else if (
      issue.severity === 'info' ||
      issue.source === 'source-comparison' ||
      issue.source === 'import-review'
    ) {
      importNotes.push(issue);
    } else {
      suggestions.push(issue);
    }
  }

  return { blockers, suggestions, importNotes };
}

const issueRangeLabel = (issue: ReadingV2ReviewIssue): string => {
  const range = issue.target.questionRange;
  if (!range) return issue.label;
  return range.start === range.end
    ? `Question ${range.start}`
    : `Questions ${range.start}-${range.end}`;
};

interface TierSectionProps {
  readonly title: string;
  readonly tier: 'blocker' | 'suggestion' | 'note';
  readonly emptyText?: string;
  readonly issues: readonly ReadingV2ReviewIssue[];
  readonly activeIssueId?: string;
  readonly testId: string;
  readonly onSelectIssue: (issue: ReadingV2ReviewIssue) => void;
  readonly onIssueActivate: (issue: ReadingV2ReviewIssue) => void;
  readonly renderResolution?: (issue: ReadingV2ReviewIssue) => ReactNode;
}

function ReviewTierSection({
  title,
  tier,
  emptyText,
  issues,
  activeIssueId,
  testId,
  onSelectIssue,
  onIssueActivate,
  renderResolution,
}: TierSectionProps) {
  return (
    <section className="rv2-review-section" data-testid={testId} aria-label={title}>
      <h3 className="rv2-review-section-title" data-tier={tier}>
        {title} ({issues.length})
      </h3>
      {issues.length === 0 ? (
        emptyText ? (
          <p className="rv2-review-card-msg">{emptyText}</p>
        ) : null
      ) : (
        issues.map((issue) => {
          const isSelected = issue.id === activeIssueId;
          const resolution = isSelected ? renderResolution?.(issue) : undefined;
          const sourceExcerpt =
            issue.sourceExcerpt &&
            (issue.type === 'source-bank-association-invalid' || issue.type === 'source-bank-missing')
              ? issue.sourceExcerpt.replace(/(?:\r?\n\s*){2,}/g, '\n')
              : issue.sourceExcerpt;

          return (
            <div
              key={issue.id}
              className="rv2-review-card"
              data-selected={isSelected ? 'true' : 'false'}
              data-tier={tier}
            >
              <button
                type="button"
                className="rv2-review-card-btn"
                aria-pressed={isSelected}
                onClick={() => onSelectIssue(issue)}
              >
                <strong>
                  {issue.label}: {issue.detail}
                </strong>
                <span className="rv2-review-card-msg">
                  {issue.type === 'source-bank-mismatch'
                    ? `${issueRangeLabel(issue)} has answer choices that differ from the pasted source.`
                    : issue.originalMessage}
                </span>
              </button>

              {isSelected ? (
                <div className="rv2-review-section" aria-label="Issue details">
                  {issue.type === 'source-bank-mismatch' ? (
                    <p className="rv2-review-card-msg">
                      Compare the source choices with the current choices below. Keep the current version only when every choice is complete and each label is unique.
                    </p>
                  ) : null}
                  {sourceExcerpt && issue.type !== 'source-bank-mismatch' ? (
                    <blockquote className="rv2-review-excerpt">{sourceExcerpt}</blockquote>
                  ) : null}
                  <div className="rv2-review-actions">
                    {resolution ?? (
                      <button
                        type="button"
                        className="rv2-soft-btn is-xs is-primary"
                        onClick={() => onIssueActivate(issue)}
                      >
                        {issue.actionLabel ?? 'Jump to field'}
                      </button>
                    )}
                    {(issue.type === 'source-bank-mismatch' ||
                      issue.type === 'source-bank-missing' ||
                      issue.type === 'source-passage-incomplete') &&
                    resolution ? (
                      <button
                        type="button"
                        className="rv2-soft-btn is-xs is-outlined"
                        onClick={() => onIssueActivate(issue)}
                      >
                        {issue.type === 'source-bank-mismatch'
                          ? `Go to ${issueRangeLabel(issue)} to edit choices`
                          : issue.actionLabel ?? 'Edit in studio'}
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          );
        })
      )}
    </section>
  );
}

export function ReadingV2ReviewIssuesPanel({
  issues,
  selectedIssueId,
  open,
  onOpenChange,
  onIssueActivate,
  renderResolution,
}: ReadingV2ReviewIssuesPanelProps) {
  const panelRef = useRef<HTMLElement>(null);
  const [activeId, setActiveId] = useState<string | null>(selectedIssueId ?? null);

  const buckets = useMemo(() => classifyReadingV2ReviewIssues(issues), [issues]);
  const orderedIssues = useMemo(
    () => [...buckets.blockers, ...buckets.suggestions, ...buckets.importNotes],
    [buckets],
  );
  const activeIssue =
    orderedIssues.find((issue) => issue.id === activeId) ?? orderedIssues[0];

  useEffect(() => {
    setActiveId(selectedIssueId ?? null);
  }, [selectedIssueId]);

  useEffect(() => {
    if (!open) return undefined;
    const previous = document.activeElement as HTMLElement | null;
    panelRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => {
      if (previous?.isConnected) previous.focus();
    };
  }, [open]);

  useEffect(() => {
    if (open && document.activeElement === document.body) {
      panelRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
    }
  }, [issues, open]);

  if (!open) return null;

  return (
    <div
      className="rv2-review-backdrop"
      onClick={() => onOpenChange(false)}
    >
      <section
        className="rv2-review-dialog"
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Review issues"
        data-testid="rv2-review-issues-panel"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            onOpenChange(false);
          }
          if (event.key === 'Tab') {
            const controls = Array.from(
              panelRef.current?.querySelectorAll<HTMLElement>(
                'button:not(:disabled), select:not(:disabled), input:not(:disabled), textarea:not(:disabled), [tabindex="0"]',
              ) ?? [],
            );
            const first = controls[0];
            const last = controls.at(-1);
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault();
              last?.focus();
            }
            if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first?.focus();
            }
          }
        }}
      >
        <header className="rv2-popover-header">
          <div>
            <h3>Review Issues</h3>
            <p className="rv2-review-card-msg" role="status" aria-live="polite">
              {orderedIssues.length > 0
                ? `${orderedIssues.length} current ${orderedIssues.length === 1 ? 'issue' : 'issues'}`
                : 'All issues resolved.'}
            </p>
          </div>
          <button
            type="button"
            className="rv2-soft-btn is-xs is-outlined"
            aria-label="Close review issues"
            onClick={() => onOpenChange(false)}
          >
            Close
          </button>
        </header>

        <ReviewTierSection
          title="Blockers"
          tier="blocker"
          emptyText="No blockers — this test is ready to publish."
          issues={buckets.blockers}
          activeIssueId={activeIssue?.id}
          testId="rv2-review-tier-blockers"
          onSelectIssue={(issue) => setActiveId(issue.id)}
          onIssueActivate={onIssueActivate}
          renderResolution={renderResolution}
        />

        <ReviewTierSection
          title="Suggestions"
          tier="suggestion"
          emptyText="No suggestions."
          issues={buckets.suggestions}
          activeIssueId={activeIssue?.id}
          testId="rv2-review-tier-suggestions"
          onSelectIssue={(issue) => setActiveId(issue.id)}
          onIssueActivate={onIssueActivate}
          renderResolution={renderResolution}
        />

        {buckets.importNotes.length > 0 ? (
          <ReviewTierSection
            title="Import Notes"
            tier="note"
            issues={buckets.importNotes}
            activeIssueId={activeIssue?.id}
            testId="rv2-review-tier-import-notes"
            onSelectIssue={(issue) => setActiveId(issue.id)}
            onIssueActivate={onIssueActivate}
            renderResolution={renderResolution}
          />
        ) : null}
      </section>
    </div>
  );
}
