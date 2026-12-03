import type { BookHomeworkPreviewDraft } from '../../services/book-homework/bookHomeworkPreview.service';
import {
  createBookHomeworkAssignmentIntent,
  type BookHomeworkAssignmentIntentCommand,
  type BookHomeworkAssignmentPreviewSource,
} from '../../services/book-homework/bookHomeworkAssignmentIntent';
import { createBookHomeworkAssignmentViaWorker } from '../../services/homeworkAssignmentClient';

export type BookHomeworkRecoveryOutcome =
  | 'pending'
  | 'ambiguous'
  | 'committed_projection_pending';

export type BookHomeworkRecoveryState = {
  readonly ownerId: string;
  readonly bookId: string;
  readonly assignmentId: string;
  readonly command: BookHomeworkAssignmentIntentCommand;
  readonly draft: BookHomeworkPreviewDraft;
  readonly source: BookHomeworkAssignmentPreviewSource;
  readonly contextKey: string;
  readonly outcome: BookHomeworkRecoveryOutcome;
  readonly notice: string;
};

export interface BookRecoveryCommitParams {
  readonly ownerId: string;
  readonly source: BookHomeworkAssignmentPreviewSource;
  readonly draft: BookHomeworkPreviewDraft;
  readonly contextKey: string;
  readonly retryReady?: boolean;
  readonly allowPendingRetry?: boolean;
  readonly createIntent?: typeof createBookHomeworkAssignmentIntent;
  readonly executeCommand?: typeof createBookHomeworkAssignmentViaWorker;
}

export type BookRecoveryCommitResult =
  | {
      readonly status: 'already_in_flight';
    }
  | {
      readonly status: 'committed';
      readonly assignmentId: string;
    }
  | {
      readonly status: 'committed_projection_pending';
      readonly assignmentId: string;
      readonly notice: string;
      readonly recovery: BookHomeworkRecoveryState;
    }
  | {
      readonly status: 'failed';
      readonly error: Error;
      readonly recovery: BookHomeworkRecoveryState | null;
    };

export interface BookRecoveryStore {
  getState(): BookHomeworkRecoveryState | null;
  getActiveFor(params: {
    ownerId?: string | null;
    bookId?: string | null;
    contextKey?: string | null;
    source?: BookHomeworkAssignmentPreviewSource | null;
  }): BookHomeworkRecoveryState | null;
  hasPendingCommit(bookId?: string, contextKey?: string): boolean;
  isInFlight(): boolean;
  subscribe(listener: () => void): () => void;
  setState(next: BookHomeworkRecoveryState | null): void;
  clear(): void;
  runCommit(params: BookRecoveryCommitParams): Promise<BookRecoveryCommitResult>;
}

export const isDefinitiveBookHomeworkRejection = (error: unknown): boolean => {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500;
};

const buildBookSourceIdentityKey = (source: BookHomeworkAssignmentPreviewSource): string =>
  [
    source.identity?.createdByCommandId ?? '',
    source.identity?.manifestVersionId ?? '',
    source.delivery?.bindingId ?? '',
    source.delivery?.bindingRevision ?? '',
    source.classId ?? '',
    [...(source.selectedRecipientIds ?? [])].join(','),
  ].join(':');

export function matchBookHomeworkRecovery(
  state: BookHomeworkRecoveryState | null | undefined,
  params: {
    ownerId?: string | null;
    bookId?: string | null;
    contextKey?: string | null;
    source?: BookHomeworkAssignmentPreviewSource | null;
  },
): BookHomeworkRecoveryState | null {
  if (!state || !params.ownerId || !params.bookId || !params.contextKey || !params.source) {
    return null;
  }
  if (
    state.ownerId === params.ownerId &&
    state.bookId === params.bookId &&
    state.contextKey === params.contextKey &&
    state.command.assignmentId === state.assignmentId &&
    state.command.intent.bookId === state.bookId &&
    buildBookSourceIdentityKey(state.source) === buildBookSourceIdentityKey(params.source)
  ) {
    return state;
  }
  return null;
}

const PROJECTION_PENDING_NOTICE =
  'Book Homework assignment committed, delivery sync pending. Retry synchronization before treating it as student-ready.';

const AMBIGUOUS_RETRY_NOTICE =
  'The previous Book Homework assignment is still unresolved. Retry the exact submitted command.';

