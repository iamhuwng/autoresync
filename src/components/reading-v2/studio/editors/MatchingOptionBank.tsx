import { IconTrash } from '@tabler/icons-react';
import type { ReadingV2Interaction, ReadingV2OptionSet, ReadingV2TaskGroup } from '../../../../types/readingV2.types';
import type { ReadingV2CanonicalTaskType } from '../../../../types/readingV2Taxonomy';
import {
  addOptionToSet,
  answerMatchesOption,
  READING_V2_EDITOR_TASK_LABELS,
  removeOptionFromSet,
  setInteractionAnswerKey,
  updateOptionSetOption,
} from './readingV2EditorHelpers';

const BANK_COPY: Readonly<Partial<Record<ReadingV2CanonicalTaskType, {
  readonly heading: string;
  readonly textHeader: string;
  readonly placeholder: string;
  readonly addLabel: string;
  readonly unusedLabel: string;
}>>> = {
  'matching-headings': {
    heading: 'Roman numeral heading list',
    textHeader: 'Heading text',
    placeholder: 'Enter heading text',
    addLabel: 'Add heading',
    unusedLabel: 'Unused distractor',
  },
  'matching-information': {
    heading: 'Paragraph choices',
    textHeader: 'Paragraph note',
    placeholder: 'Optional paragraph note',
    addLabel: 'Add paragraph',
    unusedLabel: 'Unused paragraph',
  },
  'matching-features': {
    heading: 'Feature list',
    textHeader: 'Feature text',
    placeholder: 'Name, feature, or category',
    addLabel: 'Add feature',
    unusedLabel: 'Unused feature',
  },
  'matching-sentence-endings': {
    heading: 'Ending options',
    textHeader: 'Ending text',
    placeholder: 'Sentence ending text',
    addLabel: 'Add ending',
    unusedLabel: 'Unused ending',
  },
  'summary-completion-list': {
    heading: 'Option list',
    textHeader: 'Option text',
    placeholder: 'Enter option text',
    addLabel: 'Add option',
    unusedLabel: 'Unused option',
  },
};

const DEFAULT_BANK_COPY = {
  heading: 'Options',
  textHeader: 'Option text',
  placeholder: 'Enter option text',
  addLabel: 'Add option',
  unusedLabel: 'Unused option',
};

export interface MatchingOptionBankProps {
  readonly taskGroup: ReadingV2TaskGroup;
  readonly optionSet: ReadingV2OptionSet;
  readonly interactions: readonly ReadingV2Interaction[];
  readonly numberByInteractionId: ReadonlyMap<string, number>;
  readonly editingLocked?: boolean;
  readonly showUsage?: boolean;
  readonly onOptionSetChange: (optionSet: ReadingV2OptionSet) => void;
  readonly onInteractionChange: (interaction: ReadingV2Interaction) => void;
}

export function MatchingOptionBank({
  taskGroup,
  optionSet,
  interactions,
  numberByInteractionId,
  editingLocked = false,
  showUsage = true,
  onOptionSetChange,
  onInteractionChange,
}: MatchingOptionBankProps) {
  const taskType = taskGroup.officialTaskType;
  const copy = BANK_COPY[taskType] ?? DEFAULT_BANK_COPY;

  const getUsage = (option: ReadingV2OptionSet['options'][number]): readonly string[] =>
    interactions
      .filter((interaction) => (interaction.scoringRule.acceptableAnswers ?? []).some((ans) => answerMatchesOption(ans, option)))
      .map((interaction, idx) => `Q${numberByInteractionId.get(interaction.interactionId) ?? idx + 1}`);

  const handleRemoveOption = (option: ReadingV2OptionSet['options'][number]) => {
    onOptionSetChange(removeOptionFromSet(optionSet, option.optionId));
    interactions.forEach((interaction) => {
      const current = interaction.scoringRule.acceptableAnswers ?? [];
      if (current.some((ans) => answerMatchesOption(ans, option))) {
        onInteractionChange(setInteractionAnswerKey(interaction, current.filter((ans) => !answerMatchesOption(ans, option))));
      }
    });
  };

  return (
    <section
      className="rv2-ed-root"
      aria-label={`${copy.heading} for ${READING_V2_EDITOR_TASK_LABELS[taskType]}`}
    >
      <div className="rv2-ed-section-head">
        <h4>{copy.heading}</h4>
        <button
          type="button"
          className="rv2-soft-btn is-xs is-outlined"
          disabled={editingLocked}
          onClick={() => onOptionSetChange(addOptionToSet(optionSet, taskType))}
        >
          {copy.addLabel}
        </button>
      </div>

      <div className="rv2-ed-bank-wrap reading-v2-build-options reading-v2-build-options--table">
        <table className="rv2-ed-bank-table">
          <thead>
            <tr>
              <th scope="col">Label</th>
              <th scope="col">{copy.textHeader}</th>
              {showUsage ? <th scope="col">Use</th> : null}
              <th scope="col"><span className="reading-v2-studio__sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {optionSet.options.map((option, optIdx) => {
              const removeDisabled = editingLocked || optionSet.options.length <= 2;
              const usage = showUsage ? getUsage(option) : [];

              return (
                <tr key={`${option.optionId}-${optIdx}`}>
                  <td className="reading-v2-build-options__label">
                    <span className="rv2-ed-option-badge">{option.label}</span>
                  </td>
                  <td>
                    <input
                      aria-label={`Option ${option.label} text`}
                      data-option-id={option.optionId}
                      placeholder={copy.placeholder}
                      disabled={editingLocked}
                      value={option.text}
                      onChange={(e) =>
                        onOptionSetChange(updateOptionSetOption(optionSet, optIdx, { text: e.currentTarget.value }))
                      }
                    />
                  </td>
                  {showUsage ? (
                    <td>
                      <span className="rv2-ed-usage-pill" data-state={usage.length > 0 ? 'used' : 'unused'}>
                        {usage.length > 0 ? `Used by ${usage.join(', ')}` : copy.unusedLabel}
                      </span>
                    </td>
                  ) : null}
                  <td>
                    <button
                      type="button"
                      className="rv2-soft-btn is-xs is-danger"
                      aria-label={`Remove option ${option.label}`}
                      disabled={removeDisabled}
                      title={optionSet.options.length <= 2 ? 'At least two options are required.' : `Remove option ${option.label}`}
                      onClick={() => handleRemoveOption(option)}
                    >
                      <IconTrash aria-hidden="true" size={15} stroke={1.9} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
