import {
  IconArrowsSplit,
  IconBracketsContain,
  IconFileImport,
  IconGitMerge,
  IconPointer,
} from '@tabler/icons-react';
import { TABLE_BLANK_MARKER } from './tableCompletionHelpers';

export interface TableCompletionToolbarProps {
  readonly editingLocked: boolean;
  readonly selectionMode: boolean;
  readonly selectedCount: number;
  readonly selectionStatusText: string;
  readonly mergeAvailable: boolean;
  readonly splitAvailable: boolean;
  readonly blankActionLabel: string;
  readonly lastRowRemovable: boolean;
  readonly lastColumnRemovable: boolean;
  readonly rowRemovalMessage: string | null;
  readonly columnRemovalMessage: string | null;
  readonly pasteModalOpen: boolean;
  readonly pastedTableText: string;
  readonly onAddRow: () => void;
  readonly onRemoveRow: () => void;
  readonly onAddColumn: () => void;
  readonly onRemoveColumn: () => void;
  readonly onToggleSelectionMode: () => void;
  readonly onMerge: () => void;
  readonly onSplit: () => void;
  readonly onMarkHeaderRow: () => void;
  readonly onOpenPasteModal: () => void;
  readonly onClosePasteModal: () => void;
  readonly onPastedTextChange: (value: string) => void;
  readonly onApplyPaste: () => void;
  readonly onToggleBlank: () => void;
  readonly onClearSelection: () => void;
}

