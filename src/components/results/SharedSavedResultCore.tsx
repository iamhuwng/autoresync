/**
 * SharedSavedResultCore — PRD-0040 Task 2.2
 *
 * Presentation-only component that renders the content body of a saved test result.
 * All 3 shells delegate their content rendering to this single component.
 *
 * CONTRACT:
 *   - Never loads result records, never checks ownership, never decides access.
 *   - Receives a loaded TestResultRecord, rendering callbacks, and optional delivery boundaries via props.
 *   - Shells own chrome, data loading, ownership, open/close.
 *   - See documentation/architecture/changelog/prd0040-preflight-ledger.md §SharedSavedResultCore Contract
 */

import React, { useState, useCallback, useEffect, useMemo } from 'react';
import type { TestResultRecord } from '../../services/testResults.service';
import type { FormativeFeedback } from '../../types/thcs-test.types';
import { OverviewTab } from './OverviewTab';
import { ListeningAudioReplacementNotice } from '../../features/assessment/listening/runtime/ListeningAudioReplacementNotice';
import { ReviewTab } from './ReviewTab';
import { FeedbackTab } from './FeedbackTab';
import {
  ReadingV2ReviewContentAdapter,
  type ReadingV2ReviewContentVariant,
} from './ReadingV2ReviewContentAdapter';
import { ListeningV2ReviewContentAdapter } from './ListeningV2ReviewContentAdapter';
import type { ListeningV2ReviewPayload } from '../../services/listening-v2/listeningV2ReviewPayload.service';

interface ListeningV2SavedResultShape {
  readonly deliveryEngine: 'listening-v2';
  readonly listeningV2ReviewPayload: ListeningV2ReviewPayload;
}

function isListeningV2SavedResult(value: unknown): value is ListeningV2SavedResultShape {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.deliveryEngine === 'listening-v2' &&
    Boolean(candidate.listeningV2ReviewPayload) &&
    typeof candidate.listeningV2ReviewPayload === 'object'
  );
}
import { isReadingV2SavedResult } from '../../services/reading-v2/readingV2ResultAdapter.service';
import {
  resolveListeningResultReviewAudio,
  type ListeningResultReviewAudioDeliveryIssuer,
  type ListeningResultReviewAudioResolution,
} from '../../features/assessment/listening/adapters/listeningResultReviewAudioResolver';
import {
  createListeningResultReviewDeliveryIssuer,
} from '../../features/assessment/listening/adapters/listeningResultReviewDeliveryClient';
import { WritingSpeakingPlaceholder } from '../test/WritingSpeakingPlaceholder';
import { SavedSectionAudio } from './SavedSectionAudio';
import { FEATURE_IDS } from '../../config/featureRegistry';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { useAuth } from '../../hooks/useAuth';
import { createExternalAudioClient, resolveThcsAudioOrigin, type ExternalAudioClient } from '../../services/externalAudioClient';
import {
  isSourceMaterialRemovedResult,
  ORIGINAL_MATERIAL_REMOVED_LABEL,
} from '../../services/resultSourceMaterialRemoval';

/* ─── Types ──────────────────────────────────────────────────────────────── */

export interface SharedSavedResultCoreSections {
  scoreSummary?: boolean;
  sectionBreakdown?: boolean;
  answerMap?: boolean;
  questionReview?: boolean;
  feedbackDisplay?: boolean;
  teacherFeedback?: boolean;
  writingPlaceholder?: boolean;
}

export interface SharedSavedResultCoreFeedbackState {
  formativeFeedback?: FormativeFeedback | null;
  feedbackLoading?: boolean;
  feedbackError?: string | null;
  needsUpgrade?: boolean;
  isEligibleForAIFeedback?: boolean;
  onRetryFeedback?: () => void;
}

export interface SharedSavedResultCoreProps {
  /** The loaded test result record. Never null when core renders. */
  result: TestResultRecord;

  /** Shell layout variant — affects spacing, sizing, and visual density */
  variant: 'slide-panel' | 'modal' | 'full-page';

