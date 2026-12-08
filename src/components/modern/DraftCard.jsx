import React from 'react';
import { Card, CardBody, CardFooter, Button } from './index';
import { EditIcon, DeleteIcon, ClockIcon } from './icons.jsx';
import './DraftCard.css';
import './TestCard.css'; // Shared badge classes

// Internal utility — NOT exported
function timeAgo(updatedAt) {
  const date = updatedAt instanceof Date ? updatedAt : new Date(updatedAt || 0);
  const timeDiff = Date.now() - date.getTime();
  if (!Number.isFinite(timeDiff) || timeDiff < 0) return 'Just now';
  const minutes = Math.floor(timeDiff / 60000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days}d ago`;
  if (hours > 0) return `${hours}h ago`;
  if (minutes > 0) return `${minutes}m ago`;
  return 'Just now';
}

function resolveDraftKind(draft) {
  if (draft?.draftKind === 'reading-v2-composition') {
    return 'reading-v2-composition';
  }
  if (draft?.draftKind === 'listening-v2' || draft?.engine === 'listening-v2') {
    return 'listening-v2';
  }
  if (draft?.draftKind === 'listening' || (draft?.testType === 'IELTS' && String(draft?.skill || '').toLowerCase() === 'listening')) {
    return 'listening';
  }
  if (draft?.draftKind === 'writing' || (draft?.testType === 'IELTS' && String(draft?.skill || '').toLowerCase() === 'writing')) {
    return 'writing';
  }
  return 'thcs';
}

const KIND_LABELS = {
  'reading-v2-composition': 'IELTS Reading',
  listening: 'IELTS Listening',
  'listening-v2': 'IELTS Listening',
  writing: 'IELTS Writing',
  thcs: 'THCS-THPT',
};

const DraftCard = ({ draft, onResume, onDelete, selection }) => {
  const meta = draft.metadata || {};
  const draftKind = resolveDraftKind(draft);
  const styleKind = draftKind === 'listening-v2'
    ? 'listening'
    : draftKind === 'reading-v2-composition'
      ? 'reading'
      : draftKind;
  const title = meta.title || draft?.title || 'Untitled Draft';

  const taskCount = Array.isArray(draft?.tasks)
    ? draft.tasks.length
    : (meta.format === 'full-test' ? 2 : (meta.format ? 1 : 0));

  const questionCount = Number(draft?.questionCount) || 0;
  const passageCount = Number(draft?.passageCount)
    || (Array.isArray(draft?.composition?.passageRefs) ? draft.composition.passageRefs.length : 0);
  const answeredCount = Number(draft?.answeredCount ?? 0);
  const sectionCount = Number(draft?.sectionCount) || 0;
  const audioReadyCount = Number(draft?.audioReadyCount) || 0;

  const isListeningReady = draftKind === 'listening'
    && questionCount > 0
    && answeredCount === questionCount
    && sectionCount > 0
    && audioReadyCount === sectionCount;
  const isListeningV2Ready = draftKind === 'listening-v2' && questionCount > 0;
  const isReadingV2CompositionReady = draftKind === 'reading-v2-composition' && passageCount > 0;
  const isWritingReady = draftKind === 'writing' && taskCount > 0;
  const isThcsReady = draftKind === 'thcs' && questionCount > 0;
  const isReadyToPublish = isListeningReady
    || isListeningV2Ready
    || isReadingV2CompositionReady
    || isWritingReady
    || isThcsReady;

  const readinessLabel = draft.status === 'published'
    ? 'Published'
    : (isReadyToPublish ? 'Ready to publish' : 'In progress');
  const readinessClass = draft.status === 'published' || isReadyToPublish
    ? 'draft-card__status--ready'
    : 'draft-card__status--editing';

  const updatedDate = draft.updatedAt instanceof Date ? draft.updatedAt : new Date(draft.updatedAt || 0);
  const fullTimestamp = Number.isFinite(updatedDate.getTime()) && updatedDate.getTime() > 0
    ? updatedDate.toLocaleString()
    : undefined;

  return (
    <Card
      variant="default"
      hover={false}
      className={`draft-card draft-card--${styleKind}${selection?.checked ? ' draft-card--selected' : ''}`}
    >
      <CardBody className="draft-card__body">
        <div className="draft-card__header">
          <div className="draft-card__header-left">
            {selection && (
              <label className="draft-card__selection">
                <input
                  type="checkbox"
                  checked={selection.checked}
                  disabled={selection.disabled}
                  aria-label={selection.label}
                  onChange={selection.onChange}
                />
              </label>
            )}
            <span className={`draft-card__kind draft-card__kind--${styleKind}`}>
              {KIND_LABELS[draftKind]}
            </span>
          </div>
          <span className={`draft-card__status ${readinessClass}`}>
            {readinessLabel}
          </span>
        </div>

        <h3 className="draft-card__title" title={title}>
          {title}
        </h3>

        {/* Readiness & metadata badges */}
        <div className="draft-card__meta">
          {draftKind === 'listening' && (
            <>
              <span
                className={`draft-card__chip ${questionCount > 0 && answeredCount === questionCount ? 'draft-card__chip--ok' : 'draft-card__chip--warn'}`}
              >
                {questionCount > 0 ? `${answeredCount}/${questionCount} Q answered` : '0 Q'}
              </span>
              <span
                className={`draft-card__chip ${sectionCount > 0 && audioReadyCount === sectionCount ? 'draft-card__chip--ok' : 'draft-card__chip--warn'}`}
              >
                {sectionCount > 0 ? `${audioReadyCount}/${sectionCount} audio` : 'No audio'}
              </span>
              <span className="draft-card__chip draft-card__chip--neutral">
                {draft.isPublic ? 'Public' : 'Private'}
              </span>
              {draft.displayMode && (
                <span className="draft-card__chip draft-card__chip--neutral">
                  {draft.displayMode === 'image' ? 'Image mode' : 'Text mode'}
                </span>
              )}
            </>
          )}

          {draftKind === 'listening-v2' && (
            <>
              <span className={`draft-card__chip ${questionCount > 0 ? 'draft-card__chip--ok' : 'draft-card__chip--warn'}`}>
                {questionCount} question{questionCount === 1 ? '' : 's'}
              </span>
              <span className="draft-card__chip draft-card__chip--neutral">
                {meta.duration || 30} min
              </span>
              {(draft.draftClassificationLabel || meta.draftClassificationLabel) && (
                <span className="draft-card__chip draft-card__chip--neutral">
                  {draft.draftClassificationLabel || meta.draftClassificationLabel}
                </span>
              )}
            </>
          )}

          {draftKind === 'reading-v2-composition' && (
            <>
              <span className={`draft-card__chip ${passageCount > 0 ? 'draft-card__chip--ok' : 'draft-card__chip--warn'}`}>
                {passageCount} passage{passageCount === 1 ? '' : 's'}
              </span>
              <span className="draft-card__chip draft-card__chip--neutral">
                {questionCount} question{questionCount === 1 ? '' : 's'}
              </span>
              <span className="draft-card__chip draft-card__chip--neutral">
                {draft.visibility === 'public' ? 'Public' : 'Private'}
              </span>
            </>
          )}

          {draftKind === 'writing' && (
            <>
              <span className={`draft-card__chip ${taskCount > 0 ? 'draft-card__chip--ok' : 'draft-card__chip--warn'}`}>
                {taskCount} task{taskCount === 1 ? '' : 's'}
              </span>
              <span className="draft-card__chip draft-card__chip--neutral">
                {meta.duration || 60} min
              </span>
            </>
          )}

          {draftKind === 'thcs' && (
            <>
              <span className={`draft-card__chip ${questionCount > 0 ? 'draft-card__chip--ok' : 'draft-card__chip--warn'}`}>
                {questionCount} Q
              </span>
              <span className="draft-card__chip draft-card__chip--neutral">
                Grade {meta.gradeLevel || '?'}
              </span>
              {meta.examType && (
                <span className="draft-card__chip draft-card__chip--neutral">
                  {meta.examType}
                </span>
              )}
            </>
          )}
        </div>

        {/* Last edited timestamp */}
        <div className="draft-card__timestamp" title={fullTimestamp}>
          <ClockIcon size={12} aria-hidden="true" />
          <span>Last edited {timeAgo(draft.updatedAt)}</span>
        </div>
      </CardBody>

      <CardFooter className="draft-card__footer">
        <Button
          variant="primary"
          size="sm"
          onClick={() => onResume(draft)}
          className="draft-card__action-primary"
        >
          <EditIcon size={14} style={{ marginRight: '0.25rem' }} />
          Resume Editing
        </Button>
        <Button
          variant="danger"
          size="sm"
          onClick={() => onDelete(draft)}
          className="draft-card__action-danger"
        >
          <DeleteIcon size={14} style={{ marginRight: '0.25rem' }} />
          {draftKind === 'listening' ? 'Discard' : 'Delete'}
        </Button>
      </CardFooter>
    </Card>
  );
};

export default React.memo(DraftCard);
