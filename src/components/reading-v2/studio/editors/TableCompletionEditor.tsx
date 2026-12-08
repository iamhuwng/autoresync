import { useMemo, useState } from 'react';
import type { ReadingV2TaskEditorProps } from './readingV2EditorHelpers';
import { TableCompletionAnswerPanel } from './TableCompletionAnswerPanel';
import { createStarterTableDocument } from './tableCompletionDocBuilders';
import {
  countInlineBlankMarkers,
  getCellAnchorIds,
  getTableStimulus,
  normalizeInlineBlankText,
  TABLE_BLANK_MARKER,
} from './tableCompletionHelpers';
import { TableCompletionToolbar } from './TableCompletionToolbar';
import { useReadingV2TableActions } from './useReadingV2TableActions';
import './readingV2Editors.css';
import './readingV2TableEditor.css';

export function TableCompletionEditor({
  document,
  taskGroup,
  interactions,
  authoringNumbers,
  selectedQuestionLink,
  editingLocked = false,
  onDocumentChange,
  onTableCompletionAction,
  onQuestionLinkNavigation,
  onQuestionLinkRepair,
}: ReadingV2TaskEditorProps) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const tableStimulus = getTableStimulus(document, taskGroup);
  const selectedLinkAnchorId = selectedQuestionLink?.anchorId ?? null;
  const wordLimit = taskGroup.answerRule.wordLimit ?? 2;

  const interactionsByAnchorId = useMemo(
    () =>
      new Map(
        interactions
          .filter((item) => item.primaryAnchorId)
          .map((item) => [item.primaryAnchorId as string, item]),
      ),
    [interactions],
  );
  const questionNumberByInteractionId = useMemo(
    () => new Map(authoringNumbers.map((entry) => [entry.interactionId, entry.displayNumber])),
    [authoringNumbers],
  );
  const questionNumberByAnchorId = useMemo(
    () =>
      new Map(
        interactions
          .filter((item) => item.primaryAnchorId)
          .map((item) => [item.primaryAnchorId as string, questionNumberByInteractionId.get(item.interactionId)])
          .filter((entry): entry is [string, number] => typeof entry[1] === 'number'),
      ),
    [interactions, questionNumberByInteractionId],
  );

  const actions = useReadingV2TableActions({
    document,
    taskGroup,
    tableStimulus,
    onDocumentChange,
    onTableCompletionAction,
  });

  if (!tableStimulus) {
    return (
      <section className="rv2-ed-card" aria-label="Table Completion Builder">
        <div className="rv2-ed-section-head">
          <h4>Table Completion Builder</h4>
        </div>
        <p className="rv2-sheet-meta">Start a table for this question group, then mark blank cells and fill the answers.</p>
        <div>
          <button
            className="rv2-soft-btn is-xs is-primary"
            type="button"
            disabled={editingLocked}
            onClick={() => {
              onDocumentChange(createStarterTableDocument(document, taskGroup));
              onTableCompletionAction?.('starter-table-created', { taskGroupId: taskGroup.taskGroupId });
            }}
          >
            Start Table
          </button>
        </div>
      </section>
    );
  }

  return (
    <section
      className="rv2-ed-root rv2-table-editor"
      data-selection-mode={actions.selectionMode ? 'true' : 'false'}
      aria-label="Table Completion Builder"
    >
      <div className="rv2-ed-card">
        <div className="rv2-ed-row">
          <label className="rv2-ed-field">
            Table Title (Optional)
            <input
              aria-label="Table title"
              disabled={editingLocked}
              value={tableStimulus.title ?? ''}
              onChange={(event) => {
                onDocumentChange({
                  ...document,
                  stimuli: {
                    ...document.stimuli,
                    [tableStimulus.stimulusId]: { ...tableStimulus, title: event.currentTarget.value },
                  },
                });
                onTableCompletionAction?.('table-title-updated', { taskGroupId: taskGroup.taskGroupId });
              }}
            />
          </label>
          <span className="rv2-ed-badge">{actions.blankCells.length} blanks</span>
        </div>

        <TableCompletionToolbar
          editingLocked={editingLocked}
          selectionMode={actions.selectionMode}
          selectedCount={actions.selectedCount}
          selectionStatusText={actions.selectionStatusText}
          mergeAvailable={actions.mergeAvailable}
          splitAvailable={actions.splitAvailable}
          blankActionLabel={actions.blankActionLabel}
          lastRowRemovable={actions.lastRowRemovable}
          lastColumnRemovable={actions.lastColumnRemovable}
          rowRemovalMessage={actions.rowRemovalMessage}
          columnRemovalMessage={actions.columnRemovalMessage}
          pasteModalOpen={actions.pasteModalOpen}
          pastedTableText={actions.pastedTableText}
          onAddRow={actions.handleAddRow}
          onRemoveRow={actions.handleRemoveRow}
          onAddColumn={actions.handleAddColumn}
          onRemoveColumn={actions.handleRemoveColumn}
          onToggleSelectionMode={actions.toggleSelectionMode}
          onMerge={actions.handleMerge}
          onSplit={actions.handleSplit}
          onMarkHeaderRow={actions.handleMarkHeaderRow}
          onOpenPasteModal={() => {
            actions.setPasteModalOpen(true);
            onTableCompletionAction?.('table-paste-modal-opened', { taskGroupId: taskGroup.taskGroupId });
          }}
          onClosePasteModal={() => actions.setPasteModalOpen(false)}
          onPastedTextChange={actions.setPastedTableText}
          onApplyPaste={actions.handleApplyPaste}
          onToggleBlank={actions.handleToggleBlank}
          onClearSelection={actions.clearSelection}
        />

        <div className="rv2-table-scroll">
          <table className="rv2-table-grid">
            <tbody>
              {actions.rows.map((row, rowIndex) => (
                <tr key={`table-row-${rowIndex}`}>
                  {row.map((cell, cellIndex) => {
                    const cellAnchorIds = getCellAnchorIds(cell);
                    const cellLinkedSelected = Boolean(
                      selectedLinkAnchorId && cellAnchorIds.includes(selectedLinkAnchorId as typeof cellAnchorIds[number]),
                    );
                    return (
                      <td
                        key={cell.cellId}
                        data-blank={cell.isBlank ? 'true' : 'false'}
                        data-linked-selected={cellLinkedSelected ? 'true' : 'false'}
                        data-role={cell.role ?? 'body'}
                        data-selected={actions.selectedCellIds.has(cell.cellId) ? 'true' : 'false'}
                        rowSpan={cell.rowSpan}
                        colSpan={cell.colSpan}
                        onClick={(event) => actions.selectCell(cell.cellId, actions.selectionMode || event.ctrlKey || event.metaKey)}
                      >
                        <div className="rv2-table-cell-inner">
                          <input
                            aria-label={`Table cell ${rowIndex + 1}.${cellIndex + 1} text`}
                            placeholder={cell.isBlank ? `Cell text with ${TABLE_BLANK_MARKER}` : 'Cell text'}
                            disabled={editingLocked}
                            value={cell.text}
                            onFocus={(event) => {
                              if (!actions.selectionMode) actions.selectCell(cell.cellId);
                              actions.updateCellCaret(cell.cellId, event.currentTarget, true);
                            }}
                            onMouseUp={(event) => actions.updateCellCaret(cell.cellId, event.currentTarget)}
                            onKeyUp={(event) => actions.updateCellCaret(cell.cellId, event.currentTarget)}
                            onSelect={(event) => actions.updateCellCaret(cell.cellId, event.currentTarget)}
                            onChange={(event) => {
                              const text = normalizeInlineBlankText(event.currentTarget.value);
                              actions.updateCellCaret(cell.cellId, event.currentTarget);
                              actions.commitRows(
                                tableStimulus,
                                actions.rows.map((r, rIdx) =>
                                  rIdx === rowIndex
                                    ? r.map((c, cIdx) => (cIdx === cellIndex ? { ...c, text, isBlank: countInlineBlankMarkers(text) > 0 } : c))
                                    : r,
                                ),
                                'table-cell-updated',
                                { row: rowIndex + 1, column: cellIndex + 1 },
                              );
                            }}
                          />
                          {cell.isBlank && cellAnchorIds.length > 0 ? (
                            <div className="rv2-table-cell-blanks" aria-label={`Inline blanks for table cell ${rowIndex + 1}.${cellIndex + 1}`}>
                              {cellAnchorIds.map((anchorId, anchorIndex) => {
                                const qNum = questionNumberByAnchorId.get(anchorId);
                                const interaction = interactionsByAnchorId.get(anchorId);
                                return (
                                  <button
                                    key={anchorId}
                                    type="button"
                                    className="rv2-table-blank-chip"
                                    aria-label={`Reveal ${qNum ? `Question ${qNum}` : `blank ${anchorIndex + 1}`} table blank`}
                                    data-linked-selected={selectedLinkAnchorId === anchorId ? 'true' : 'false'}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      onQuestionLinkNavigation?.({
                                        anchorId,
                                        interactionId: interaction?.interactionId,
                                        taskGroupId: taskGroup.taskGroupId,
                                        source: 'block',
                                      });
                                    }}
                                  >
                                    {qNum ?? anchorIndex + 1}
                                  </button>
                                );
                              })}
                            </div>
                          ) : null}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {actions.rowRemovalMessage || actions.columnRemovalMessage ? (
          <p className="rv2-sheet-meta" role="status">
            {[actions.rowRemovalMessage, actions.columnRemovalMessage].filter(Boolean).join(' ')}
          </p>
        ) : null}
      </div>

      <TableCompletionAnswerPanel
        document={document}
        taskGroup={taskGroup}
        tableStimulus={tableStimulus}
        rows={actions.rows}
        blankCells={actions.blankCells}
        wordLimit={wordLimit}
        previewOpen={previewOpen}
        editingLocked={editingLocked}
        selectedLinkAnchorId={selectedLinkAnchorId}
        interactionsByAnchorId={interactionsByAnchorId}
        questionNumberByInteractionId={questionNumberByInteractionId}
        questionNumberByAnchorId={questionNumberByAnchorId}
        onTogglePreview={() => {
          setPreviewOpen((prev) => !prev);
          onTableCompletionAction?.(previewOpen ? 'table-preview-collapsed' : 'table-preview-expanded', {
            taskGroupId: taskGroup.taskGroupId,
          });
        }}
        onWordLimitChange={(nextLimit) => {
          onDocumentChange({
            ...document,
            taskGroups: {
              ...document.taskGroups,
              [taskGroup.taskGroupId]: { ...taskGroup, answerRule: { ...taskGroup.answerRule, wordLimit: nextLimit } },
            },
          });
          onTableCompletionAction?.('table-word-limit-updated', { taskGroupId: taskGroup.taskGroupId, wordLimit: nextLimit });
        }}
        onInteractionChange={(nextInteraction) => {
          onDocumentChange({
            ...document,
            interactions: {
              ...document.interactions,
              [nextInteraction.interactionId]: nextInteraction,
            },
          });
          onTableCompletionAction?.('table-answer-updated', {
            taskGroupId: taskGroup.taskGroupId,
            interactionId: nextInteraction.interactionId,
          });
        }}
        onDocumentChange={onDocumentChange}
        onRepairBlankLink={(entry) => {
          actions.commitRows(tableStimulus, actions.rows, 'table-repair-linked-question', {
            anchorId: entry.anchorId,
            row: entry.rowIndex + 1,
            column: entry.cellIndex + 1,
          });
          onQuestionLinkRepair?.('table-blank-linked-question-created', {
            anchorId: entry.anchorId,
            taskGroupId: taskGroup.taskGroupId,
          });
          onQuestionLinkNavigation?.({
            anchorId: entry.anchorId,
            taskGroupId: taskGroup.taskGroupId,
            source: 'repair',
          });
        }}
        onQuestionLinkNavigation={onQuestionLinkNavigation}
      />
    </section>
  );
}
