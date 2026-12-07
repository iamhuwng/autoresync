import React, { useId } from 'react';

export interface TableCompletionToolbarProps {
  readonly editingLocked: boolean;
  readonly rangeSelectMode: boolean;
  readonly rangeStartCellId: string | null;
  readonly canMerge: boolean;
  readonly canSplit: boolean;
  readonly hasSelection: boolean;
  readonly allSelectedAreHeaders: boolean;
  readonly canAddRow: boolean;
  readonly canRemoveRow: boolean;
  readonly canAddCol: boolean;
  readonly canRemoveCol: boolean;
  readonly canInsertBlank: boolean;
  readonly blankTriggerScope?: string;
  readonly pasteOpen: boolean;
  readonly pasteText: string;
  readonly mergeButtonRef?: React.RefObject<HTMLButtonElement | null>;
  readonly onToggleRangeSelect: () => void;
  readonly onMerge: () => void;
  readonly onSplit: () => void;
  readonly onToggleHeaderRole: () => void;
  readonly onAddRow: () => void;
  readonly onRemoveRow: () => void;
  readonly onAddCol: () => void;
  readonly onRemoveCol: () => void;
  readonly onInsertBlank: () => void;
  readonly onTogglePasteOpen: () => void;
  readonly onPasteTextChange: (value: string) => void;
  readonly onCancelPaste: () => void;
  readonly onApplyPaste: () => void;
}

export const TableCompletionToolbar: React.FC<TableCompletionToolbarProps> = ({
  editingLocked,
  rangeSelectMode,
  rangeStartCellId,
  canMerge,
  canSplit,
  hasSelection,
  allSelectedAreHeaders,
  canAddRow,
  canRemoveRow,
  canAddCol,
  canRemoveCol,
  canInsertBlank,
  blankTriggerScope,
  pasteOpen,
  pasteText,
  mergeButtonRef,
  onToggleRangeSelect,
  onMerge,
  onSplit,
  onToggleHeaderRole,
  onAddRow,
  onRemoveRow,
  onAddCol,
  onRemoveCol,
  onInsertBlank,
  onTogglePasteOpen,
  onPasteTextChange,
  onCancelPaste,
  onApplyPaste,
}) => {
  const pasteInputId = useId();

  return (
    <>
      <div className="lisv2-studio-table-toolbar" role="toolbar" aria-label="Table controls">
        <div className="lisv2-studio-table-tool-group">
          <button
            type="button"
            className="lisv2-studio-table-btn"
            aria-pressed={rangeSelectMode}
            disabled={editingLocked}
            onClick={onToggleRangeSelect}
          >
            Select range
          </button>
          <button
            ref={mergeButtonRef}
            type="button"
            className="lisv2-studio-table-btn"
            disabled={editingLocked || !canMerge}
            onClick={onMerge}
          >
            Merge
          </button>
          <button
            type="button"
            className="lisv2-studio-table-btn"
            disabled={editingLocked || !canSplit}
            onClick={onSplit}
          >
            Split
          </button>
          <button
            type="button"
            className="lisv2-studio-table-btn"
            aria-pressed={allSelectedAreHeaders}
            disabled={editingLocked || !hasSelection}
            onClick={onToggleHeaderRole}
          >
            {allSelectedAreHeaders ? 'Body' : 'Header'}
          </button>
        </div>
        <span className="lisv2-studio-table-divider" aria-hidden="true" />
        <div className="lisv2-studio-table-tool-group">
          <button
            type="button"
            className="lisv2-studio-table-btn"
            disabled={editingLocked || !canAddRow}
            onClick={onAddRow}
          >
            + Row
          </button>
          <button
            type="button"
            className="lisv2-studio-table-btn is-danger"
            disabled={editingLocked || !canRemoveRow}
            onClick={onRemoveRow}
          >
            Remove Row
          </button>
          <button
            type="button"
            className="lisv2-studio-table-btn"
            disabled={editingLocked || !canAddCol}
            onClick={onAddCol}
          >
            + Col
          </button>
          <button
            type="button"
            className="lisv2-studio-table-btn is-danger"
            disabled={editingLocked || !canRemoveCol}
            onClick={onRemoveCol}
          >
            Remove Col
          </button>
        </div>
        <span className="lisv2-studio-table-divider" aria-hidden="true" />
        <div className="lisv2-studio-table-tool-group">
          <button
            type="button"
            className="lisv2-studio-table-btn"
            aria-expanded={pasteOpen}
            disabled={editingLocked}
            onClick={onTogglePasteOpen}
          >
            Paste table
          </button>
          <button
            type="button"
            className="lisv2-studio-table-btn"
            disabled={editingLocked || !canInsertBlank}
            title="Insert blank at cursor (Ctrl+Shift+B)"
            data-lisv2-blank-trigger={blankTriggerScope}
            onMouseDown={(e) => e.preventDefault()}
            onClick={onInsertBlank}
          >
            + Blank
          </button>
        </div>
      </div>

      {rangeSelectMode && (
        <p className="lisv2-studio-table-range-hint" role="status">
          {rangeStartCellId
            ? 'Tap second corner cell to complete the rectangle.'
            : 'Tap first corner cell to start range selection.'}
        </p>
      )}

      {pasteOpen && !editingLocked && (
        <div className="lisv2-studio-table-paste-panel">
          <label htmlFor={pasteInputId} className="lisv2-comp-title-label">
            Paste from Excel, Google Sheets, Word, or Markdown
          </label>
          <textarea
            id={pasteInputId}
            className="lisv2-studio-table-paste-textarea"
            placeholder={'Day\tMorning\tAfternoon\nMonday\tOpen at ___\tClosed'}
            value={pasteText}
            onChange={(e) => onPasteTextChange(e.target.value)}
          />
          <div className="lisv2-studio-table-paste-actions">
            <p className="lisv2-comp-hint">Tip: use ___ for blanks</p>
            <div className="lisv2-studio-table-tool-group">
              <button type="button" className="lisv2-studio-table-btn" onClick={onCancelPaste}>
                Cancel
              </button>
              <button type="button" className="lisv2-studio-table-btn" onClick={onApplyPaste}>
                Apply table
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