export function createBookRecoveryStore(
  initialState: BookHomeworkRecoveryState | null = null,
): BookRecoveryStore {
  let currentState: BookHomeworkRecoveryState | null = initialState;
  let inFlight = false;
  let activeAttemptId = 0;
  const listeners = new Set<() => void>();

  const emit = (): void => {
    for (const listener of listeners) {
      listener();
    }
  };

  const setState = (next: BookHomeworkRecoveryState | null): void => {
    currentState = next;
    emit();
  };

  return {
    getState: () => currentState,
    getActiveFor: (params) => matchBookHomeworkRecovery(currentState, params),
    hasPendingCommit: (bookId?: string, contextKey?: string) => {
      if (!currentState) return false;
      if (bookId && currentState.bookId !== bookId) return false;
      if (contextKey && currentState.contextKey !== contextKey) return false;
      return true;
    },
    isInFlight: () => inFlight,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setState,
    clear: () => {
      setState(null);
    },
    runCommit: async ({
      ownerId,
      source,
      draft,
      contextKey,
      retryReady = false,
      allowPendingRetry = false,
      createIntent = createBookHomeworkAssignmentIntent,
      executeCommand = createBookHomeworkAssignmentViaWorker,
    }): Promise<BookRecoveryCommitResult> => {
      if (inFlight && !allowPendingRetry) {
        return { status: 'already_in_flight' };
      }

      if (!ownerId) {
        return {
          status: 'failed',
          error: new Error(
            'Book Homework assignment requires an authenticated teacher and trusted preview context.',
          ),
          recovery: currentState,
        };
      }

      if (source.identity.ownerId !== ownerId) {
        return {
          status: 'failed',
          error: new Error(
            'Book Homework preview belongs to a different teacher. No assignment was created.',
          ),
          recovery: currentState,
        };
      }

      const cached = matchBookHomeworkRecovery(currentState, {
        ownerId,
        bookId: source.delivery.book.bookId,
        contextKey,
        source,
      });

      if (
        cached &&
        cached.outcome !== 'pending' &&
        !retryReady &&
        JSON.stringify(draft) !== JSON.stringify(cached.draft)
      ) {
        return {
          status: 'failed',
          error: new Error(
            'The previous Book Homework assignment outcome is uncertain. Retry the exact same policy and schedule before changing intent.',
          ),
          recovery: cached,
        };
      }

      const attemptId = ++activeAttemptId;
      inFlight = true;
      let recovery: BookHomeworkRecoveryState | null = null;
      try {
        const command = cached?.command ?? createIntent({ source, draft });
        recovery = cached ?? {
          ownerId,
          bookId: source.delivery.book.bookId,
          assignmentId: command.assignmentId,
          command,
          draft,
          source,
          contextKey,
          outcome: 'pending',
          notice: 'Book Homework assignment is being submitted.',
        };
        setState(recovery);

        const result = await executeCommand(command);
        if (attemptId !== activeAttemptId) {
          return { status: 'already_in_flight' };
        }
        if (result.status === 'committed_projection_pending') {
          const pendingRecovery: BookHomeworkRecoveryState = {
            ...recovery,
            outcome: 'committed_projection_pending',
            notice: PROJECTION_PENDING_NOTICE,
          };
          setState(pendingRecovery);
          return {
            status: 'committed_projection_pending',
            assignmentId: recovery.assignmentId,
            notice: PROJECTION_PENDING_NOTICE,
            recovery: pendingRecovery,
          };
        }

        setState(null);
        return {
          status: 'committed',
          assignmentId: recovery.assignmentId,
        };
      } catch (err) {
        if (attemptId !== activeAttemptId) {
          return { status: 'already_in_flight' };
        }
        const error =
          err instanceof Error && err.message
            ? err
            : new Error('Book Homework assignment handoff failed.');
        const previous = recovery ?? cached;
        if (previous) {
          const nextRecovery =
            previous.outcome !== 'pending' || !isDefinitiveBookHomeworkRejection(err)
              ? { ...previous, outcome: 'ambiguous' as const, notice: AMBIGUOUS_RETRY_NOTICE }
              : null;
          setState(nextRecovery);
          return { status: 'failed', error, recovery: nextRecovery };
        }
        return { status: 'failed', error, recovery: currentState };
      } finally {
        if (attemptId === activeAttemptId) {
          inFlight = false;
        }
      }
    },
  };
}
