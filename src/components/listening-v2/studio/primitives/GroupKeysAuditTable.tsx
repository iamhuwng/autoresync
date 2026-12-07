import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { BlankPillTone } from './BlankPillContext';
import './primitives.css';

export interface GroupKeyAuditRow {
  readonly interactionId: string;
  readonly questionLabel: string;
  readonly sortOrder: number;
  readonly contextLabel: string;
  readonly answerText: string;
  readonly status: BlankPillTone;
  readonly statusDetail?: string;
}

export interface GroupKeysAuditTableProps {
  readonly rows: readonly GroupKeyAuditRow[];
  readonly defaultOpen?: boolean;
  readonly disabled?: boolean;
  readonly onCommitAnswer: (interactionId: string, nextAnswerText: string) => void;
  readonly onSelectBlank?: (interactionId: string, anchorEl?: HTMLElement) => void;
}

const STATUS_LABELS: Record<BlankPillTone, string> = {
  ok: 'OK',
  'missing-key': 'Missing key',
  'word-limit': 'Word limit',
  'reuse-conflict': 'Reuse conflict',
};

export const GroupKeysAuditTable: React.FC<GroupKeysAuditTableProps> = ({
  rows,
  defaultOpen = false,
  disabled = false,
  onCommitAnswer,
  onSelectBlank,
}) => {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftValue, setDraftValue] = useState('');
  const [frozenOrder, setFrozenOrder] = useState<readonly string[] | null>(null);
  const activeEditIdRef = useRef<string | null>(null);
  const initialValueRef = useRef<string>('');
  const isDirtyRef = useRef<boolean>(false);

  const sortedRows = useMemo(
    () => [...rows].sort((a, b) => a.sortOrder - b.sortOrder),
    [rows],
  );

  // If the actively focused row's answerText changes externally (e.g. Undo / Import),
  // reset any stale draft and keep the cell synced with the new canonical value.
  const activeRowAnswer = useMemo(
    () => (editingId ? rows.find((r) => r.interactionId === editingId)?.answerText : undefined),
    [editingId, rows],
  );

  useEffect(() => {
    if (!editingId) return;
    if (disabled || activeRowAnswer === undefined) {
      activeEditIdRef.current = null;
      isDirtyRef.current = false;
      setEditingId(null);
      setFrozenOrder(null);
      return;
    }
    if (activeRowAnswer !== initialValueRef.current) {
      initialValueRef.current = activeRowAnswer;
      isDirtyRef.current = false;
      setDraftValue(activeRowAnswer);
    }
  }, [editingId, activeRowAnswer, disabled]);

  const displayedRows = useMemo(() => {
    if (!frozenOrder) return sortedRows;
    const byId = new Map(rows.map((r) => [r.interactionId, r]));
    const ordered: GroupKeyAuditRow[] = [];
    for (const id of frozenOrder) {
      const match = byId.get(id);
      if (match) {
        ordered.push(match);
        byId.delete(id);
      }
    }
    for (const remaining of sortedRows) {
      if (byId.has(remaining.interactionId)) {
        ordered.push(remaining);
      }
    }
    return ordered;
  }, [frozenOrder, rows, sortedRows]);

  const issueCount = useMemo(
    () => rows.filter((r) => r.status !== 'ok').length,
    [rows],
  );

  const beginEdit = (row: GroupKeyAuditRow) => {
    activeEditIdRef.current = row.interactionId;
    initialValueRef.current = row.answerText;
    isDirtyRef.current = false;
    setEditingId(row.interactionId);
    setDraftValue(row.answerText);
    setFrozenOrder(sortedRows.map((r) => r.interactionId));
  };

  const commitEdit = (interactionId: string) => {
    if (activeEditIdRef.current !== interactionId) return;
    const shouldCommit = isDirtyRef.current && draftValue !== initialValueRef.current;
    const nextValue = draftValue;
    activeEditIdRef.current = null;
    isDirtyRef.current = false;
    setEditingId(null);
    setFrozenOrder(null);
    if (shouldCommit && !disabled) {
      onCommitAnswer(interactionId, nextValue);
    }
  };

  const cancelEdit = () => {
    activeEditIdRef.current = null;
    isDirtyRef.current = false;
    setEditingId(null);
    setFrozenOrder(null);
  };

  return (
    <section className="lisv2-prim-panel lisv2-keys-audit" aria-label="Answer keys audit">
      <button
        type="button"
        className="lisv2-prim-collapse-toggle"
        aria-expanded={isOpen}
        disabled={disabled}
        onClick={() => setIsOpen((prev) => !prev)}
      >
        <span className="lisv2-prim-panel-title">Keys ({rows.length})</span>
        <span className="lisv2-prim-collapse-meta">
          {issueCount > 0 ? `${issueCount} need review` : 'All keyed'} · {isOpen ? 'Hide' : 'Show'}
        </span>
      </button>

      {isOpen && (
        <div className="lisv2-prim-audit-wrap">
          {displayedRows.length === 0 ? (
            <p className="lisv2-prim-hint">No blanks in this group yet.</p>
          ) : (
            <table className="lisv2-prim-audit-table">
              <thead>
                <tr>
                  <th scope="col">Q#</th>
                  <th scope="col">Context</th>
                  <th scope="col">Answer Key</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {displayedRows.map((row) => {
                  const isEditing = editingId === row.interactionId;
                  return (
                    <tr key={row.interactionId} data-interaction-id={row.interactionId}>
                      <td>
                        {onSelectBlank ? (
                          <button
                            type="button"
                            className="lisv2-prim-q-link"
                            data-interaction-id={row.interactionId}
                            aria-haspopup="dialog"
                            disabled={disabled}
                            onClick={(e) => onSelectBlank(row.interactionId, e.currentTarget)}
                          >
                            Q{row.questionLabel}
                          </button>
                        ) : (
                          <span className="lisv2-prim-q-label">Q{row.questionLabel}</span>
                        )}
                      </td>
                      <td className="lisv2-prim-audit-context" title={row.contextLabel}>
                        {row.contextLabel || '—'}
                      </td>
                      <td>
                        <input
                          type="text"
                          className="lisv2-prim-input"
                          aria-label={`Q${row.questionLabel} answer key`}
                          disabled={disabled}
                          value={isEditing ? draftValue : row.answerText}
                          onFocus={() => beginEdit(row)}
                          onChange={(e) => {
                            if (activeEditIdRef.current !== row.interactionId) {
                              beginEdit(row);
                            }
                            isDirtyRef.current = true;
                            setDraftValue(e.target.value);
                          }}
                          onBlur={() => commitEdit(row.interactionId)}
                          onKeyDown={(e) => {
                            if (e.nativeEvent.isComposing) return;
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              commitEdit(row.interactionId);
                              e.currentTarget.blur();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              cancelEdit();
                              e.currentTarget.blur();
                            }
                          }}
                        />
                      </td>
                      <td>
                        <span
                          className="lisv2-prim-status-badge"
                          data-tone={row.status}
                          title={row.statusDetail}
                        >
                          {STATUS_LABELS[row.status]}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
};
