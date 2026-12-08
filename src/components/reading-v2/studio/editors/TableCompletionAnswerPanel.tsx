import { IconEye } from '@tabler/icons-react';
import type { ReadingV2Document, ReadingV2Interaction, ReadingV2TaskGroup } from '../../../../types/readingV2.types';
import { getReadingV2InstructionText } from '../../../../services/reading-v2/readingV2InstructionTemplates.service';
import { ReadingV2InstructionText } from '../../shared/ReadingV2InstructionText';
import { IELTS_WORD_LIMIT_OPTIONS, normalizeWordLimit } from '../readingV2StudioTaskMeta';
import { ReadingV2TextAnswerKeyEditor } from './ReadingV2TextAnswerKeyEditor';
import type { ReadingV2EditorQuestionLinkTarget } from './readingV2EditorHelpers';
import { findWordLimitExceededAnswers } from './structuredEditorHelpers';
import {
  getCellAnchorIds,
  NORMALIZED_BLANK_MARKER_PATTERN,
  normalizeInlineBlankText,
  type BlankCellEntry,
  type NormalizedTableCell,
  type TableStimulus,
} from './tableCompletionHelpers';

export interface TableCompletionAnswerPanelProps {
  readonly document: ReadingV2Document;
  readonly taskGroup: ReadingV2TaskGroup;
  readonly tableStimulus: TableStimulus;
  readonly rows: readonly (readonly NormalizedTableCell[])[];
  readonly blankCells: readonly BlankCellEntry[];
  readonly wordLimit: number;
  readonly previewOpen: boolean;
  readonly editingLocked: boolean;
  readonly selectedLinkAnchorId: string | null;
  readonly interactionsByAnchorId: ReadonlyMap<string, ReadingV2Interaction>;
  readonly questionNumberByInteractionId: ReadonlyMap<string, number>;
  readonly questionNumberByAnchorId: ReadonlyMap<string, number>;
  readonly onTogglePreview: () => void;
  readonly onWordLimitChange: (nextWordLimit: number) => void;
  readonly onInteractionChange: (interaction: ReadingV2Interaction) => void;
  readonly onDocumentChange: (document: ReadingV2Document) => void;
  readonly onRepairBlankLink: (entry: BlankCellEntry) => void;
  readonly onQuestionLinkNavigation?: (target: ReadingV2EditorQuestionLinkTarget) => void;
}