  /** Which sections to render. Shells control visibility. Defaults all to true except teacherFeedback/writingPlaceholder. */
  sections?: SharedSavedResultCoreSections;

  /** Formative feedback state — passed from shell's feedback management */
  feedbackState?: SharedSavedResultCoreFeedbackState;

  /** Navigation callbacks — shells wire these to their own tab/scroll behavior */
  onNavigateToQuestion?: (questionNumber: number) => void;

  /** Optional externally controlled highlighted question number (e.g. from slide-panel tab switch). */
  highlightedQuestionNumber?: number | null;

  /** Optional callback once the temporary question highlight completes. */
  onHighlightComplete?: () => void;

  /** feedbackTiming from homework context — controls question breakdown visibility */
  feedbackTiming?: 'after_completion' | 'after_deadline' | 'never';

  /** Whether overview answer-map pills may navigate into the review surface */
  canNavigateToReview?: boolean;

  /** Viewer role for Reading V2 grouped review content inside existing shells. */
  reviewVariant?: ReadingV2ReviewContentVariant;

  /** Trusted result-review delivery boundary for registry-backed Listening audio. */
  listeningResultReviewDeliveryIssuer?: ListeningResultReviewAudioDeliveryIssuer;

  /** Deterministic clock override for delivery tests. */
  listeningResultReviewNow?: number;
}

/* ─── Constants ──────────────────────────────────────────────────────────── */

const DEFAULT_SECTIONS: Required<SharedSavedResultCoreSections> = {
  scoreSummary: true,
  sectionBreakdown: true,
  answerMap: true,
  questionReview: true,
  feedbackDisplay: true,
  teacherFeedback: false,
  writingPlaceholder: false,
};

interface ListeningResultReviewAudioRecord {
  readonly audioUrl: string;
  readonly streamUrl?: string;
  readonly assetId?: string;
  readonly versionId?: string;
}

const defaultListeningResultReviewDeliveryIssuer = createListeningResultReviewDeliveryIssuer();
type TrackReviewAction = React.ComponentProps<typeof SavedSectionAudio>['onAction'];

function ListeningSavedSectionAudio({ resultId, versionId, viewer, section, issuer, onAction }: {
  resultId: string;
  versionId: string;
  viewer: string;
  section: { sectionNumber: number; assetId: string };
  issuer: ListeningResultReviewAudioDeliveryIssuer;
  onAction: TrackReviewAction;
}) {
  const issue = useCallback((handle?: string, signal?: AbortSignal) => issuer.issue({
    assetId: section.assetId,
    context: { runtime: 'trusted-server', callerUserId: viewer },
    now: Date.now(),
    resultScope: { resultId, versionId },
  }, handle, signal), [issuer, resultId, section.assetId, versionId, viewer]);
  return <SavedSectionAudio sectionNumber={section.sectionNumber} issue={issue} onAction={onAction} />;
}

type ThcsReviewSections = Awaited<ReturnType<ExternalAudioClient['readThcsResult']>>;
function ThcsSavedSectionAudio({ client, testId, resultId, versionId, section, onAction }: {
  client: ExternalAudioClient;
  testId: string;
  resultId: string;
  versionId: string;
  section: ThcsReviewSections['sections'][number];
  onAction: TrackReviewAction;
}) {
  const { assetId, sectionId, sectionNumber } = section;
  const issue = useCallback((handle?: string, signal?: AbortSignal) => client.playThcs({
    testId, resultId, versionId, assetId, sectionId,
  }, signal, handle), [assetId, client, resultId, sectionId, testId, versionId]);
  return <SavedSectionAudio sectionNumber={sectionNumber} issue={issue} onAction={onAction} />;
}

