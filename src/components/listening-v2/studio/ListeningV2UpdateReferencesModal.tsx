import React, { useEffect, useState } from 'react';
import { toast } from '../../modern';
import {
  applyListeningPartReferenceUpdates,
  type ListeningPartReferenceDiscoveryResult,
  type ListeningV2ReferenceUpdateDeps,
  type OutdatedListeningPartReferenceTarget,
  type ReferenceUpdateTargetOutcome,
} from '../../../services/listening-v2/listeningV2ReferenceUpdate.service';

export interface ListeningV2UpdateReferencesModalProps {
  readonly open: boolean;
  readonly discovery: ListeningPartReferenceDiscoveryResult | null;
  readonly onClose: () => void;
  readonly onTrackAction?: (action: string, meta?: Record<string, unknown>) => void;
  readonly deps?: ListeningV2ReferenceUpdateDeps;
}

function targetLabel(target: OutdatedListeningPartReferenceTarget): string {
  switch (target.kind) {
    case 'master': return `${target.title} (Slot Part ${target.slot})`;
    case 'book': return `${target.bookTitle} · ${target.nodeTitle}`;
    case 'course': return target.courseTitle;
    case 'homework': return `${target.title} (${target.totalAssigned} assigned · unstarted)`;
  }
}

function groupBadge(kind: OutdatedListeningPartReferenceTarget['kind']): string {
  switch (kind) {
    case 'master': return 'Listening Test';
    case 'book': return 'Book';
    case 'course': return 'Course';
    case 'homework': return 'Unstarted HW';
  }
}

function UpdateReferencesChecklist({
  discovery, selectedIds, applying, onToggle, onClose, onApply,
}: {
  discovery: ListeningPartReferenceDiscoveryResult;
  selectedIds: ReadonlySet<string>;
  applying: boolean;
  onToggle: (id: string) => void;
  onClose: () => void;
  onApply: () => void;
}) {
  return (
    <>
      <ul style={{ listStyle: 'none', padding: 0, margin: 0, maxHeight: '16rem', overflowY: 'auto', display: 'grid', gap: '0.45rem' }}>
        {discovery.targets.map((target) => (
          <li
            key={target.id}
            style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.5rem 0.7rem', border: '1px solid #e2e8f0', borderRadius: '8px' }}
          >
            <input
              type="checkbox"
              checked={selectedIds.has(target.id)}
              onChange={() => onToggle(target.id)}
              disabled={applying}
              aria-label={targetLabel(target)}
            />
            <span style={{ fontSize: '0.72rem', fontWeight: 600, padding: '0.15rem 0.45rem', borderRadius: '4px', background: '#f1f5f9', color: '#334155' }}>
              {groupBadge(target.kind)}
            </span>
            <span style={{ fontSize: '0.88rem', color: '#0f172a' }}>{targetLabel(target)}</span>
          </li>
        ))}
      </ul>
      <div
        data-testid="lisv2-update-references-exclusions"
        style={{ marginTop: '0.75rem', padding: '0.6rem 0.75rem', borderRadius: '8px', background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: '0.8rem', color: '#475569' }}
      >
        <div style={{ fontWeight: 600, marginBottom: '0.25rem', color: '#334155' }}>Not modified automatically:</div>
        <ul style={{ margin: 0, paddingLeft: '1.1rem', display: 'grid', gap: '0.2rem' }}>
          {discovery.exclusions.startedHomework.map((hw) => (
            <li key={hw.assignmentId}>Started Homework &ldquo;{hw.title}&rdquo; ({hw.startedCount} started — pinned for fairness)</li>
          ))}
          <li>{discovery.exclusions.nonOwnedNote}</li>
          <li>{discovery.exclusions.historicalResultsNote}</li>
        </ul>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '1rem' }}>
        <button type="button" className="lisv2-studio-btn" onClick={onClose} disabled={applying}>Skip for now</button>
        <button
          type="button"
          className="lisv2-studio-btn lisv2-studio-btn-primary"
          disabled={applying || selectedIds.size === 0}
          onClick={onApply}
          data-testid="lisv2-update-references-confirm-btn"
        >
          {applying ? 'Updating…' : `Update ${selectedIds.size} Selected`}
        </button>
      </div>
    </>
  );
}

