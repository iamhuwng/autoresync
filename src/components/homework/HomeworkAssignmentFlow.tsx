import { useCallback, useEffect, useRef, useState } from 'react';
import type { BookHomeworkPreviewDraft } from '../../services/book-homework/bookHomeworkPreview.service';
import type { BookHomeworkAssignmentPreviewSource } from '../../services/book-homework/bookHomeworkAssignmentIntent';
import type { HomeworkContentRef, HomeworkTarget } from '../../types/homework.types';
import { HomeworkCreateModal, type HomeworkCreateModalProps } from './HomeworkCreateModal';
import { dispatchExternalNotificationSafely } from '../notifications/external';
import { createBookRecoveryStore, type BookRecoveryStore } from './bookRecoveryStore';
import {
  advanceBulkHomeworkSession,
  buildBulkHomeworkSubmitInputs,
  createBulkHomeworkSession,
  createBulkHomeworkSubmissionState,
  deriveBulkHomeworkInitialDraft,
  editBulkHomeworkItem,
  getConfiguredBulkHomeworkItems,
  goToPreviousBulkHomeworkItem,
  runBulkHomeworkSubmission,
  setBulkHomeworkTarget,
  type BulkHomeworkDraftInput,
  type BulkHomeworkSession,
  type BulkHomeworkSessionItem,
  type BulkHomeworkSubmissionState,
} from './bulkHomeworkSession';

export type HomeworkAudience =
  | { readonly mode: 'choose' }
  | {
      readonly mode: 'preselected';
      readonly target: HomeworkTarget;
      readonly locked?: boolean;
    };

export type HomeworkAssignmentIntent =
  | {
      readonly kind: 'browse';
      readonly audience?: HomeworkAudience;
      readonly initialFilter?: HomeworkCreateModalProps['preselectedMaterialFilter'];
      readonly initialTags?: readonly string[];
      readonly lessonContextLabel?: string;
      readonly defaultDueDateMs?: number;
      readonly readBookCurrentPublication?: HomeworkCreateModalProps['readBookCurrentPublication'];
      readonly createHomeworkAssignment?: HomeworkCreateModalProps['createHomeworkAssignment'];
    }
  | {
      readonly kind: 'material';
      readonly materialId?: string;
      readonly material?: HomeworkCreateModalProps['preselectedMaterial'];
      readonly materialFilter?: HomeworkCreateModalProps['preselectedMaterialFilter'];
      readonly contentRef?: HomeworkContentRef;
      readonly readingPassage?: HomeworkCreateModalProps['preselectedReadingPassage'];
      readonly readingPassageSet?: HomeworkCreateModalProps['preselectedReadingPassageSet'];
      readonly audience?: HomeworkAudience;
      readonly createHomeworkAssignment?: HomeworkCreateModalProps['createHomeworkAssignment'];
    }
  | {
      readonly kind: 'batch';
      readonly items: readonly [BulkHomeworkSessionItem, ...BulkHomeworkSessionItem[]];
      readonly audience?: HomeworkAudience;
      readonly mapItemToModalProps: (
        item: BulkHomeworkSessionItem,
      ) => Pick<
        HomeworkCreateModalProps,
        | 'preselectedMaterialId'
        | 'preselectedMaterial'
        | 'preselectedMaterialFilter'
        | 'preselectedReadingPassage'
        | 'preselectedContentRef'
      >;
      readonly submitItem: (input: BulkHomeworkDraftInput, index: number) => Promise<string>;
      readonly onItemCommitted?: (
        homeworkId: string,
        input: BulkHomeworkDraftInput,
        index: number,
      ) => void;
    }
  | {
      readonly kind: 'book-handoff';
      readonly bookId: string;
      readonly unitKey: string;
      readonly bookTitle: string;
      readonly bookRecoveryStore?: BookRecoveryStore;
      readonly loadBookHomeworkPreviewSource?: HomeworkCreateModalProps['loadBookHomeworkPreviewSource'];
      readonly onForkBeforeAssign?: () => void;
    }
  | {
      readonly kind: 'book-preview';
      readonly source: BookHomeworkAssignmentPreviewSource;
      readonly bookRecoveryStore?: BookRecoveryStore;
      readonly onConfirm?: (draft: BookHomeworkPreviewDraft) => Promise<string | void> | string | void;
      readonly onForkBeforeAssign?: () => void;
    };

