import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import type { ListeningV2Note } from './listeningV2Runtime.types';

export interface ListeningV2NotesDrawerProps {
  readonly open: boolean;
  readonly activePartNumber: ListeningV2PartNumber;
  readonly notes: readonly ListeningV2Note[];
  readonly highlightCount?: number;
  readonly noteDraft: string;
  readonly editingNoteId?: string | null;
  readonly onNoteDraftChange: (value: string) => void;
  readonly onAddNote: () => void;
  readonly onStartEditNote: (noteId: string) => void;
  readonly onUpdateNote: (noteId: string, content: string) => void;
  readonly onCancelEditNote: () => void;
  readonly onDeleteNote: (noteId: string) => void;
  readonly onJumpToNote?: (note: ListeningV2Note) => void;
  readonly onClearAllHighlights?: () => void;
  readonly onClose: () => void;
}

export const ListeningV2NotesDrawer: React.FC<ListeningV2NotesDrawerProps> = ({
  open,
  activePartNumber,
  notes,
  highlightCount = 0,
  noteDraft,
  editingNoteId = null,
  onNoteDraftChange,
  onAddNote,
  onStartEditNote,
  onUpdateNote,
  onCancelEditNote,
  onDeleteNote,
  onJumpToNote,
  onClearAllHighlights,
  onClose,
}) => {
  const [editDraft, setEditDraft] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'current'>('all');
  const editInputRef = useRef<HTMLTextAreaElement | null>(null);

  const editingNote = useMemo(
    () => (editingNoteId ? notes.find((n) => n.id === editingNoteId) ?? null : null),
    [editingNoteId, notes],
  );
  const editingOtherPart = Boolean(editingNote && editingNote.partNumber !== activePartNumber);
  const showCurrentPart = filterMode === 'current' && !editingOtherPart;

  useLayoutEffect(() => {
    if (editingNote) setEditDraft(editingNote.content);
  }, [editingNote]);

  useLayoutEffect(() => {
    if (editingOtherPart) setFilterMode('all');
  }, [editingOtherPart]);

  useLayoutEffect(() => {
    if (!open || !editingNote) return;
    editInputRef.current?.focus();
    const end = editingNote.content.length;
    editInputRef.current?.setSelectionRange(end, end);
  }, [open, editingNote]);

  const currentPartNotes = notes.filter((note) => note.partNumber === activePartNumber);
  const visibleNotes = showCurrentPart ? currentPartNotes : notes;

  if (!open) return null;

  return (
    <aside className="lisv2-notes-drawer" data-testid="lisv2-notes-drawer" aria-label="Candidate notes">
      <div className="lisv2-notes-header">
        <strong>Notes ({notes.length})</strong>
        <button type="button" className="lisv2-btn" onClick={onClose}>
          Close
        </button>
      </div>

      <div className="lisv2-notes-composer">
        <textarea
          rows={3}
          className="lisv2-notes-textarea"
          aria-label="New note"
          placeholder={`Write a note for Part ${activePartNumber}...`}
          value={noteDraft}
          onChange={(e) => onNoteDraftChange(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && noteDraft.trim()) {
              e.preventDefault();
              onAddNote();
            }
          }}
        />
        <button
          type="button"
          className="lisv2-btn lisv2-btn-primary lisv2-notes-add-btn"
          data-testid="lisv2-add-note-btn"
          disabled={!noteDraft.trim()}
          onClick={onAddNote}
        >
          Add note
        </button>
      </div>

      {notes.length > 0 && (filterMode === 'current' || currentPartNotes.length < notes.length) && (
        <div className="lisv2-notes-filter-row" role="group" aria-label="Filter notes by part">
          <button
            type="button"
            className="lisv2-btn lisv2-notes-filter-btn"
            aria-pressed={!showCurrentPart}
            onClick={() => setFilterMode('all')}
          >
            All parts ({notes.length})
          </button>
          <button
            type="button"
            className="lisv2-btn lisv2-notes-filter-btn"
            aria-pressed={showCurrentPart}
            disabled={editingOtherPart}
            onClick={() => setFilterMode('current')}
          >
            Part {activePartNumber} ({currentPartNotes.length})
          </button>
        </div>
      )}

      <div className="lisv2-notes-list">
        {visibleNotes.length === 0 ? (
          <p className="lisv2-notes-empty">
            {notes.length === 0
              ? 'No notes yet. Highlight text or add a note above.'
              : `No notes in Part ${activePartNumber} yet.`}
          </p>
        ) : (
          visibleNotes.map((note) => {
            const isEditing = editingNoteId === note.id;
            const canSaveEdit = Boolean(note.quote) || editDraft.trim().length > 0;
            const canJump = Boolean(note.nodeId && onJumpToNote);

            return (
              <div
                key={note.id}
                className="lisv2-note-card"
                data-testid={`lisv2-note-card-${note.id}`}
                data-editing={String(isEditing)}
              >
                <div className="lisv2-note-card-head">
                  <span className="lisv2-note-part-badge">Part {note.partNumber}</span>
                  <div className="lisv2-note-card-actions">
                    {canJump && (
                      <button
                        type="button"
                        className="lisv2-btn lisv2-note-action-btn"
                        aria-label={note.quote ? `Jump to text ${note.quote}` : `Jump to Part ${note.partNumber}`}
                        onClick={() => onJumpToNote?.(note)}
                      >
                        Jump to text
                      </button>
                    )}
                    {!isEditing && (
                      <button
                        type="button"
                        className="lisv2-btn lisv2-note-action-btn"
                        aria-label={note.quote ? `Edit note ${note.quote}` : 'Edit note'}
                        onClick={() => onStartEditNote(note.id)}
                      >
                        Edit
                      </button>
                    )}
                    <button
                      type="button"
                      className="lisv2-btn lisv2-note-action-btn"
                      aria-label={note.quote ? `Delete note ${note.quote}` : 'Delete note'}
                      onClick={() => onDeleteNote(note.id)}
                    >
                      Delete
                    </button>
                  </div>
                </div>

                {note.quote &&
                  (canJump ? (
                    <button
                      type="button"
                      className="lisv2-note-quote lisv2-note-quote-btn"
                      title="Jump to highlighted passage"
                      onClick={() => onJumpToNote?.(note)}
                    >
                      “{note.quote}”
                    </button>
                  ) : (
                    <blockquote className="lisv2-note-quote">“{note.quote}”</blockquote>
                  ))}

                {isEditing ? (
                  <div className="lisv2-note-edit-form">
                    <textarea
                      ref={editInputRef}
                      rows={3}
                      className="lisv2-notes-textarea"
                      aria-label={note.quote ? `Edit note text for ${note.quote}` : 'Edit note text'}
                      placeholder={
                        note.quote ? 'Write your note for this quote...' : 'Edit your note...'
                      }
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && canSaveEdit) {
                          e.preventDefault();
                          onUpdateNote(note.id, editDraft.trim());
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          onCancelEditNote();
                        }
                      }}
                    />
                    <div className="lisv2-note-edit-actions">
                      <button
                        type="button"
                        className="lisv2-btn lisv2-btn-primary lisv2-note-action-btn"
                        disabled={!canSaveEdit}
                        onClick={() => onUpdateNote(note.id, editDraft.trim())}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        className="lisv2-btn lisv2-note-action-btn"
                        onClick={onCancelEditNote}
                      >
                        Cancel
                      </button>
                      <span className="lisv2-note-shortcut-hint">Ctrl+Enter to save</span>
                    </div>
                  </div>
                ) : note.content ? (
                  <p className="lisv2-note-body">{note.content}</p>
                ) : (
                  <button
                    type="button"
                    className="lisv2-note-empty-body-btn"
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

      {highlightCount > 0 && onClearAllHighlights && (
        <div className="lisv2-notes-highlights-footer">
          <div className="lisv2-notes-highlights-row">
            <span>Highlights ({highlightCount})</span>
            <button
              type="button"
              className="lisv2-btn lisv2-note-action-btn"
              data-testid="lisv2-clear-highlights-btn"
              onClick={onClearAllHighlights}
            >
              Clear highlights
            </button>
          </div>
          <p className="lisv2-notes-highlights-tip">Select a highlight in the test to remove it.</p>
        </div>
      )}
    </aside>
  );
};