function UpdateReferencesOutcomes({ outcomes, onClose }: {
  outcomes: readonly ReferenceUpdateTargetOutcome[];
  onClose: () => void;
}) {
  return (
    <>
      <ul data-testid="lisv2-update-references-outcomes" style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: '0.45rem' }}>
        {outcomes.map((item) => (
          <li
            key={item.targetId}
            style={{
              padding: '0.5rem 0.7rem', borderRadius: '8px', border: '1px solid #e2e8f0',
              background: item.status === 'updated' ? '#f0fdf4' : item.status === 'conflicted' ? '#fffbeb' : '#fef2f2',
            }}
          >
            <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>[{item.status.toUpperCase()}] {item.label}</div>
            {item.detail && <div style={{ fontSize: '0.8rem', color: '#475569' }}>{item.detail}</div>}
          </li>
        ))}
      </ul>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1rem' }}>
        <button type="button" className="lisv2-studio-btn lisv2-studio-btn-primary" onClick={onClose}>Done</button>
      </div>
    </>
  );
}

export const ListeningV2UpdateReferencesModal: React.FC<ListeningV2UpdateReferencesModalProps> = ({
  open, discovery, onClose, onTrackAction, deps,
}) => {
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [applying, setApplying] = useState(false);
  const [outcomes, setOutcomes] = useState<readonly ReferenceUpdateTargetOutcome[] | null>(null);

  useEffect(() => {
    if (open && discovery) {
      setSelectedIds(new Set(discovery.targets.map((t) => t.id)));
      setOutcomes(null);
      setApplying(false);
    }
  }, [open, discovery]);

  if (!open || !discovery) return null;

  const toggle = (id: string) => setSelectedIds((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  const handleApply = async () => {
    const chosen = discovery.targets.filter((t) => selectedIds.has(t.id));
    if (chosen.length === 0) return;
    setApplying(true);
    onTrackAction?.('listeningV2UpdateReferencesApply', {
      partMaterialId: discovery.partMaterialId, newVersionId: discovery.newVersionId, selectedCount: chosen.length,
    });
    try {
      const results = await applyListeningPartReferenceUpdates(
        { partMaterialId: discovery.partMaterialId, newVersionId: discovery.newVersionId, newTitle: discovery.newTitle, selectedTargets: chosen },
        deps,
      );
      setOutcomes(results);
      const updated = results.filter((r) => r.status === 'updated').length;
      const conflicted = results.filter((r) => r.status === 'conflicted').length;
      const skipped = results.filter((r) => r.status === 'skipped').length;
      const rebaseCount = results.filter((r) => r.draftRebaseRequired).length;
      if (updated > 0 && conflicted === 0 && skipped === 0) {
        toast.success(
          `Updated ${updated} reference${updated === 1 ? '' : 's'} to v${discovery.newVersionNumber}.`
          + (rebaseCount > 0 ? ` ${rebaseCount} Studio draft(s) preserved for rebase.` : ''),
        );
      } else if (updated > 0) {
        toast.warning(`Updated ${updated}, ${conflicted} conflicted, ${skipped} skipped.`);
      } else {
        toast.error(`No references were updated (${conflicted} conflicted, ${skipped} skipped).`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update references.');
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="lisv2-studio-backdrop" role="presentation" onClick={onClose}>
      <div
        className="lisv2-studio-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Update References to New Listening Part Version"
        data-testid="lisv2-update-references-modal"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: '40rem', width: '100%' }}
      >
        <div className="lisv2-studio-modal-header">
          <h2 style={{ margin: 0, fontSize: '1.05rem' }}>Update References to v{discovery.newVersionNumber}</h2>
          <button type="button" className="lisv2-studio-btn" onClick={onClose} disabled={applying}>Close</button>
        </div>
        <p style={{ margin: '0.5rem 0 0.75rem', fontSize: '0.88rem', color: '#475569' }}>
          &ldquo;{discovery.newTitle}&rdquo; is pinned in {discovery.targets.length} older reference
          {discovery.targets.length === 1 ? '' : 's'} you own. Select which ones to update now.
        </p>
        {!outcomes ? (
          <UpdateReferencesChecklist
            discovery={discovery}
            selectedIds={selectedIds}
            applying={applying}
            onToggle={toggle}
            onClose={onClose}
            onApply={() => { void handleApply(); }}
          />
        ) : (
          <UpdateReferencesOutcomes outcomes={outcomes} onClose={onClose} />
        )}
      </div>
    </div>
  );
};
