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
  ReadingV2AnswerValue,
} from '../readingV2Runtime.types';
import {
  getPrimaryStimulus,
  getRuntimeInstructionText,
  getTaskGroupRange,
} from '../readingV2RuntimeHelpers';
import { RuntimeInteractionControls } from '../renderers/ChoiceAndCompletionRenderer';

function RuntimeTaskGroupPanel(props: FamilyRendererProps) {
  const { taskGroup } = props;
  const renderedInstructionTexts = taskGroup.instructionBlocks.map((block) =>
    getRuntimeInstructionText(taskGroup, block.text),
  );
  const instructions = (
    <>
      {taskGroup.instructionBlocks.map((block, index) => (
        <ReadingV2InstructionText key={block.id} text={renderedInstructionTexts[index] ?? ''} />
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
  readonly onAnswer: (interaction: ReadingV2ProjectedInteraction, value: ReadingV2AnswerValue) => void;
  readonly onClear: (interaction: ReadingV2ProjectedInteraction) => void;
  readonly onFocusInteraction: (interaction: ReadingV2ProjectedInteraction) => void;
  readonly registerQuestionAnchor?: (interaction: ReadingV2ProjectedInteraction, element: HTMLElement | null) => void;
}

export function SectionQuestionPanel({
  taskGroups,
  stimuli,
  optionSets,
  answers,
  disabled,
  onAnswer,
  onClear,
  onFocusInteraction,
  registerQuestionAnchor,
}: SectionQuestionPanelProps) {
  return (
    <div className="reading-v2-runtime__section-questions">
      {taskGroups.map((taskGroup) => (
        <RuntimeTaskGroupPanel
          key={taskGroup.taskGroupId}
          taskGroup={taskGroup}
          stimulus={getPrimaryStimulus(taskGroup, stimuli)}
          optionSets={optionSets}
          answers={answers}
          disabled={disabled}
          onAnswer={onAnswer}
          onClear={onClear}
          onFocusInteraction={onFocusInteraction}
          registerQuestionAnchor={registerQuestionAnchor}
        />
      ))}
    </div>
  );
}
