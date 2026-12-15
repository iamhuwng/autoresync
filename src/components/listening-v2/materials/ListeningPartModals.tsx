import React, { useEffect, useState } from 'react';
import {
  findListeningV2PartWhereUsed,
  type ListeningPartWhereUsedSummary,
} from '../../../services/listening-v2/listeningV2ArchiveClient';
import { NativeDialog } from '../../assignment/NativeDialog';
import '../../teacher-ui/TeacherConfirmDialog.css';
import './ListeningPartsPanel.css';
import MaterialSelectionToolbar from '../../modern/MaterialSelectionToolbar';

export function ListeningPartsBulkToolbar(props: {
  selectedCount: number;
  selectedRowsCount: number;
  assignableCount: number;
  ownedActiveCount: number;
  creatingFullTest: boolean;
  onAssign: () => void;
  onCreateFullTest: () => void;
  onArchive: () => void;
  onClear: () => void;
}) {
  const {
    selectedCount, selectedRowsCount, assignableCount, ownedActiveCount,
    creatingFullTest, onAssign, onCreateFullTest, onArchive, onClear,
  } = props;
  const canCreateFullTest = selectedRowsCount >= 2 && selectedRowsCount <= 4 && assignableCount === selectedRowsCount;
  return (
    <MaterialSelectionToolbar
      selectedCount={selectedCount}
      itemLabel={selectedCount === 1 ? 'Listening Part' : 'Listening Parts'}
      onClear={onClear}
      actions={[
        {
          key: 'assign-selected-parts',
          label: 'Assign selected',
          variant: 'primary',
          iconKind: 'assign',
          disabled: assignableCount !== selectedRowsCount,
          disabledReason: 'All selected Parts must have a published student-safe version.',
          onClick: onAssign,
        },
        {
          key: 'create-full-test-from-parts',
          label: creatingFullTest ? 'Creating…' : 'Create Full Test from selected',
          variant: 'secondary',
          iconKind: 'create',
          disabled: !canCreateFullTest || creatingFullTest,
          disabledReason: 'Select 2 to 4 active, published Listening Parts.',
          onClick: onCreateFullTest,
        },
        ...(ownedActiveCount > 0 ? [{
          key: 'archive-selected-parts',
          label: 'Archive selected',
          variant: 'danger',
          iconKind: 'archive',
          disabled: ownedActiveCount !== selectedRowsCount,
          disabledReason: 'Only owned active Listening Parts can be archived.',
          onClick: onArchive,
        }] : []),
      ]}
    />
  );
}

export interface ListeningPartArchiveTarget {
  readonly materialId: string;
  readonly title: string;
}

export interface ListeningPartArchiveModalProps {
  readonly open: boolean;
  readonly targets: readonly ListeningPartArchiveTarget[];
  readonly ownerId: string;
  readonly submitting: boolean;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}

function mergeWhereUsed(results: readonly ListeningPartWhereUsedSummary[]): ListeningPartWhereUsedSummary {
  const masters = new Map<string, { id: string; title: string }>();
  const books = new Map<string, { id: string; title: string }>();
  const courses = new Map<string, { id: string; title: string }>();
  for (const item of results) {
    item.masters.forEach((m) => masters.set(m.id, m));
    item.books.forEach((b) => books.set(b.id, b));
    item.courses.forEach((c) => courses.set(c.id, c));
  }
  return {
    masters: [...masters.values()],
    books: [...books.values()],
    courses: [...courses.values()],
    totalCount: masters.size + books.size + courses.size,
  };
}