export function TableCompletionToolbar({
  editingLocked,
  selectionMode,
  selectedCount,
  selectionStatusText,
  mergeAvailable,
  splitAvailable,
  blankActionLabel,
  lastRowRemovable,
  lastColumnRemovable,
  rowRemovalMessage,
  columnRemovalMessage,
  pasteModalOpen,
  pastedTableText,
  onAddRow,
  onRemoveRow,
  onAddColumn,
  onRemoveColumn,
  onToggleSelectionMode,
  onMerge,
  onSplit,
  onMarkHeaderRow,
  onOpenPasteModal,
  onClosePasteModal,
  onPastedTextChange,
  onApplyPaste,
  onToggleBlank,
  onClearSelection,
}: TableCompletionToolbarProps) {
  return (
    <>
      <div className="rv2-table-toolbar" role="toolbar" aria-label="Table editing toolbar">
        <div className="rv2-table-tool-group" aria-label="Table shape controls">
          <button className="rv2-soft-btn is-xs is-outlined" type="button" title="Add row" disabled={editingLocked} onClick={onAddRow}>
            + Add Row
          </button>
          <button
            className="rv2-soft-btn is-xs is-outlined is-danger"
            type="button"
            disabled={editingLocked || !lastRowRemovable}
            title={rowRemovalMessage ?? 'Delete row'}
            aria-label="Delete row"
            onClick={onRemoveRow}
          >
            - Delete Row
          </button>
          <button className="rv2-soft-btn is-xs is-outlined" type="button" title="Add column" disabled={editingLocked} onClick={onAddColumn}>
            + Add Col
          </button>
          <button
            className="rv2-soft-btn is-xs is-outlined is-danger"
            type="button"
            disabled={editingLocked || !lastColumnRemovable}
            title={columnRemovalMessage ?? 'Delete column'}
            aria-label="Delete column"
            onClick={onRemoveColumn}
          >
            - Delete Col
          </button>
        </div>

        <span className="rv2-table-divider" aria-hidden="true" />

        <div className="rv2-table-tool-group" aria-label="Table cell controls">
          <button
            aria-pressed={selectionMode}
            className={`rv2-soft-btn is-xs is-outlined${selectionMode ? ' is-active-tool' : ''}`}
            data-active={selectionMode ? 'true' : 'false'}
            type="button"
            disabled={editingLocked}
            title="Turn on multi-cell selection for merge"
            onClick={onToggleSelectionMode}
          >
            Select Cells
          </button>
          <button
            className="rv2-soft-btn is-xs is-outlined"
            type="button"
            disabled={editingLocked || !mergeAvailable}
            title={mergeAvailable ? 'Merge selected cells' : 'Select a complete rectangular group of two or more cells first.'}
            onClick={onMerge}
          >
            <IconGitMerge aria-hidden="true" size={15} stroke={1.8} />
            Merge
          </button>
          <button
            className="rv2-soft-btn is-xs is-outlined"
            type="button"
            disabled={editingLocked || !splitAvailable}
            title={splitAvailable ? 'Split selected merged cell' : 'Select one merged cell to split.'}
            onClick={onSplit}
          >
            <IconArrowsSplit aria-hidden="true" size={15} stroke={1.8} />
            Split
          </button>
          <button className="rv2-soft-btn is-xs is-outlined" type="button" disabled={editingLocked} onClick={onMarkHeaderRow}>
            Header Row
          </button>
          <button
            className="rv2-soft-btn is-xs is-outlined"
            type="button"
            aria-haspopup="dialog"
            disabled={editingLocked}
            onClick={onOpenPasteModal}
          >
            <IconFileImport aria-hidden="true" size={15} stroke={1.8} />
            Paste
          </button>
          <button
            className="rv2-soft-btn is-xs is-primary"
            type="button"
            disabled={editingLocked || selectedCount === 0}
            title="Insert or clear an inline blank marker in the selected cell."
            onClick={onToggleBlank}
          >
            {blankActionLabel}
          </button>
          <button
            className="rv2-soft-btn is-xs"
            type="button"
            disabled={editingLocked || selectedCount === 0}
            onClick={onClearSelection}
          >
            Clear selection
          </button>
        </div>
      </div>

      <div className="rv2-table-status-row" role="status" aria-label={selectionStatusText}>
        <span className="rv2-table-pill" data-active={selectedCount > 0 ? 'true' : 'false'} aria-hidden="true">
          <IconPointer aria-hidden="true" size={13} stroke={2} />
          {selectedCount} selected
        </span>
        <span className="rv2-table-pill" data-active={selectionMode ? 'true' : 'false'} aria-hidden="true">
          <IconBracketsContain aria-hidden="true" size={13} stroke={2} />
          Select cells
        </span>
        <span className="rv2-table-pill" data-active={mergeAvailable ? 'true' : 'false'} aria-hidden="true">
          <IconGitMerge aria-hidden="true" size={13} stroke={2} />
          Merge
        </span>
        <span className="rv2-table-pill" data-active={splitAvailable ? 'true' : 'false'} aria-hidden="true">
          <IconArrowsSplit aria-hidden="true" size={13} stroke={2} />
          Split
        </span>
        <span className="reading-v2-studio__sr-only">{selectionStatusText}</span>
      </div>

      {pasteModalOpen && !editingLocked ? (
        <div className="rv2-modal-backdrop" role="presentation">
          <section className="rv2-modal" role="dialog" aria-modal="true" aria-labelledby="reading-v2-table-paste-title">
            <header className="rv2-modal-header">
              <div>
                <h2 id="reading-v2-table-paste-title">Paste Table</h2>
                <p className="rv2-sheet-meta">
                  Use tabs, pipes, or aligned columns. Type {TABLE_BLANK_MARKER} where the student should answer.
                </p>
              </div>
              <button className="rv2-soft-btn is-xs" type="button" aria-label="Close paste table modal" onClick={onClosePasteModal}>
                Close
              </button>
            </header>
            <div className="rv2-modal-body">
              <label className="rv2-ed-field">
                Spreadsheet rows
                <textarea
                  aria-label="Paste table from spreadsheet"
                  rows={6}
                  placeholder={'Header\tAnswer\nItem 1\t_____'}
                  value={pastedTableText}
                  onChange={(event) => onPastedTextChange(event.currentTarget.value)}
                />
              </label>
            </div>
            <footer className="rv2-modal-footer">
              <button className="rv2-soft-btn is-outlined" type="button" onClick={onClosePasteModal}>
                Cancel
              </button>
              <button className="rv2-soft-btn is-primary" type="button" onClick={onApplyPaste}>
                Apply Pasted Table
              </button>
            </footer>
          </section>
        </div>
      ) : null}
    </>
  );
}