function ThcsSavedAudio({ testId, resultId, onAction }: { testId: string; resultId: string; onAction: TrackReviewAction }) {
  const { user } = useAuth();
  const origin = resolveThcsAudioOrigin();
  const client = useMemo(() => user && origin
    ? createExternalAudioClient(origin, () => user.getIdToken()) : null, [origin, user]);
  const [recordings, setRecordings] = useState<ThcsReviewSections | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!client) return;
    const controller = new AbortController();
    client.readThcsResult(testId, resultId, controller.signal).then((data) => {
      if (!controller.signal.aborted) setRecordings(data);
    }, () => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [client, resultId, testId]);
  if (!client) return null;
  if (error) return <p role="alert">The saved recordings are unavailable.</p>;
  if (!recordings) return <p role="status">Loading saved recordings…</p>;
  return recordings.sections.map((section) => <ThcsSavedSectionAudio key={section.sectionId} client={client}
    testId={testId} resultId={resultId} versionId={recordings.versionId} section={section} onAction={onAction} />);
}

/* ─── Helpers ────────────────────────────────────────────────────────────── */

/** Presentation-only: format a timestamp for teacher feedback display */
function formatFeedbackDate(timestamp: number): string {
  const d = new Date(timestamp);
  return d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getFeedbackTeacherName(result: TestResultRecord): string {
  return (result as any).feedbackUpdatedByTeacherName
    || (result as any).feedbackUpdatedBy
    || 'Your Teacher';
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function isListeningSavedResult(result: TestResultRecord): boolean {
  return String(result.testSkill || '').toLowerCase() === 'listening'
    || String(result.testType || '').toLowerCase() === 'listening';
}

function getListeningResultReviewAudioRecord(
  result: TestResultRecord,
): ListeningResultReviewAudioRecord | null {
  if (isSourceMaterialRemovedResult(result)) return null;
  if (!isListeningSavedResult(result)) return null;
  const record = (result as any).listeningResultReviewAudio;
  const audioUrl = optionalString(record?.audioUrl);
  if (!audioUrl) return null;
  return {
    audioUrl,
    streamUrl: optionalString(record?.streamUrl),
    assetId: optionalString(record?.assetId),
    versionId: optionalString(record?.versionId),
  };
}

function getListeningResultReviewSource(
  resolution: ListeningResultReviewAudioResolution,
): string {
  return resolution.deliveryMode === 'authorized'
    ? resolution.delivery.url
    : (resolution.streamUrl || resolution.audioUrl);
}

/* ─── Sub-components (vanilla, no Mantine) ───────────────────────────────── */

/**
 * TeacherFeedbackCard — vanilla replacement for Mantine-based FeedbackDisplay.
 * Used only for the full-page shell (LegacyResultDetailView) teacher feedback.
 */
const TeacherFeedbackCard: React.FC<{
  feedback: string;
  teacherName?: string;
  updatedAt: number;
  isOverall?: boolean;
  questionNumber?: number;
}> = ({ feedback, teacherName, updatedAt, isOverall, questionNumber }) => (
  <div
    style={{
      padding: '1rem 1.25rem',
      borderRadius: '0.75rem',
      border: isOverall ? '1px solid rgba(99,102,241,0.18)' : '1px solid #e2e8f0',
      background: isOverall
        ? 'linear-gradient(135deg, rgba(99,102,241,0.04), rgba(59,130,246,0.06))'
        : '#f8fafc',
    }}
    data-testid={isOverall ? 'teacher-feedback-overall' : `teacher-feedback-q${questionNumber}`}
  >
    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
      <span style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 600 }}>
        💬 {teacherName || 'Teacher'}
      </span>
      <span style={{ fontSize: '0.7rem', color: '#94a3b8' }}>
        {formatFeedbackDate(updatedAt)}
      </span>
    </div>
    <div style={{ fontSize: '0.9rem', lineHeight: 1.6, color: '#334155' }}>
      {feedback}
    </div>
  </div>
);

/* ─── Main Component ─────────────────────────────────────────────────────── */

