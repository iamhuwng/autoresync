import React from 'react';
import type { ListeningV2Note } from './listeningV2Runtime.types';

export interface ListeningV2NotesDrawerProps {
  readonly open: boolean;
  readonly notes: readonly ListeningV2Note[];
  readonly noteDraft: string;
  readonly onNoteDraftChange: (value: string) => void;
  readonly onAddNote: () => void;
  readonly onDeleteNote: (noteId: string) => void;
  readonly onClose: () => void;
}

export const ListeningV2NotesDrawer: React.FC<ListeningV2NotesDrawerProps> = ({
  open,
  notes,
  noteDraft,
  onNoteDraftChange,
  onAddNote,
  onDeleteNote,
  onClose,
}) => {
  if (!open) return null;

  return (
    <aside className="lisv2-notes-drawer" data-testid="lisv2-notes-drawer" aria-label="Candidate notes">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong>Notes ({notes.length})</strong>
        <button type="button" className="lisv2-btn" onClick={onClose}>
          Close
        </button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
        <textarea
          rows={3}
          aria-label="New note"
          placeholder="Write a note for this part..."
          value={noteDraft}
          onChange={(e) => onNoteDraftChange(e.target.value)}
          style={{
            width: '100%',
            padding: '0.5rem',
            borderRadius: '0.375rem',
            border: '1px solid var(--lisv2-border-strong)',
            background: 'var(--lisv2-surface)',
            color: 'var(--lisv2-fg)',
            font: 'inherit',
          }}
        />
        <button
          type="button"
          className="lisv2-btn lisv2-btn-primary"
          disabled={!noteDraft.trim()}
          onClick={onAddNote}
        >
          Add note
        </button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
        {notes.length === 0 ? (
          <p style={{ color: 'var(--lisv2-muted)', fontSize: '0.875rem', margin: 0 }}>
            No notes yet. Highlight text or add a note above.
          </p>
        ) : (
          notes.map((note) => (
            <div
              key={note.id}
              style={{
                padding: '0.625rem',
                border: '1px solid var(--lisv2-border)',
                borderRadius: '0.375rem',
                background: 'var(--lisv2-surface)',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: '0.75rem',
                  color: 'var(--lisv2-muted)',
                  marginBottom: '0.25rem',
                }}
              >
                <span>Part {note.partNumber}</span>
                <button
                  type="button"
                  className="lisv2-btn"
                  style={{ minHeight: '28px', padding: '0.125rem 0.5rem', fontSize: '0.75rem' }}
                  aria-label={note.quote ? `Delete note ${note.quote}` : 'Delete note'}
                  onClick={() => onDeleteNote(note.id)}
                >
                  Delete
                </button>
              </div>
              {note.quote && <blockquote className="lisv2-note-quote">“{note.quote}”</blockquote>}
              {note.content && <p style={{ margin: 0, fontSize: '0.875rem' }}>{note.content}</p>}
            </div>
          ))
        )}
      </div>
    </aside>
  );
};
