import type { KeyboardEvent, MouseEvent, SyntheticEvent } from 'react';
import type {
  ReadingV2ProjectedInteraction,
  ReadingV2ProjectedOptionSet,
  ReadingV2ProjectedStimulus,
  ReadingV2ProjectedTaskGroup,
} from '../../../../services/reading-v2/readingV2Projection.service';
import { ReadingV2InstructionText } from '../../shared/ReadingV2InstructionText';
import { ReadingV2TaskFrame } from '../task-type-components/ReadingV2TaskTypeComponents';
import type {
  FamilyRendererProps,
  ReadingV2AnswerPatchEntry,
  ReadingV2AnswerValue,
} from '../readingV2Runtime.types';
import {
  getPrimaryStimulus,
  getRuntimeInstructionText,
  getTaskGroupRange,
} from '../readingV2RuntimeHelpers';
import type { ReadingV2OptionAssignmentController } from '../hooks/useReadingV2OptionAssignment';
import { RuntimeInteractionControls } from '../renderers/ChoiceAndCompletionRenderer';
import { useReadingV2HighlightContext } from './ReadingV2HighlightContext';

function RuntimeTaskGroupPanel(props: FamilyRendererProps) {
  const { taskGroup } = props;
  const { getNodeHighlights } = useReadingV2HighlightContext();
  const renderedInstructionTexts = taskGroup.instructionBlocks.map((block) =>
    getRuntimeInstructionText(taskGroup, block.text),
  );
  const instructions = (
    <>
      {taskGroup.instructionBlocks.map((block, index) => (
        <ReadingV2InstructionText
          key={block.id}
          text={renderedInstructionTexts[index] ?? ''}
          nodeIdPrefix={`rv2-q-inst-${taskGroup.taskGroupId}-${block.id}`}
          getNodeHighlights={getNodeHighlights}
        />
      ))}
    </>
  );

  return (
    <ReadingV2TaskFrame
      rangeLabel={getTaskGroupRange(taskGroup)}
      instructions={instructions}
    >
      <RuntimeInteractionControls {...props} />
    </ReadingV2TaskFrame>
  );
}

export interface SectionQuestionPanelProps {
  readonly taskGroups: readonly ReadingV2ProjectedTaskGroup[];
  readonly stimuli: readonly ReadingV2ProjectedStimulus[];
  readonly optionSets: readonly ReadingV2ProjectedOptionSet[];
  readonly answers: Readonly<Record<string, ReadingV2AnswerValue>>;
  readonly disabled: boolean;
  readonly isMobile?: boolean;
  readonly activeInteractionId?: string | null;
  readonly onAnswer: (interaction: ReadingV2ProjectedInteraction, value: ReadingV2AnswerValue) => void;
  readonly onAnswersBatchChange?: (entries: readonly ReadingV2AnswerPatchEntry[]) => void;
  readonly onClear: (interaction: ReadingV2ProjectedInteraction) => void;
  readonly onFocusInteraction: (interaction: ReadingV2ProjectedInteraction) => void;
  readonly registerQuestionAnchor?: (interaction: ReadingV2ProjectedInteraction, element: HTMLElement | null) => void;
  readonly inlineHeadingsControllers?: ReadonlyMap<string, ReadingV2OptionAssignmentController>;
  readonly onSelectionCapture?: (event: SyntheticEvent<HTMLElement>) => void;
  readonly onMarkClick?: (event: MouseEvent<HTMLElement>) => void;
  readonly onMarkKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
}

export function SectionQuestionPanel({
  taskGroups,
  stimuli,
  optionSets,
  answers,
  disabled,
  isMobile,
  activeInteractionId,
  onAnswer,
  onAnswersBatchChange,
  onClear,
  onFocusInteraction,
  registerQuestionAnchor,
  inlineHeadingsControllers,
  onSelectionCapture,
  onMarkClick,
  onMarkKeyDown,
}: SectionQuestionPanelProps) {
  return (
    <div
      className="reading-v2-runtime__section-questions"
      data-allow-select="true"
      onMouseUp={onSelectionCapture}
      onTouchEnd={onSelectionCapture}
      onClick={onMarkClick}
      onKeyDown={onMarkKeyDown}
    >
      {taskGroups.map((taskGroup) => (
        <RuntimeTaskGroupPanel
          key={taskGroup.taskGroupId}
          taskGroup={taskGroup}
          stimulus={getPrimaryStimulus(taskGroup, stimuli)}
          optionSets={optionSets}
          answers={answers}
          disabled={disabled}
          isMobile={isMobile}
          activeInteractionId={activeInteractionId}
          onAnswer={onAnswer}
          onAnswersBatchChange={onAnswersBatchChange}
          onClear={onClear}
          onFocusInteraction={onFocusInteraction}
          registerQuestionAnchor={registerQuestionAnchor}
          inlineHeadingsController={inlineHeadingsControllers?.get(taskGroup.taskGroupId)}
        />
      ))}
    </div>
  );
}
