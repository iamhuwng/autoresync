import type {
  ListeningV2OptionSet,
  ListeningV2PartNumber,
  ListeningV2TaskGroup,
} from '../../../types/listeningV2.types';
import type { ListeningV2RawAnswers } from '../../../services/listening-v2/listeningV2Grading.service';
import type { ListeningV2ResolvedAudio } from '../../../services/listening-v2/listeningV2DeliveryClient';
import type {
  ListeningV2StudentPart,
  ListeningV2StudentProjection,
} from '../../../services/listening-v2/listeningV2Projection.service';

export type ListeningV2DeliveryMode =
  | 'homework'
  | 'solo'
  | 'course_material'
  | 'book_material'
  | 'preview';

export interface ListeningV2AudioPolicy {
  readonly allowReplay: boolean;
  readonly allowSpeedControl: boolean;
  readonly allowSkipSection: boolean;
  readonly allowPauseAudio: boolean;
}

export type ListeningV2ContrastMode =
  | 'black-on-white'
  | 'white-on-black'
  | 'yellow-on-black';

export type ListeningV2TextSize = 'regular' | 'large' | 'extra-large';

export interface ListeningV2Highlight {
  readonly id: string;
  readonly nodeId: string;
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

export interface ListeningV2Note {
  readonly id: string;
  readonly partNumber: ListeningV2PartNumber;
  readonly nodeId?: string;
  readonly quote?: string;
  readonly content: string;
  readonly createdAt: number;
}

export interface ListeningV2CourseDraftMeta {
  readonly placementId: string;
  readonly moduleId: string;
  readonly pinnedVersionId: string;
  readonly courseAttemptId?: string;
  readonly m4DraftAttachAllowed?: boolean;
  readonly supersededDraftVersion?: boolean;
}

export interface ListeningV2PausedTiming {
  readonly elapsedMs: number;
  readonly remainingMs: number;
  readonly reviewRemainingMs?: number;
}

export interface ListeningV2DraftEnvelope {
  readonly version: 1;
  readonly answers: ListeningV2RawAnswers;
  readonly highlights: readonly ListeningV2Highlight[];
  readonly notes: readonly ListeningV2Note[];
  readonly flaggedInteractionIds: readonly string[];
  readonly contrast: ListeningV2ContrastMode;
  readonly textSize: ListeningV2TextSize;
  readonly activePartNumber: ListeningV2PartNumber;
  readonly playingPartNumber?: ListeningV2PartNumber;
  readonly audioPositionSeconds?: number;
  readonly startedAt?: number;
  readonly deadlineAt?: number;
  readonly reviewDeadlineAt?: number | null;
  readonly pausedTiming?: ListeningV2PausedTiming;
  readonly placementId?: string;
  readonly moduleId?: string;
  readonly pinnedVersionId?: string;
  readonly clientVersion?: 'm4' | 'm5';
  readonly draftSubmissionId?: string;
  readonly courseAttemptId?: string;
  readonly updatedAt: number;
}

export interface ListeningV2SubmitPayload {
  readonly answers: ListeningV2RawAnswers;
  readonly elapsedSeconds: number;
  readonly activePartNumber: ListeningV2PartNumber;
  readonly autoSubmitted?: boolean;
}

export type ListeningV2ExitAction = 'save-and-resume' | 'discard';

export interface ListeningV2RuntimeShellProps {
  readonly projection: ListeningV2StudentProjection;
  readonly deliveryMode: ListeningV2DeliveryMode;
  readonly audioPolicy: ListeningV2AudioPolicy;
  readonly candidateLabel?: string;
  readonly initialAnswers?: ListeningV2RawAnswers;
  readonly onAnswersChange?: (answers: ListeningV2RawAnswers) => void;
  readonly onSubmit: (payload: ListeningV2SubmitPayload) => void | Promise<void>;
  readonly onExit?: (action: ListeningV2ExitAction) => void | Promise<void>;
  readonly draftStorageKey?: string;
  readonly courseDraftMeta?: ListeningV2CourseDraftMeta;
  readonly onDraftSubmissionIdReady?: (draftSubmissionId: string) => void;
  readonly legacyDraftNotice?: string | null;
  readonly skipSoundCheck?: boolean;
  /** Official 2-minute Inspera answer-check period after Part 4 audio completes (default 120; 0 disables). */
  readonly reviewWindowSeconds?: number;
  readonly antiSelectClass?: string;
  readonly audioReplaced?: boolean;
  readonly resolvePartAudioUrl?: (
    part: ListeningV2StudentPart,
  ) => Promise<ListeningV2ResolvedAudio> | ListeningV2ResolvedAudio;
  readonly initialPartNumber?: ListeningV2PartNumber;
  readonly forceMobileLayout?: boolean;
}

export interface TapAssignRequest {
  readonly interactionId: string;
  readonly groupInteractionIds: readonly string[];
  readonly questionNumberLabel: string;
  readonly promptLabel: string;
  readonly optionSet: ListeningV2OptionSet;
  readonly allowReuse: boolean;
  readonly usedLabels: ReadonlySet<string>;
  readonly currentValue: string;
  readonly triggerEl?: HTMLElement | null;
}

export interface ListeningV2TaskRendererProps<
  TGroup extends ListeningV2TaskGroup = ListeningV2TaskGroup,
> {
  readonly group: TGroup;
  readonly projection: ListeningV2StudentProjection;
  readonly answers: ListeningV2RawAnswers;
  readonly onAnswerChange: (interactionId: string, value: string | readonly string[]) => void;
  readonly onAnswersBatchChange?: (patch: Record<string, string | readonly string[]>) => void;
  readonly activeInteractionId: string | null;
  readonly onFocusInteraction: (interactionId: string) => void;
  readonly highlightsByNode: Readonly<Record<string, readonly ListeningV2Highlight[]>>;
  readonly isMobile: boolean;
  readonly onRequestTapAssign?: (request: TapAssignRequest) => void;
  readonly disabled?: boolean;
}