export function TableCompletionAnswerPanel({
  document,
  taskGroup,
  tableStimulus,
  rows,
  blankCells,
  wordLimit,
  previewOpen,
  editingLocked,
  selectedLinkAnchorId,
  interactionsByAnchorId,
  questionNumberByInteractionId,
  questionNumberByAnchorId,
  onTogglePreview,
  onWordLimitChange,
  onInteractionChange,
  onDocumentChange,
  onRepairBlankLink,
  onQuestionLinkNavigation,
}: TableCompletionAnswerPanelProps) {
  const missingAnswerCount = blankCells.filter(({ anchorId }) => {
    const interaction = interactionsByAnchorId.get(anchorId);
    return !interaction?.scoringRule.acceptableAnswers?.some((a) => a.trim().length > 0);
  }).length;

  return (
    <section className="rv2-ed-card" aria-label="Blank and answer panel">
      <div className="rv2-ed-section-head">
        <h4>Answer Key</h4>
        <div className="rv2-ed-toolbar">
          <button
            className="rv2-soft-btn is-xs is-outlined"
            type="button"
            aria-controls="reading-v2-table-student-preview"
            aria-expanded={previewOpen}
            aria-label={previewOpen ? 'Hide student preview' : 'Show student preview'}
            onClick={onTogglePreview}
          >
            <IconEye aria-hidden="true" size={15} stroke={1.9} />
            Preview
          </button>
          <label className="rv2-table-word-limit">
            <span>Word limit</span>
            <select
              aria-label="Table completion word limit"
              disabled={editingLocked}
              value={wordLimit}
              onChange={(event) => onWordLimitChange(normalizeWordLimit(Number(event.currentTarget.value), 2))}
            >
              {IELTS_WORD_LIMIT_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {missingAnswerCount > 0 ? (
        <p className="rv2-ed-badge" data-tone="warn" role="status">
          Missing answer key for {missingAnswerCount === 1 ? '1 blank' : `${missingAnswerCount} blanks`}
        </p>
      ) : null}
      {blankCells.length === 0 ? <p className="rv2-sheet-meta">Mark at least one table cell as a blank.</p> : null}

      <div className="rv2-table-answer-list">
        {blankCells.map((entry, blankIndex) => {
          const { cell, rowIndex, cellIndex, anchorId, blankIndexInCell } = entry;
          const interaction = interactionsByAnchorId.get(anchorId);
          const qNum = interaction ? questionNumberByInteractionId.get(interaction.interactionId) : undefined;
          const qLabel = qNum ? `Question ${qNum}` : `Question ${blankIndex + 1}`;
          const answers = interaction?.scoringRule.acceptableAnswers ?? [];
          const complete = answers.some((a) => a.trim().length > 0);
          const overLimit = findWordLimitExceededAnswers(answers, wordLimit, taskGroup);

          return (
            <div
              key={`${anchorId}-${rowIndex}-${cellIndex}`}
              className="rv2-table-answer-row"
              data-linked-selected={selectedLinkAnchorId === anchorId ? 'true' : 'false'}
              data-needs-attention={!complete ? 'true' : 'false'}
            >
              <span className="rv2-ed-option-badge">{qNum ?? blankIndex + 1}.</span>
              <span className="rv2-sheet-meta">
                Cell {rowIndex + 1}.{cellIndex + 1}
                {getCellAnchorIds(cell).length > 1 ? `, blank ${blankIndexInCell + 1}` : ''}
              </span>
              {interaction ? (
                <div className="rv2-table-answer-field">
                  <ReadingV2TextAnswerKeyEditor
                    document={document}
                    taskGroup={taskGroup}
                    interaction={interaction}
                    questionNumber={qNum ?? blankIndex + 1}
                    ariaLabel={`Correct answers for ${qLabel}`}
                    wordLimit={wordLimit}
                    variant="compact"
                    disabled={editingLocked}
                    wordLimitExceededMessage={
                      overLimit.length > 0
                        ? `Exceeds ${wordLimit}-word limit: ${overLimit.join(', ')}`
                        : undefined
                    }
                    onInteractionChange={onInteractionChange}
                    onDocumentChange={onDocumentChange}
                  />
                </div>
              ) : (
                <button
                  className="rv2-soft-btn is-xs is-outlined"
                  type="button"
                  disabled={editingLocked}
                  onClick={() => onRepairBlankLink(entry)}
                >
                  Create linked question
                </button>
              )}
              {interaction ? (
                <button
                  className="rv2-soft-btn is-xs"
                  type="button"
                  onClick={() =>
                    onQuestionLinkNavigation?.({
                      anchorId,
                      interactionId: interaction.interactionId,
                      taskGroupId: taskGroup.taskGroupId,
                      source: 'block',
                    })
                  }
                >
                  Reveal table blank
                </button>
              ) : null}
            </div>
          );
        })}
      </div>

      {previewOpen ? (
        <section className="rv2-table-preview" id="reading-v2-table-student-preview" aria-label="Student Preview">
          <h4>Student Preview</h4>
          <ReadingV2InstructionText text={getReadingV2InstructionText('table-completion', { wordLimit })} />
          {tableStimulus.title ? <h5>{tableStimulus.title}</h5> : null}
          <div className="rv2-table-scroll">
            <table className="rv2-table-grid is-preview">
              <tbody>
                {rows.map((row, rIdx) => (
                  <tr key={`preview-row-${rIdx}`}>
                    {row.map((cell, cIdx) => {
                      const anchorIds = getCellAnchorIds(cell);
                      const qNums = anchorIds
                        .map((id) => questionNumberByAnchorId.get(id))
                        .filter((n): n is number => typeof n === 'number');
                      const segments = normalizeInlineBlankText(cell.text).split(NORMALIZED_BLANK_MARKER_PATTERN);
                      return (
                        <td key={`preview-cell-${cell.cellId}-${cIdx}`} data-role={cell.role ?? 'body'} rowSpan={cell.rowSpan} colSpan={cell.colSpan}>
                          {cell.isBlank
                            ? segments.map((seg, sIdx) => (
                                <span key={`${cell.cellId}-seg-${sIdx}`}>
                                  {seg}
                                  {sIdx < segments.length - 1 ? (
                                    <>
                                      <strong>{qNums[sIdx] ?? sIdx + 1}</strong>
                                      <span className="rv2-table-preview-line" aria-hidden="true" />
                                    </>
                                  ) : null}
                                </span>
                              ))
                            : cell.text}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </section>
  );
}