export type HomeworkAssignmentResult =
  | {
      readonly status: 'committed';
      readonly kind: HomeworkAssignmentIntent['kind'];
      readonly assignmentIds: readonly string[];
    }
  | {
      readonly status: 'partial';
      readonly kind: 'batch';
      readonly committedIds: readonly string[];
      readonly failedIndex: number;
      readonly uncertain: boolean;
      readonly error: string;
    }
  | {
      readonly status: 'cancelled';
      readonly kind: HomeworkAssignmentIntent['kind'];
      readonly committedIds: readonly string[];
    }
  | {
      readonly status: 'failed';
      readonly kind: HomeworkAssignmentIntent['kind'];
      readonly error: string;
    };

export interface HomeworkAssignmentFlowProps {
  readonly intent: HomeworkAssignmentIntent | null;
  readonly onFinish: (result: HomeworkAssignmentResult) => void;
}

const mapAudienceToModalProps = (
  audience?: HomeworkAudience,
): Pick<HomeworkCreateModalProps, 'preselectedTarget' | 'skipTargetSelection'> => {
  if (!audience || audience.mode === 'choose') {
    return {};
  }
  return {
    preselectedTarget: audience.target,
    skipTargetSelection: Boolean(audience.locked),
  };
};

const getInitialLockedBatchTarget = (audience?: HomeworkAudience): HomeworkTarget | null =>
  audience?.mode === 'preselected' && audience.locked ? audience.target : null;

