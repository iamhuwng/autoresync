import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReadingV2RuntimeNote } from '../readingV2Runtime.types';
import { getPassageLabel } from '../readingV2RuntimeHelpers';
import { useReadingV2FocusTrap } from '../hooks/useReadingV2FocusTrap';

export interface ReadingV2NotesDrawerProps {
  readonly open: boolean;
  readonly activeSectionIndex: number;
  readonly notes: readonly ReadingV2RuntimeNote[];
  readonly highlightCount: number;
  readonly noteDraft: string;
  readonly editingNoteId: string | null;
  readonly getNotePassageIndex: (note: ReadingV2RuntimeNote) => number;
  readonly onNoteDraftChange: (value: string) => void;
  readonly onAddNote: () => void;
  readonly onStartEditNote: (noteId: string) => void;
  readonly onUpdateNote: (noteId: string, content: string) => void;
  readonly onCancelEditNote: () => void;
  readonly onDeleteNote: (noteId: string) => void;
  readonly onJumpToNote: (note: ReadingV2RuntimeNote) => void;
  readonly onClearAllHighlights?: () => void;
  readonly onClose: () => void;
  readonly restoreFocusTo?: HTMLElement | null;
}

export function ReadingV2NotesDrawer({
  open,
  activeSectionIndex,
  notes,
  highlightCount,
  noteDraft,
  editingNoteId,
  getNotePassageIndex,
  onNoteDraftChange,
  onAddNote,
  onStartEditNote,
  onUpdateNote,
  onCancelEditNote,
  onDeleteNote,
  onJumpToNote,
  onClearAllHighlights,
  onClose,
  restoreFocusTo,
}: ReadingV2NotesDrawerProps) {
  const [editDraft, setEditDraft] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'current'>('all');
  const drawerRef = useRef<HTMLElement | null>(null);
  const editInputRef = useRef<HTMLTextAreaElement | null>(null);

  useReadingV2FocusTrap({
    active: open,
    containerRef: drawerRef,
    onClose,
    restoreFocusTo,
  });

  const editingNote = useMemo(
    () => (editingNoteId ? notes.find((note) => note.id === editingNoteId) ?? null : null),
    [editingNoteId, notes],
  );
  const editingOtherPassage = Boolean(
    editingNote && getNotePassageIndex(editingNote) !== activeSectionIndex,
  );
  const showCurrentPassage = filterMode === 'current' && !editingOtherPassage;

  useLayoutEffect(() => {
    if (editingNote) {
      setEditDraft(editingNote.content);
    }
  }, [editingNote]);

  useLayoutEffect(() => {
    if (editingOtherPassage) {
      setFilterMode('all');
    }
  }, [editingOtherPassage]);

  useLayoutEffect(() => {
    if (!open || !editingNote) {
      return;
    }
    editInputRef.current?.focus();
    const end = editingNote.content.length;
    editInputRef.current?.setSelectionRange(end, end);
  }, [open, editingNote]);

  const currentPassageNotes = notes.filter(
    (note) => getNotePassageIndex(note) === activeSectionIndex,
  );
  const visibleNotes = showCurrentPassage ? currentPassageNotes : notes;

  if (!open) {
    return null;
  }

  const activePassageLabel = getPassageLabel(activeSectionIndex);

  return (
    <>
      <button
        type="button"
        className="reading-v2-runtime__notes-backdrop"
        tabIndex={-1}
        aria-label="Close notes drawer backdrop"
        onClick={onClose}
      />
      <aside
        ref={drawerRef}
        className="reading-v2-runtime__notes-drawer"
        data-testid="reading-v2-notes-drawer"
        aria-label="Candidate notes"
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
      >
        <div className="reading-v2-runtime__notes-header">
          <strong>Notes ({notes.length})</strong>
          <button
            type="button"
            className="reading-v2-runtime__modal-secondary"
            onClick={onClose}
          >
            Close
          </button>
        </div>

        <div className="reading-v2-runtime__notes-composer">
          <textarea
            rows={3}
            className="reading-v2-runtime__notes-textarea"
            aria-label="New note"
            placeholder={`Write a note for ${activePassageLabel}...`}
            value={noteDraft}
            onChange={(event) => onNoteDraftChange(event.currentTarget.value)}
            onKeyDown={(event) => {
              if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && noteDraft.trim()) {
                event.preventDefault();
                onAddNote();
              }
            }}
          />
          <button
            type="button"
            className="reading-v2-runtime__modal-primary reading-v2-runtime__notes-add-btn"
            data-testid="reading-v2-add-note-btn"
            disabled={!noteDraft.trim()}
            onClick={onAddNote}
          >
            Add note
          </button>
        </div>

        {notes.length > 0 && (filterMode === 'current' || currentPassageNotes.length < notes.length) ? (
          <div className="reading-v2-runtime__notes-filter-row" role="group" aria-label="Filter notes by passage">
            <button
              type="button"
              className="reading-v2-runtime__option-pill"
              aria-pressed={!showCurrentPassage}
              onClick={() => setFilterMode('all')}
            >
              All passages ({notes.length})
            </button>
            <button
              type="button"
              className="reading-v2-runtime__option-pill"
              aria-pressed={showCurrentPassage}
              disabled={editingOtherPassage}
              onClick={() => setFilterMode('current')}
            >
              {activePassageLabel} ({currentPassageNotes.length})
            </button>
          </div>
        ) : null}

        <div className="reading-v2-runtime__notes-list">
          {visibleNotes.length === 0 ? (
            <p className="reading-v2-runtime__notes-empty">
              {notes.length === 0
                ? 'No notes yet. Select text in the passage or questions, or add a note above.'
                : `No notes in ${activePassageLabel} yet.`}
            </p>
          ) : (
            visibleNotes.map((note) => {
              const isEditing = editingNoteId === note.id;
              const canSaveEdit = Boolean(note.quote) || editDraft.trim().length > 0;
              const passageLabel = getPassageLabel(getNotePassageIndex(note));
              const canJump = Boolean(note.nodeId || note.paragraphAnchorId || note.stimulusId);

              return (
                <div
                  key={note.id}
                  className="reading-v2-runtime__note-card"
                  data-testid={`reading-v2-note-card-${note.id}`}
                  data-editing={String(isEditing)}
                >
                  <div className="reading-v2-runtime__note-card-head">
                    <span className="reading-v2-runtime__note-part-badge">{passageLabel}</span>
                    <div className="reading-v2-runtime__note-card-actions">
                      {canJump ? (
                        <button
                          type="button"
                          className="reading-v2-runtime__note-action-btn"
                          aria-label={note.quote ? `Jump to text ${note.quote}` : `Jump to ${passageLabel}`}
                          onClick={() => onJumpToNote(note)}
                        >
                          Jump to text
                        </button>
                      ) : null}
                      {!isEditing ? (
                        <button
                          type="button"
                          className="reading-v2-runtime__note-action-btn"
                          aria-label={note.quote ? `Edit note ${note.quote}` : 'Edit note'}
                          onClick={() => onStartEditNote(note.id)}
                        >
                          Edit
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="reading-v2-runtime__note-action-btn"
                        aria-label={note.quote ? `Delete note ${note.quote}` : 'Delete note'}
                        onClick={() => onDeleteNote(note.id)}
                      >
                        Delete
                      </button>
                    </div>
                  </div>

                  {note.quote ? (
                    canJump ? (
                      <button
                        type="button"
                        className="reading-v2-runtime__note-quote reading-v2-runtime__note-quote-btn"
                        title="Jump to highlighted text"
                        onClick={() => onJumpToNote(note)}
                      >
                        “{note.quote}”
                      </button>
                    ) : (
                      <blockquote className="reading-v2-runtime__note-quote">“{note.quote}”</blockquote>
                    )
                  ) : null}

                  {isEditing ? (
                    <div className="reading-v2-runtime__note-edit-form">
                      <textarea
                        ref={editInputRef}
                        rows={3}
                        className="reading-v2-runtime__notes-textarea"
                        aria-label={note.quote ? `Edit note text for ${note.quote}` : 'Edit note text'}
                        placeholder={
                          note.quote ? 'Write your note for this quote...' : 'Edit your note...'
                        }
                        value={editDraft}
                        onChange={(event) => setEditDraft(event.currentTarget.value)}
                        onKeyDown={(event) => {
                          if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && canSaveEdit) {
                            event.preventDefault();
                            onUpdateNote(note.id, editDraft.trim());
                          } else if (event.key === 'Escape') {
                            event.preventDefault();
                            onCancelEditNote();
                          }
                        }}
                      />
                      <div className="reading-v2-runtime__note-edit-actions">
                        <button
                          type="button"
                          className="reading-v2-runtime__modal-primary reading-v2-runtime__note-action-btn"
                          disabled={!canSaveEdit}
                          onClick={() => onUpdateNote(note.id, editDraft.trim())}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          className="reading-v2-runtime__modal-secondary reading-v2-runtime__note-action-btn"
                          onClick={onCancelEditNote}
                        >
                          Cancel
                        </button>
                        <span className="reading-v2-runtime__note-shortcut-hint">Ctrl+Enter to save</span>
                      </div>
                    </div>
                  ) : note.content ? (
                    <p className="reading-v2-runtime__note-body">{note.content}</p>
                  ) : (
                    <button
                      type="button"
                      className="reading-v2-runtime__note-empty-body-btn"
                      onClick={() => onStartEditNote(note.id)}
                    >
                      Add a note for this quote…
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>

        {highlightCount > 0 && onClearAllHighlights ? (
          <div className="reading-v2-runtime__notes-highlights-footer">
            <div className="reading-v2-runtime__notes-highlights-row">
              <span>Highlights ({highlightCount})</span>
              <button
                type="button"
                className="reading-v2-runtime__note-action-btn"
                data-testid="reading-v2-clear-highlights-btn"
                onClick={onClearAllHighlights}
              >
                Clear highlights
              </button>
            </div>
            <p className="reading-v2-runtime__notes-highlights-tip">
              Click any highlighted text to add a note or remove it.
            </p>
          </div>
        ) : null}
      </aside>
    </>
  );
}
