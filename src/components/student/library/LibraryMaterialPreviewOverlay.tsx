import React, { useEffect, useState } from 'react';
import { StudentOverlaySurface } from '../ui';
import type { StudentMaterialSearchItem } from '../../../services/studentMaterialSearch.service';
import type { SoloSessionProgress } from '../../../types/practice.types';
import { readSoloProgress } from '../../../services/soloProgress.service';
import { hasWritingProgress } from '../../../services/writingProgress.service';
import { storage } from '../../../core/platform/storage';
import {
  formatExamTypeLabel,
  formatMaterialKindLabel,
  formatSkillLabel,
} from './libraryLabels';

export interface LibraryMaterialPreviewOverlayProps {
  item: StudentMaterialSearchItem | null;
  studentId: string;
  isMobile: boolean;
  onClose: () => void;
  onStartPractice: (item: StudentMaterialSearchItem, savedProgress: SoloSessionProgress | null) => void;
  onOpenBook: (item: StudentMaterialSearchItem) => void;
}

function formatShortLastPracticed(ts?: number): string | null {
  if (!ts) return null;
  return new Date(ts).toLocaleDateString('en-US', { day: 'numeric', month: 'short' });
}

/**
 * Material / Book Preview Surface (LB-7, library-preview-375.png).
 *
 * Desktop: slide-over. Phone: bottom sheet.
 * Renders clean hairline key-value rows (`Questions`, `Time allowed`, `Your best result`,
 * `Completed attempts`, `Last practiced`) + quiet preview note + full-width primary CTA.
 */
export const LibraryMaterialPreviewOverlay: React.FC<LibraryMaterialPreviewOverlayProps> = ({
  item,
  studentId,
  isMobile,
  onClose,
  onStartPractice,
  onOpenBook,
}) => {
  const [savedProgress, setSavedProgress] = useState<SoloSessionProgress | null>(null);
  const [hasOtherDraft, setHasOtherDraft] = useState(false);
  const [checkingProgress, setCheckingProgress] = useState(false);
  const [coverFailed, setCoverFailed] = useState(false);

  useEffect(() => {
    setCoverFailed(false);
    setSavedProgress(null);
    setHasOtherDraft(false);

    if (!item || !studentId || item.materialKind === 'book') {
      setCheckingProgress(false);
      return;
    }

    let cancelled = false;
    setCheckingProgress(true);

    Promise.all([
      readSoloProgress({
        materialId: item.materialId,
        studentId,
        scopeContext: { mode: 'self_study' },
      }).catch(() => ({ progress: null })),
      hasWritingProgress({
        materialId: item.materialId,
        studentId,
        scopeContext: { mode: 'self_study' },
      }).catch(() => false),
      storage.keys(`reading-v2:practice:${studentId}:${item.materialId}:`).catch(() => [] as string[]),
    ])
      .then(([soloResult, writingDraftExists, readingV2Keys]) => {
        if (!cancelled) {
          setSavedProgress(soloResult.progress);
          setHasOtherDraft(Boolean(writingDraftExists || readingV2Keys.length > 0));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setCheckingProgress(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [item, studentId]);

  if (!item) return null;

  const isBook = item.materialKind === 'book';
  const examLabel = formatExamTypeLabel(item.examType);
  const skillLabel = formatSkillLabel(item.skillId);
  const kindLabel = formatMaterialKindLabel(item.materialKind);
  const history = item.studentHistory;
  const hasAttempted = Boolean(history && history.attemptCount > 0);
  const lastPracticedLabel = formatShortLastPracticed(history?.lastPracticed);
  const primaryLabel = isBook
    ? 'Open Book'
    : savedProgress || hasOtherDraft
      ? 'Resume'
      : hasAttempted
        ? 'Practice again'
        : 'Practice';

  const subtitleParts = [
    skillLabel,
    kindLabel,
    examLabel,
    typeof item.gradeLevel === 'number' ? `Grade ${item.gradeLevel}` : null,
  ].filter((part, idx, arr): part is string => Boolean(part) && arr.indexOf(part) === idx);

  return (
    <StudentOverlaySurface
      open={Boolean(item)}
      onClose={onClose}
      variant={isMobile ? 'bottom-sheet' : 'slide-over'}
      title={item.title}
      testId="library-material-preview"
      footer={
        <button
          type="button"
          className="student-btn student-btn--primary"
          style={{ width: '100%' }}
          disabled={checkingProgress}
          data-testid="library-preview-primary-cta"
          onClick={() => {
            if (isBook) {
              onOpenBook(item);
            } else {
              onStartPractice(item, savedProgress);
            }
          }}
        >
          {checkingProgress ? 'Checking…' : primaryLabel}
        </button>
      }
    >
      <div className="student-lib-preview">
        {subtitleParts.length > 0 && (
          <p className="student-lib-preview__subtitle">{subtitleParts.join(' · ')}</p>
        )}

        {isBook && item.coverUrl && !coverFailed && (
          <div style={{ maxWidth: 136 }}>
            <div className="student-book-cover-wrap student-book-cover-wrap--image">
              <img
                src={item.coverUrl}
                alt=""
                className="student-book-cover-img"
                onError={() => setCoverFailed(true)}
              />
            </div>
          </div>
        )}

        {item.description && (
          <p className="student-lib-preview__desc">{item.description}</p>
        )}

        {item.authors && item.authors.length > 0 && (
          <p className="student-lib-preview__subtitle">By {item.authors.join(', ')}</p>
        )}

        <dl className="student-lib-preview__facts">
          {typeof item.questionCount === 'number' && item.questionCount > 0 && (
            <div className="student-lib-preview__fact-row">
              <dt>Questions</dt>
              <dd>{item.questionCount}</dd>
            </div>
          )}

          {typeof item.durationMinutes === 'number' && item.durationMinutes > 0 && (
            <div className="student-lib-preview__fact-row">
              <dt>Time allowed</dt>
              <dd>{item.durationMinutes} minutes</dd>
            </div>
          )}

          {isBook && typeof item.physicalPageCount === 'number' && item.physicalPageCount > 0 && (
            <div className="student-lib-preview__fact-row">
              <dt>Pages</dt>
              <dd>{item.physicalPageCount} pages</dd>
            </div>
          )}

          {hasAttempted && history && typeof history.bestScore === 'number' && history.bestScore > 0 && (
            <div className="student-lib-preview__fact-row">
              <dt>Your best result</dt>
              <dd>{Math.round(history.bestScore)}%</dd>
            </div>
          )}

          {hasAttempted && history && (
            <div className="student-lib-preview__fact-row">
              <dt>Completed attempts</dt>
              <dd>{history.attemptCount}</dd>
            </div>
          )}

          {lastPracticedLabel && (
            <div className="student-lib-preview__fact-row">
              <dt>Last practiced</dt>
              <dd>{lastPracticedLabel}</dd>
            </div>
          )}

          {!isBook && savedProgress && (
            <div className="student-lib-preview__fact-row">
              <dt>Saved session</dt>
              <dd style={{ color: 'var(--student-accent)' }}>In progress</dd>
            </div>
          )}
        </dl>

        {!isBook && (
          <p className="student-lib-preview__note">
            Previewing does not start a timer or an attempt.
          </p>
        )}
      </div>
    </StudentOverlaySurface>
  );
};
