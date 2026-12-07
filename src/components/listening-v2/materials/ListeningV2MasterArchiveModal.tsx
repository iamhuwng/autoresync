import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  archiveListeningV2MaterialViaWorker,
  inspectListeningV2MasterParts,
  type ListeningMasterPartInspection,
} from '../../../services/listening-v2/listeningV2ArchiveClient';
import { useFocusTrap } from '../runtime/hooks/useFocusTrap';
import { Button, toast } from '../../modern';

export interface ListeningV2MasterArchiveModalProps {
  readonly open: boolean;
  readonly masterId: string;
  readonly masterTitle: string;
  readonly ownerId: string;
  readonly onArchived: (result: {
    readonly masterId: string;
    readonly archivedDerivedPartIds: readonly string[];
  }) => void;
  readonly onClose: () => void;
}

function MasterArchivePartLists(props: {
  inspection: ListeningMasterPartInspection;
  mode: 'master-only' | 'master-and-derived';
  onModeChange: (next: 'master-only' | 'master-and-derived') => void;
}) {
  const { inspection, mode, onModeChange } = props;
  const derivedCount = inspection.ownedDerivedParts.length;
  const reusedCount = inspection.reusedLibraryParts.length;

  return (
    <div style={{ display: 'grid', gap: '0.75rem', marginBottom: '1rem' }}>
      {derivedCount > 0 && (
        <div style={{ border: '1px solid #e2e8f0', borderRadius: '8px', padding: '0.75rem' }}>
          <div style={{ fontWeight: 600, fontSize: '0.88rem', marginBottom: '0.4rem' }}>
            Owned derived Listening Parts ({derivedCount})
          </div>
          <ul style={{ margin: '0 0 0.6rem', paddingLeft: '1.2rem', fontSize: '0.85rem', color: '#334155' }}>
            {inspection.ownedDerivedParts.map((part) => (
              <li key={part.partMaterialId}>{part.title}</li>
            ))}
          </ul>
          <div style={{ display: 'grid', gap: '0.4rem', fontSize: '0.88rem' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
              <input
                type="radio"
                name="lisv2-master-archive-mode"
                checked={mode === 'master-only'}
                onChange={() => onModeChange('master-only')}
              />
              <span>Archive test only (keep linked derived Parts active)</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
              <input
                type="radio"
                name="lisv2-master-archive-mode"
                checked={mode === 'master-and-derived'}
                onChange={() => onModeChange('master-and-derived')}
              />
              <span>
                Archive test and {derivedCount} linked derived Listening {derivedCount === 1 ? 'Part' : 'Parts'}
              </span>
            </label>
          </div>
        </div>
      )}
      {reusedCount > 0 && (
        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '0.75rem', fontSize: '0.85rem' }}>
          <div style={{ fontWeight: 600, color: '#334155', marginBottom: '0.35rem' }}>
            Kept (reused library {reusedCount === 1 ? 'Part' : 'Parts'})
          </div>
          <ul style={{ margin: 0, paddingLeft: '1.2rem', color: '#475569' }}>
            {inspection.reusedLibraryParts.map((part) => (
              <li key={part.partMaterialId}>
                {part.title} — <em>Kept (reused library Part)</em>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export const ListeningV2MasterArchiveModal: React.FC<ListeningV2MasterArchiveModalProps> = ({
  open,
  masterId,
  masterTitle,
  ownerId,
  onArchived,
  onClose,
}) => {
  const [inspection, setInspection] = useState<ListeningMasterPartInspection | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [mode, setMode] = useState<'master-only' | 'master-and-derived'>('master-only');
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const handleTrapClose = useCallback(() => { if (!submitting) onClose(); }, [submitting, onClose]);

  useFocusTrap({ active: open, containerRef: dialogRef, onClose: handleTrapClose });

  useEffect(() => {
    if (!open || !masterId || !ownerId) {
      setInspection(null);
      setMode('master-only');
      return;
    }
    let active = true;
    setLoading(true);
    setMode('master-only');
    void inspectListeningV2MasterParts(masterId, ownerId)
      .then((result) => { if (active) setInspection(result); })
      .catch(() => { if (active) setInspection({ ownedDerivedParts: [], reusedLibraryParts: [] }); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [open, masterId, ownerId]);

  if (!open) return null;

  const derivedCount = inspection?.ownedDerivedParts.length ?? 0;

  async function handleConfirm() {
    setSubmitting(true);
    try {
      const includeDerivedParts = mode === 'master-and-derived' && derivedCount > 0;
      const result = await archiveListeningV2MaterialViaWorker({
        materialId: masterId,
        includeDerivedParts,
      });
      if (result.archivedDerivedPartIds.length > 0) {
        toast.success(
          `Archived "${masterTitle}". ${result.archivedDerivedPartIds.length} linked derived Listening ${result.archivedDerivedPartIds.length === 1 ? 'Part was' : 'Parts were'} also archived.`,
        );
      } else if (derivedCount > 0) {
        toast.success(`Archived "${masterTitle}". Linked Listening Parts were kept.`);
      } else {
        toast.success(`Archived "${masterTitle}".`);
      }
      onArchived({ masterId, archivedDerivedPartIds: result.archivedDerivedPartIds });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Could not archive "${masterTitle}".`);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="lisv2-studio-backdrop"
      role="presentation"
      onClick={submitting ? undefined : onClose}
      style={{
        position: 'fixed', inset: 0, zIndex: 1200, background: 'rgba(15, 23, 42, 0.5)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem',
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={`Archive ${masterTitle}`}
        data-testid="listening-v2-master-archive-modal"
        onClick={(e) => e.stopPropagation()}
        style={{
          background: '#fff', borderRadius: '10px', padding: '1.25rem',
          maxWidth: '34rem', width: '100%', boxShadow: '0 20px 40px rgba(15,23,42,0.2)',
        }}
      >
        <h3 style={{ margin: '0 0 0.5rem', fontSize: '1.1rem', color: '#0f172a' }}>Archive Listening Test</h3>
        <p style={{ margin: '0 0 0.75rem', fontSize: '0.9rem', color: '#334155' }}>
          Archiving <strong>{masterTitle}</strong> removes it from My Content and Public Library. Existing student assignments and saved results remain intact.
        </p>
        {loading && <p role="status" style={{ fontSize: '0.85rem', color: '#475569' }}>Inspecting linked Listening Parts…</p>}
        {!loading && inspection && <MasterArchivePartLists inspection={inspection} mode={mode} onModeChange={setMode} />}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
          <Button variant="secondary" disabled={submitting} onClick={onClose}>Cancel</Button>
          <Button variant="danger" disabled={submitting || loading} onClick={() => { void handleConfirm(); }}>
            {submitting
              ? 'Archiving…'
              : mode === 'master-and-derived' && derivedCount > 0
                ? `Archive test and ${derivedCount} ${derivedCount === 1 ? 'Part' : 'Parts'}`
                : 'Archive test only'}
          </Button>
        </div>
      </div>
    </div>
  );
};
