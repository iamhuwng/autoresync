import type { CreateHomeworkInput } from '../../services/homeworkManager';
import type { ResolvedNotificationPlan } from '../../services/externalNotifications';
import type { HomeworkContentRef, HomeworkTarget } from '../../types/homework.types';

export type BulkHomeworkDraftInput = CreateHomeworkInput & {
  contentRef?: HomeworkContentRef;
  externalNotificationPlan?: ResolvedNotificationPlan | null;
};

export interface BulkHomeworkSessionItem<TItem = unknown> {
  readonly kind?: string;
  readonly item?: TItem;
  readonly contentRef: HomeworkContentRef;
}

export interface BulkHomeworkSession<TItem = unknown> {
  readonly items: readonly BulkHomeworkSessionItem<TItem>[];
  readonly index: number;
  readonly target: HomeworkTarget | null;
  readonly drafts: readonly (BulkHomeworkDraftInput | null)[];
}

export interface BulkHomeworkInitialDraft {
  availableFrom: Date | null;
  dueDate: Date | null;
  config?: CreateHomeworkInput['config'];
  antiCheatConfig?: CreateHomeworkInput['antiCheatConfig'];
  instructions: string;
  tags: string[];
  thcsConfig?: CreateHomeworkInput['thcsConfig'];
  externalNotificationPlan?: ResolvedNotificationPlan | null;
}

export interface BulkHomeworkSubmissionState<TItem = unknown> {
  readonly items: readonly BulkHomeworkSessionItem<TItem>[];
  completedCount: number;
  committedIds: string[];
  uncertain: boolean;
  noticeWarningShown: boolean;
}

export type BulkHomeworkSubmissionResult =
  | {
      readonly status: 'committed';
      readonly committedIds: readonly string[];
    }
  | {
      readonly status: 'partial_uncertain';
      readonly committedIds: readonly string[];
      readonly failedIndex: number;
      readonly error: Error;
    }
  | {
      readonly status: 'failed';
      readonly committedIds: readonly string[];
      readonly failedIndex: number;
      readonly error: Error;
    };

export function createBulkHomeworkSession<TItem = unknown>(
  items: readonly BulkHomeworkSessionItem<TItem>[],
  initialTarget: HomeworkTarget | null = null,
): BulkHomeworkSession<TItem> {
  return {
    items,
    index: 0,
    target: initialTarget,
    drafts: Array<BulkHomeworkDraftInput | null>(items.length).fill(null),
  };
}

export function setBulkHomeworkTarget<TItem>(
  session: BulkHomeworkSession<TItem>,
  target: HomeworkTarget,
): BulkHomeworkSession<TItem> {
  return {
    ...session,
    target,
  };
}

export function advanceBulkHomeworkSession<TItem>(
  session: BulkHomeworkSession<TItem>,
  expectedIndex: number,
  input: BulkHomeworkDraftInput,
): { readonly session: BulkHomeworkSession<TItem>; readonly advanced: boolean } {
  const nextIndex = expectedIndex + 1;
  if (session.index !== expectedIndex || nextIndex >= session.items.length) {
    return { session, advanced: false };
  }
  const drafts = [...session.drafts];
  drafts[expectedIndex] = input;
  return {
    session: {
      ...session,
      index: nextIndex,
      drafts,
    },
    advanced: true,
  };
}

export function goToPreviousBulkHomeworkItem<TItem>(
  session: BulkHomeworkSession<TItem>,
): BulkHomeworkSession<TItem> {
  if (session.index <= 0) {
    return session;
  }
  return {
    ...session,
    index: session.index - 1,
    // Keep every saved slot. The cursor alone determines the active material.
    drafts: session.drafts,
  };
}

export function editBulkHomeworkItem<TItem>(
  session: BulkHomeworkSession<TItem>,
  targetIndex: number,
  currentDraft?: BulkHomeworkDraftInput,
): BulkHomeworkSession<TItem> {
  if (targetIndex < 0 || targetIndex >= session.items.length) {
    return session;
  }
  const drafts = [...session.drafts];
  if (currentDraft) {
    drafts[session.index] = currentDraft;
  }
  return {
    ...session,
    index: targetIndex,
    drafts,
  };
}