export function HomeworkAssignmentFlow({ intent, onFinish }: HomeworkAssignmentFlowProps) {
  const [fallbackBookRecoveryStore] = useState<BookRecoveryStore>(() => createBookRecoveryStore());
  const [batchSession, setBatchSession] = useState<BulkHomeworkSession | null>(() =>
    intent?.kind === 'batch'
      ? createBulkHomeworkSession(intent.items, getInitialLockedBatchTarget(intent.audience))
      : null,
  );

  const batchItemsRef = useRef<readonly BulkHomeworkSessionItem[] | null>(
    intent?.kind === 'batch' ? intent.items : null,
  );
  const batchAdvanceGuardRef = useRef<{
    items: readonly BulkHomeworkSessionItem[];
    index: number;
  } | null>(null);
  const batchSubmissionRef = useRef<BulkHomeworkSubmissionState | null>(
    intent?.kind === 'batch' ? createBulkHomeworkSubmissionState(intent.items) : null,
  );
  const lastBatchFailureRef = useRef<{
    failedIndex: number;
    uncertain: boolean;
    error: string;
  } | null>(null);
  const finishedCurrentIntentRef = useRef(false);

  // Reset per-intent session tracking when intent opens, closes, or switches batch items
  useEffect(() => {
    finishedCurrentIntentRef.current = false;
    lastBatchFailureRef.current = null;
    batchAdvanceGuardRef.current = null;

    if (intent?.kind === 'batch') {
      if (batchItemsRef.current !== intent.items) {
        batchItemsRef.current = intent.items;
        batchSubmissionRef.current = createBulkHomeworkSubmissionState(intent.items);
        setBatchSession(
          createBulkHomeworkSession(intent.items, getInitialLockedBatchTarget(intent.audience)),
        );
      }
    } else {
      batchItemsRef.current = null;
      batchSubmissionRef.current = null;
      setBatchSession(null);
    }
  }, [intent]);

  const emitFinishOnce = useCallback(
    (result: HomeworkAssignmentResult) => {
      if (finishedCurrentIntentRef.current) return;
      finishedCurrentIntentRef.current = true;
      onFinish(result);
    },
    [onFinish],
  );

  const handleClose = useCallback(() => {
    if (!intent) return;
    if (intent.kind === 'batch') {
      const committedIds = [...(batchSubmissionRef.current?.committedIds ?? [])];
      const failure = lastBatchFailureRef.current;
      if (failure && (failure.uncertain || committedIds.length > 0)) {
        emitFinishOnce({
          status: 'partial',
          kind: 'batch',
          committedIds,
          failedIndex: failure.failedIndex,
          uncertain: failure.uncertain,
          error: failure.error,
        });
        return;
      }
      emitFinishOnce({
        status: 'cancelled',
        kind: 'batch',
        committedIds,
      });
      return;
    }

    emitFinishOnce({
      status: 'cancelled',
      kind: intent.kind,
      committedIds: [],
    });
  }, [emitFinishOnce, intent]);

  const handleSuccess = useCallback(
    (committedAssignmentId?: string) => {
      if (!intent) return;
      const ids =
        intent.kind === 'batch'
          ? [...(batchSubmissionRef.current?.committedIds ?? [])]
          : committedAssignmentId
            ? [committedAssignmentId]
            : [];
      emitFinishOnce({
        status: 'committed',
        kind: intent.kind,
        assignmentIds: ids,
      });
    },
    [emitFinishOnce, intent],
  );

  const handleBatchTargetConfirmed = useCallback((target: HomeworkTarget) => {
    setBatchSession((current) => (current ? setBulkHomeworkTarget(current, target) : current));
  }, []);

  const handleBatchConfigureNext = useCallback(
    (input: BulkHomeworkDraftInput) => {
      if (!batchSession) return false;
      const currentIndex = batchSession.index;
      if (currentIndex + 1 >= batchSession.items.length) {
        return false;
      }
      if (
        batchAdvanceGuardRef.current &&
        batchAdvanceGuardRef.current.items === batchSession.items &&
        batchAdvanceGuardRef.current.index === currentIndex
      ) {
        return true;
      }
      batchAdvanceGuardRef.current = { items: batchSession.items, index: currentIndex };
      setBatchSession((current) =>
        current ? advanceBulkHomeworkSession(current, currentIndex, input).session : current,
      );
      return true;
    },
    [batchSession],
  );

  const handleBatchPreviousMaterial = useCallback(() => {
    batchAdvanceGuardRef.current = null;
    setBatchSession((current) => (current ? goToPreviousBulkHomeworkItem(current) : current));
  }, []);

  const handleBatchEditItem = useCallback(
    (targetIndex: number, currentDraft?: BulkHomeworkDraftInput) => {
      batchAdvanceGuardRef.current = null;
      setBatchSession((current) =>
        current ? editBulkHomeworkItem(current, targetIndex, currentDraft) : current,
      );
    },
    [],
  );

  const handleBatchSubmit = useCallback(
    async (finalInput: BulkHomeworkDraftInput) => {
      if (!intent || intent.kind !== 'batch' || !batchSession) return;
      if (!batchSubmissionRef.current || batchSubmissionRef.current.items !== batchSession.items) {
        batchSubmissionRef.current = createBulkHomeworkSubmissionState(batchSession.items);
      }
      const inputs = buildBulkHomeworkSubmitInputs(batchSession, finalInput);
      const outcome = await runBulkHomeworkSubmission({
        state: batchSubmissionRef.current,
        inputs,
        submitItem: intent.submitItem,
        onItemCommitted: (homeworkId, input, index) => {
          const { externalNotificationPlan, materialTitle, materialType } = input;
          void dispatchExternalNotificationSafely({
            homeworkId,
            homeworkTitle: materialTitle,
            plan: externalNotificationPlan ?? null,
            homeworkFlow: materialType === 'thcs-test' ? 'thcs' : 'standard',
          });
          intent.onItemCommitted?.(homeworkId, input, index);
        },
      });
      if (outcome.status !== 'committed') {
        lastBatchFailureRef.current = {
          failedIndex: outcome.failedIndex,
          uncertain: outcome.status === 'partial_uncertain',
          error: outcome.error.message,
        };
        throw outcome.error;
      }
      lastBatchFailureRef.current = null;
    },
    [batchSession, intent],
  );

  if (!intent) {
    return null;
  }

  if (intent.kind === 'browse') {
    return (
      <HomeworkCreateModal
        isOpen
        onClose={handleClose}
        onSuccess={handleSuccess}
        preselectedMaterialFilter={intent.initialFilter}
        initialTags={intent.initialTags}
        lessonContextLabel={intent.lessonContextLabel}
        defaultDueDateMs={intent.defaultDueDateMs}
        readBookCurrentPublication={intent.readBookCurrentPublication}
        createHomeworkAssignment={intent.createHomeworkAssignment}
        {...mapAudienceToModalProps(intent.audience)}
      />
    );
  }

  if (intent.kind === 'material') {
    return (
      <HomeworkCreateModal
        isOpen
        onClose={handleClose}
        onSuccess={handleSuccess}
        preselectedMaterialId={intent.materialId}
        preselectedMaterial={intent.material}
        preselectedMaterialFilter={intent.materialFilter}
        preselectedContentRef={intent.contentRef}
        preselectedReadingPassage={intent.readingPassage}
        preselectedReadingPassageSet={intent.readingPassageSet}
        createHomeworkAssignment={intent.createHomeworkAssignment}
        {...mapAudienceToModalProps(intent.audience)}
      />
    );
  }

  if (intent.kind === 'book-handoff') {
    return (
      <HomeworkCreateModal
        isOpen
        onClose={handleClose}
        onSuccess={handleSuccess}
        bookHomeworkHandoff={{
          bookId: intent.bookId,
          unitKey: intent.unitKey,
          bookTitle: intent.bookTitle,
        }}
        bookRecoveryStore={intent.bookRecoveryStore ?? fallbackBookRecoveryStore}
        loadBookHomeworkPreviewSource={intent.loadBookHomeworkPreviewSource}
        onBookHomeworkForkBeforeAssign={intent.onForkBeforeAssign}
      />
    );
  }

  if (intent.kind === 'book-preview') {
    return (
      <HomeworkCreateModal
        isOpen
        onClose={handleClose}
        onSuccess={handleSuccess}
        preselectedBookHomework={intent.source}
        bookRecoveryStore={intent.bookRecoveryStore ?? fallbackBookRecoveryStore}
        onBookHomeworkConfirm={intent.onConfirm}
        onBookHomeworkForkBeforeAssign={intent.onForkBeforeAssign}
      />
    );
  }

  // Batch intent
  const isAudienceLocked =
    intent.audience?.mode === 'preselected' && Boolean(intent.audience.locked);
  const activeSession =
    batchSession && batchSession.items === intent.items
      ? batchSession
      : createBulkHomeworkSession(intent.items, getInitialLockedBatchTarget(intent.audience));
  const currentItem = activeSession.items[activeSession.index];
  if (!currentItem) {
    return null;
  }

  const targetProps = activeSession.target
    ? {
        preselectedTarget: activeSession.target,
        skipTargetSelection:
          isAudienceLocked ||
          activeSession.index > 0 ||
          Boolean(activeSession.drafts[activeSession.index]),
      }
    : mapAudienceToModalProps(intent.audience);

  return (
    <HomeworkCreateModal
      key={`batch-${activeSession.index}-${currentItem.contentRef.contentKind}-${currentItem.contentRef.contentId}`}
      isOpen
      onClose={handleClose}
      onSuccess={handleSuccess}
      onTargetConfirmed={handleBatchTargetConfirmed}
      nextButtonLabel={
        activeSession.index < activeSession.items.length - 1
          ? 'Next material →'
          : 'Review assignments →'
      }
      batchProgress={{
        current: activeSession.index + 1,
        total: activeSession.items.length,
      }}
      configuredBatchItems={getConfiguredBulkHomeworkItems(activeSession)}
      batchCurrentIndex={activeSession.index}
      initialDraft={deriveBulkHomeworkInitialDraft(activeSession)}
      onPreviousMaterial={activeSession.index > 0 ? handleBatchPreviousMaterial : undefined}
      onEditBatchItem={handleBatchEditItem}
      onConfigureNext={handleBatchConfigureNext}
      onSubmitHomework={handleBatchSubmit}
      {...targetProps}
      {...intent.mapItemToModalProps(currentItem)}
    />
  );
}