export const ListeningPartArchiveModal: React.FC<ListeningPartArchiveModalProps> = ({
  open,
  targets,
  ownerId,
  submitting,
  onConfirm,
  onClose,
}) => {
  const [usage, setUsage] = useState<ListeningPartWhereUsedSummary | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [lookupNonce, setLookupNonce] = useState(0);
  const targetIdsKey = JSON.stringify(targets.map((t) => t.materialId));

  useEffect(() => {
    if (!open || !ownerId) {
      setUsage(null);
      setLookupError(null);
      setAcknowledged(false);
      return;
    }
    let active = true;
    setLoading(true);
    setLookupError(null);
    setAcknowledged(false);
    const ids: string[] = JSON.parse(targetIdsKey);
    void Promise.all(ids.map((id) => findListeningV2PartWhereUsed(id, ownerId)))
      .then((results) => { if (active) setUsage(mergeWhereUsed(results)); })
      .catch(() => {
        if (active) {
          setUsage(null);
          setLookupError('Could not verify where these Listening Parts are used. Retry or acknowledge before archiving.');
        }
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [open, targetIdsKey, ownerId, lookupNonce]);

  if (!open || targets.length === 0) return null;

  const isBulk = targets.length > 1;
  const headingLabel = isBulk ? `Archive ${targets.length} Listening Parts` : `Archive ${targets[0].title}`;
  const requiresAck = Boolean(lookupError || (usage && usage.totalCount > 0));
  const confirmDisabled = !ownerId || (!usage && !lookupError) || submitting || loading || (requiresAck && !acknowledged);

  return (
    <NativeDialog opened={open} onClose={onClose} title={headingLabel} size="md" busy={submitting} className="teacher-modal-dialog teacher-listening-dialog">
      <div className="listening-part-dialog">
        <p>
          {isBulk
            ? `Archive ${targets.length} selected Listening Parts? They will move to your Archive and can no longer be added to new assignments, Books, Courses, or Full Tests. Existing pinned versions remain playable.`
            : <>Archive <strong>{targets[0].title}</strong>? It will move to your Archive and can no longer be added to new assignments, Books, Courses, or Full Tests. Existing pinned versions remain playable.</>}
        </p>

        {loading && (
          <p role="status">
            Checking where {isBulk ? 'these Listening Parts are' : 'this Listening Part is'} used…
          </p>
        )}

        {!loading && lookupError && (
          <div role="alert">
            <p>{lookupError}</p>
            <button type="button" className="teacher-confirm-dialog__btn" onClick={() => setLookupNonce((n) => n + 1)}>Retry check</button>
            <label>
              <input disabled={submitting} type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} />
              <span>I understand usage could not be verified and want to archive anyway.</span>
            </label>
          </div>
        )}

        {!loading && !lookupError && usage && usage.totalCount > 0 && (
          <div className="listening-part-usage">
            <strong>Used in {usage.totalCount} owned {usage.totalCount === 1 ? 'material' : 'materials'}:</strong>
            <ul>
              {usage.masters.length > 0 && <li>Listening Full Tests ({usage.masters.length}): {usage.masters.map((m) => m.title).join(', ')}</li>}
              {usage.books.length > 0 && <li>Books ({usage.books.length}): {usage.books.map((b) => b.title).join(', ')}</li>}
              {usage.courses.length > 0 && <li>Courses ({usage.courses.length}): {usage.courses.map((c) => c.title).join(', ')}</li>}
            </ul>
            <label>
              <input disabled={submitting} type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} />
              <span>I understand {isBulk ? 'these Parts are' : 'this Part is'} used elsewhere and want to archive {isBulk ? 'them' : 'it'}.</span>
            </label>
          </div>
        )}

        {!loading && !lookupError && usage && usage.totalCount === 0 && (
          <p>
            Not currently referenced by any of your active Listening Tests, Books, or Courses.
          </p>
        )}

        <div className="listening-part-dialog__actions">
          <button type="button" className="teacher-confirm-dialog__btn" disabled={submitting} onClick={onClose}>Cancel</button>
          <button type="button" className="teacher-confirm-dialog__btn is-danger" disabled={confirmDisabled} onClick={onConfirm}>
            {submitting ? 'Archiving…' : isBulk ? `Archive ${targets.length} Parts` : 'Archive Part'}
          </button>
        </div>
      </div>
    </NativeDialog>
  );
};

export interface ListeningPartRestoreModalProps {
  readonly open: boolean;
  readonly title: string;
  readonly defaultVisibility?: 'private' | 'public';
  readonly submitting: boolean;
  readonly onConfirm: (visibility: 'private' | 'public') => void;
  readonly onClose: () => void;
}

export const ListeningPartRestoreModal: React.FC<ListeningPartRestoreModalProps> = ({
  open,
  title,
  defaultVisibility = 'private',
  submitting,
  onConfirm,
  onClose,
}) => {
  const [visibility, setVisibility] = useState<'private' | 'public'>(defaultVisibility);
  useEffect(() => {
    if (open) setVisibility(defaultVisibility);
  }, [open, defaultVisibility]);

  if (!open) return null;

  return (
    <NativeDialog opened={open} onClose={onClose} title="Restore Listening Part" size="sm" busy={submitting} className="teacher-modal-dialog teacher-listening-dialog">
      <div className="listening-part-dialog">
        <p>
          Choose visibility for <strong>{title}</strong> when restored to your Listening Parts library:
        </p>
        <div>
          <label>
            <input disabled={submitting} type="radio" name="restore-visibility" checked={visibility === 'private'} onChange={() => setVisibility('private')} />
            <span><strong>Private</strong> ? Visible only to you in My Parts</span>
          </label>
          <label>
            <input disabled={submitting} type="radio" name="restore-visibility" checked={visibility === 'public'} onChange={() => setVisibility('public')} />
            <span><strong>Public</strong> ? Visible to all teachers in Public Parts</span>
          </label>
        </div>
        <div className="listening-part-dialog__actions">
          <button type="button" className="teacher-confirm-dialog__btn" disabled={submitting} onClick={onClose}>Cancel</button>
          <button type="button" className="teacher-confirm-dialog__btn is-primary" disabled={submitting} onClick={() => onConfirm(visibility)}>
            {submitting ? 'Restoring…' : `Restore as ${visibility === 'public' ? 'Public' : 'Private'}`}
          </button>
        </div>
      </div>
    </NativeDialog>
  );
};