export function getConfiguredBulkHomeworkItems<TItem>(
  session: BulkHomeworkSession<TItem>,
): BulkHomeworkDraftInput[] {
  return session.drafts.filter(
    (draft, index): draft is BulkHomeworkDraftInput => index !== session.index && Boolean(draft),
  );
}

export function deriveBulkHomeworkInitialDraft<TItem>(
  session: BulkHomeworkSession<TItem>,
): BulkHomeworkInitialDraft | undefined {
  const currentItem = session.items[session.index];
  if (!currentItem) {
    return undefined;
  }
  const ownDraft = session.drafts[session.index];
  const previousConfigured =
    ownDraft ||
    [...session.drafts]
      .slice(0, session.index)
      .reverse()
      .find((draft): draft is BulkHomeworkDraftInput => Boolean(draft));

  if (!previousConfigured) {
    return undefined;
  }

  const carriedThcsConfig =
    currentItem.contentRef.contentKind === 'thcs_test'
      ? (ownDraft?.thcsConfig ??
        (previousConfigured.thcsConfig
          ? { ...previousConfigured.thcsConfig, versionKey: undefined }
          : undefined))
      : undefined;

  return {
    availableFrom: previousConfigured.availableFrom ?? null,
    dueDate: previousConfigured.dueDate ?? null,
    config: previousConfigured.config,
    antiCheatConfig: previousConfigured.antiCheatConfig,
    instructions: previousConfigured.instructions || '',
    tags: previousConfigured.tags || [],
    ...(ownDraft?.externalNotificationPlan !== undefined
      ? { externalNotificationPlan: ownDraft.externalNotificationPlan }
      : {}),
    ...(carriedThcsConfig ? { thcsConfig: carriedThcsConfig } : {}),
  };
}

export function buildBulkHomeworkSubmitInputs<TItem>(
  session: BulkHomeworkSession<TItem>,
  finalInput: BulkHomeworkDraftInput,
): BulkHomeworkDraftInput[] {
  return session.drafts
    .map((draft, index) => (index === session.index ? finalInput : draft))
    .filter((draft): draft is BulkHomeworkDraftInput => Boolean(draft));
}

export function createBulkHomeworkSubmissionState<TItem = unknown>(
  items: readonly BulkHomeworkSessionItem<TItem>[],
): BulkHomeworkSubmissionState<TItem> {
  return {
    items,
    completedCount: 0,
    committedIds: [],
    uncertain: false,
    noticeWarningShown: false,
  };
}

export async function runBulkHomeworkSubmission<TItem>(params: {
  state: BulkHomeworkSubmissionState<TItem>;
  inputs: readonly BulkHomeworkDraftInput[];
  submitItem: (input: BulkHomeworkDraftInput, index: number) => Promise<string>;
  onItemCommitted?: (homeworkId: string, input: BulkHomeworkDraftInput, index: number) => void;
}): Promise<BulkHomeworkSubmissionResult> {
  const { state, inputs, submitItem, onItemCommitted } = params;

  if (state.uncertain) {
    return {
      status: 'partial_uncertain',
      committedIds: [...state.committedIds],
      failedIndex: state.completedCount,
      error: new Error(
        'An assignment could not be confirmed. Check Homework before assigning these materials again.',
      ),
    };
  }

  for (let index = state.completedCount; index < inputs.length; index += 1) {
    const input = inputs[index];
    try {
      const { externalNotificationPlan, ...assignmentInput } = input;
      const homeworkId = await submitItem(assignmentInput, index);
      state.completedCount = index + 1;
      state.committedIds.push(homeworkId);
      onItemCommitted?.(homeworkId, input, index);
    } catch (error) {
      const status = (error as { status?: unknown } | null)?.status;
      if (typeof status !== 'number' || status >= 500) {
        state.uncertain = true;
        return {
          status: 'partial_uncertain',
          committedIds: [...state.committedIds],
          failedIndex: index,
          error: new Error(
            `Created ${state.completedCount} of ${inputs.length} homework assignments. The next assignment could not be confirmed. Check Homework before assigning again.`,
          ),
        };
      }
      return {
        status: 'failed',
        committedIds: [...state.committedIds],
        failedIndex: index,
        error: error instanceof Error ? error : new Error('Failed to create homework assignment.'),
      };
    }
  }

  return {
    status: 'committed',
    committedIds: [...state.committedIds],
  };
}