export const SharedSavedResultCore: React.FC<SharedSavedResultCoreProps> = ({
  result,
  variant,
  sections: sectionsProp,
  feedbackState,
  onNavigateToQuestion,
  highlightedQuestionNumber: highlightedQuestionProp,
  onHighlightComplete: onHighlightCompleteProp,
  feedbackTiming = 'after_completion',
  canNavigateToReview = true,
  reviewVariant = 'teacher',
  listeningResultReviewDeliveryIssuer,
  listeningResultReviewNow,
}) => {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.results);
  const sections = useMemo(
    () => ({ ...DEFAULT_SECTIONS, ...sectionsProp }),
    [sectionsProp],
  );

  // Internal navigation state for cross-section question highlighting
  const [highlightedQuestion, setHighlightedQuestion] = useState<number | null>(null);
  const effectiveHighlightedQuestion = highlightedQuestionProp ?? highlightedQuestion;

  const handleNavigateToQuestion = useCallback(
    (questionNumber: number | null) => {
      if (questionNumber != null && onNavigateToQuestion) {
        onNavigateToQuestion(questionNumber);
      }
      setHighlightedQuestion(questionNumber);
    },
    [onNavigateToQuestion],
  );

  const handleHighlightComplete = useCallback(() => {
    setHighlightedQuestion(null);
    onHighlightCompleteProp?.();
  }, [onHighlightCompleteProp]);

  // Derive feedback props
  const feedbackLoading = feedbackState?.feedbackLoading ?? false;
  const feedbackError = feedbackState?.feedbackError ?? null;
  const isEligibleForAIFeedback = feedbackState?.isEligibleForAIFeedback ?? false;
  const onRetryFeedback = feedbackState?.onRetryFeedback;

  // Determine whether detailed feedback sections should be shown
  const showDetailedFeedback = feedbackTiming !== 'never';
  const showQuestionReview = sections.questionReview && showDetailedFeedback;
  const isReadingV2Result = isReadingV2SavedResult(result);
  const isListeningV2Result = isListeningV2SavedResult(result);
  const sourceMaterialRemoved = isSourceMaterialRemovedResult(result) && !isReadingV2Result && !isListeningV2Result;
  const listeningReviewAudio = useMemo(
    () => getListeningResultReviewAudioRecord(result),
    [result],
  );
  const [listeningAudioResolution, setListeningAudioResolution] =
    useState<ListeningResultReviewAudioResolution | null>(null);

  useEffect(() => {
    let cancelled = false;

    if (!showQuestionReview || !listeningReviewAudio) {
      setListeningAudioResolution(null);
      return () => {
        cancelled = true;
      };
    }

    resolveListeningResultReviewAudio({
      resultId: result.resultId,
      viewerUserId: result.studentId,
      now: listeningResultReviewNow ?? Date.now(),
      audio: listeningReviewAudio,
      deliveryIssuer: listeningResultReviewDeliveryIssuer ?? defaultListeningResultReviewDeliveryIssuer,
    })
      .then((resolution) => {
        if (cancelled) return;
        setListeningAudioResolution(resolution);
      })
      .catch(() => {
        if (cancelled) return;
        setListeningAudioResolution(null);
      });

    return () => {
      cancelled = true;
    };
  }, [
    listeningResultReviewDeliveryIssuer,
    listeningResultReviewNow,
    listeningReviewAudio,
    result.resultId,
    result.studentId,
    showQuestionReview,
  ]);

  // Variant-specific spacing
  const gapSize = variant === 'full-page' ? '2rem' : variant === 'modal' ? '1.5rem' : '0';

  return (
    <div
      className="ssrc-root"
      data-testid="shared-saved-result-core"
      data-variant={variant}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: gapSize,
      }}
    >
      {/* ── Score Summary + Answer Map + Section Breakdown (Overview) ── */}
      {isListeningSavedResult(result) && <ListeningAudioReplacementNotice testId={result.testId} recordedAt={result.submittedAt ?? result.createdAt}
        replaced={listeningAudioResolution?.kind === 'authorized-asset-delivery' && listeningAudioResolution.delivery.audioReplaced} />}
      {sourceMaterialRemoved && (
        <div
          data-testid="ssrc-source-material-removed"
          style={{
            padding: '0.75rem 1rem',
            borderRadius: '0.75rem',
            border: '1px solid #cbd5e1',
            background: '#f8fafc',
            color: '#475569',
            fontSize: '0.875rem',
            fontWeight: 600,
          }}
        >
          {ORIGINAL_MATERIAL_REMOVED_LABEL}
        </div>
      )}

      {(sections.scoreSummary || sections.answerMap || sections.sectionBreakdown) && (
        <OverviewTab
          result={result}
          onTabSwitch={() => {}}
          onHighlightQuestion={handleNavigateToQuestion}
          formativeFeedbackLoading={feedbackLoading}
          feedbackError={feedbackError}
          onRetryFeedback={onRetryFeedback}
          showSectionBreakdown={sections.sectionBreakdown}
          reviewNavigationEnabled={canNavigateToReview}
          viewerRole={reviewVariant === 'teacher' ? 'teacher' : 'student'}
        />
      )}

      {/* ── Teacher Overall Feedback (full-page shell only) ── */}
      {sections.teacherFeedback && result.overallFeedback && (
        <div data-testid="ssrc-teacher-overall-feedback">
          <TeacherFeedbackCard
            feedback={result.overallFeedback}
            teacherName={getFeedbackTeacherName(result)}
            updatedAt={(result as any).feedbackUpdatedAt || Date.now()}
            isOverall
          />
        </div>
      )}

      {showQuestionReview && listeningAudioResolution && (
        <div data-testid="ssrc-listening-review-audio-region">
          <audio
            aria-label="Result review audio"
            controls
            data-delivery-mode={listeningAudioResolution.deliveryMode}
            data-testid="ssrc-listening-review-audio"
            preload="metadata"
            src={getListeningResultReviewSource(listeningAudioResolution)}
          />
        </div>
      )}
      {showQuestionReview && !isListeningV2Result && !sourceMaterialRemoved && result.materialVersionId && (() => {
        const savedSections = (result.listeningReviewSections ?? []).filter((section) => Boolean(section.assetId));
        if (savedSections.length === 0) return null;
        const questions = result.questionResults ?? [];
        const hasSectionTaggedQuestions = questions.some((q) => {
          const rec = q as { sectionNumber?: number; partNumber?: number; section?: number };
          return typeof (rec.sectionNumber ?? rec.partNumber ?? rec.section) === 'number';
        });
        if (hasSectionTaggedQuestions) {
          return null;
        }
        return savedSections.map((section) => (
          <ListeningSavedSectionAudio
            key={`${result.resultId}:${section.sectionNumber}`}
            resultId={result.resultId}
            versionId={result.materialVersionId!}
            viewer={result.studentId}
            section={section}
            issuer={listeningResultReviewDeliveryIssuer ?? defaultListeningResultReviewDeliveryIssuer}
            onAction={trackAction}
          />
        ));
      })()}
      {showQuestionReview && !sourceMaterialRemoved && result.testType === 'THCS-THPT' && result.materialVersionId &&
        <ThcsSavedAudio key={result.resultId} testId={result.testId} resultId={result.resultId} onAction={trackAction} />}

      {/* ── Question Review ── */}
      {showQuestionReview && (
        isReadingV2Result ? (
          <ReadingV2ReviewContentAdapter
            resultId={result.resultId}
            variant={reviewVariant}
            reviewPayload={result.readingV2.reviewPayload}
            highlightedQuestionNumber={effectiveHighlightedQuestion}
            onHighlightComplete={handleHighlightComplete}
          />
        ) : isListeningV2SavedResult(result) ? (
          <ListeningV2ReviewContentAdapter
            resultId={result.resultId}
            testId={result.testId}
            recordedAt={result.submittedAt}
            reviewPayload={result.listeningV2ReviewPayload}
            scrollToQuestionNumber={effectiveHighlightedQuestion}
            onScrollHandled={handleHighlightComplete}
          />
        ) : (() => {
          const savedSections = (!sourceMaterialRemoved && result.materialVersionId)
            ? (result.listeningReviewSections ?? []).filter((section) => Boolean(section.assetId))
            : [];
          const questions = result.questionResults ?? [];
          const hasSectionTaggedQuestions = savedSections.length > 0 && questions.some((q) => {
            const rec = q as { sectionNumber?: number; partNumber?: number; section?: number };
            return typeof (rec.sectionNumber ?? rec.partNumber ?? rec.section) === 'number';
          });
          if (!hasSectionTaggedQuestions) {
            return (
              <ReviewTab
                result={result}
                highlightedQuestionNumber={effectiveHighlightedQuestion}
                onHighlightComplete={handleHighlightComplete}
                viewerRole={reviewVariant === 'teacher' ? 'teacher' : 'student'}
              />
            );
          }

          return (
            <div className="ssrc-inline-listening-sections" data-testid="ssrc-inline-listening-sections">
              {savedSections.map((section) => {
                const sectionQuestions = questions.filter((q) => {
                  const rec = q as { sectionNumber?: number; partNumber?: number; section?: number };
                  const num = rec.sectionNumber ?? rec.partNumber ?? rec.section;
                  return num === section.sectionNumber;
                });
                return (
                  <section
                    key={`${result.resultId}:inline-section:${section.sectionNumber}`}
                    data-testid={`ssrc-listening-section-${section.sectionNumber}`}
                  >
                    <ListeningSavedSectionAudio
                      resultId={result.resultId}
                      versionId={result.materialVersionId!}
                      viewer={result.studentId}
                      section={section}
                      issuer={listeningResultReviewDeliveryIssuer ?? defaultListeningResultReviewDeliveryIssuer}
                      onAction={trackAction}
                    />
                    {sectionQuestions.length > 0 && (
                      <ReviewTab
                        result={{ ...result, questionResults: sectionQuestions }}
                        highlightedQuestionNumber={effectiveHighlightedQuestion}
                        onHighlightComplete={handleHighlightComplete}
                        viewerRole={reviewVariant === 'teacher' ? 'teacher' : 'student'}
                      />
                    )}
                  </section>
                );
              })}
            </div>
          );
        })()
      )}

      {/* ── Per-Question Teacher Feedback (full-page shell only) ── */}
      {sections.teacherFeedback && showDetailedFeedback && result.questionResults && (
        <div data-testid="ssrc-teacher-question-feedback">
          {result.questionResults
            .filter((qr: any) => qr.teacherFeedback)
            .map((qr: any) => (
              <TeacherFeedbackCard
                key={qr.questionNumber}
                feedback={qr.teacherFeedback}
                teacherName={getFeedbackTeacherName(result)}
                updatedAt={(result as any).feedbackUpdatedAt || Date.now()}
                questionNumber={qr.questionNumber}
              />
            ))}
        </div>
      )}

      {/* ── Feedback Display (AI analysis, recommendations, trend, class position) ── */}
      {sections.feedbackDisplay && showDetailedFeedback && (
        <FeedbackTab
          result={result}
          feedbackLoading={feedbackLoading}
          feedbackError={feedbackError}
          onRetryFeedback={onRetryFeedback}
          isEligibleForAIFeedback={isEligibleForAIFeedback}
        />
      )}

      {/* ── Writing/Speaking Placeholder (full-page shell only) ── */}
      {sections.writingPlaceholder && ((result as any).writingSubmission || (result as any).speakingSubmission) && (
        <WritingSpeakingPlaceholder
          type={result.testSkill === 'speaking' ? 'speaking' : 'writing'}
          submission={(result as any).writingSubmission || (result as any).speakingSubmission}
          status={(result as any).markingStatus as 'auto-marked' | 'pending-review' | 'manually-marked' | undefined}
        />
      )}

      {/* ── Empty State: No question results at all ── */}
      {!isReadingV2Result && !isListeningV2Result && !result.questionResults?.length && !sections.writingPlaceholder && (
        <div
          style={{
            textAlign: 'center',
            padding: '2rem',
            color: '#64748b',
            fontSize: '0.9rem',
          }}
          data-testid="ssrc-empty-questions"
        >
          No question results available for this test.
        </div>
      )}
    </div>
  );
};

export default SharedSavedResultCore;
