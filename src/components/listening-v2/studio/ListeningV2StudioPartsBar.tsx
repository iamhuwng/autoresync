import React, { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from '../../modern';
import type { ListeningV2Document, ListeningV2PartLibraryPin, ListeningV2PartNumber } from '../../../types/listeningV2.types';
import type { DerivedListeningV2Numbering } from '../../../services/listening-v2/listeningV2Numbering.service';
import type { ListeningV2PartRef } from '../../../services/listening-v2/listeningV2PartPackages.service';
import {
  clearListeningV2PartSlot,
  insertLibraryPartIntoSlot,
  swapListeningV2PartSlots,
} from '../../../services/listening-v2/listeningV2PartAssembly.service';
import {
  diagnoseListeningV2StudioSlots,
  type ListeningV2SlotDiagnostic,
} from '../../../services/listening-v2/listeningV2SlotDiagnostics.service';
import { restoreListeningV2PartViaWorker } from '../../../services/listening-v2/listeningV2ArchiveClient';
import { countPopulatedListeningV2Parts } from '../../../services/listening-v2/listeningV2PublishHelpers';
import { getListeningV2PublishedVersion } from '../../../services/listening-v2/listeningV2Repository.service';
import { ListeningV2PartLibraryModal } from './ListeningV2PartLibraryModal';
import { ListeningV2PartSlotToolbar } from './ListeningV2PartSlotToolbar';
import type { ListeningV2PatchDocumentFn } from './listeningV2Studio.types';
import type { SaveDocumentNowOptions } from './useListeningV2DraftSaveQueue';

interface ListeningV2StudioPartsBarProps {
  readonly scopeMode: 'full-test' | 'part';
  readonly ownerId?: string;
  readonly doc: ListeningV2Document;
  readonly numbering: DerivedListeningV2Numbering;
  readonly activePartNumber: ListeningV2PartNumber;
  readonly initialPartRefs?: readonly ListeningV2PartRef[];
  readonly editingLocked?: boolean;
  readonly onSelectPart: (partNumber: ListeningV2PartNumber) => void;
  readonly onPatchDocument: ListeningV2PatchDocumentFn;
  readonly onSaveDocumentNow?: (nextDoc?: ListeningV2Document, options?: SaveDocumentNowOptions) => Promise<number | null>;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
}

function PartTabButton({ part, count, active, hasUpdate, onSelect }: {
  part: ListeningV2Document['parts'][number];
  count: number;
  active: boolean;
  hasUpdate: boolean;
  onSelect: () => void;
}) {
  const hasAudio = Boolean(
    part.audio?.audioUrl?.trim() || part.audio?.assetId?.trim() || part.audio?.externalAudio?.assetId?.trim(),
  );
  return (
    <button
      type="button"
      role="tab"
      id={`lisv2-part-tab-${part.partNumber}`}
      aria-controls="lisv2-studio-part-panel"
      aria-selected={active}
      tabIndex={active ? 0 : -1}
      className="lisv2-soft-seg-btn lisv2-studio-part-tab"
      data-testid={`lisv2-studio-part-tab-${part.partNumber}`}
      data-active={String(active)}
      onClick={onSelect}
    >
      <span>Part {part.partNumber}</span>
      <span className="lisv2-part-count">· {count}</span>
      <span
        className={hasAudio ? 'lisv2-part-dot lisv2-studio-audio-dot' : 'lisv2-part-dot is-miss'}
        title={hasAudio ? 'Audio attached' : 'No audio attached'}
      />
      {hasUpdate && <span className="lisv2-part-update-flag" title="Part slot needs attention">!</span>}
    </button>
  );
}

function useSlotDiagnostics(input: {
  scopeMode: 'full-test' | 'part';
  ownerId?: string;
  doc: ListeningV2Document;
  initialPartRefs?: readonly ListeningV2PartRef[];
}) {
  const { scopeMode, ownerId, doc, initialPartRefs } = input;
  const [diagnostics, setDiagnostics] = useState<readonly ListeningV2SlotDiagnostic[]>([]);
  const pinCheckRef = useRef({ doc, initialPartRefs });
  pinCheckRef.current = { doc, initialPartRefs };

  const pinSignature = useMemo(() => {
    const partPins = doc.parts
      .map((part) => (part.libraryPin ? `${part.partNumber}:${part.libraryPin.partMaterialId}:${part.libraryPin.versionId}` : ''))
      .filter(Boolean);
    const refPins = (initialPartRefs ?? []).map((entry) => `${entry.slot}:${entry.partMaterialId}:${entry.versionId}`);
    return partPins.length || refPins.length ? `${partPins.join('|')}#${refPins.join('|')}` : '';
  }, [doc.parts, initialPartRefs]);

  useEffect(() => {
    if (scopeMode !== 'full-test' || !pinSignature || !ownerId) return;
    let active = true;
    const { doc: currentDoc, initialPartRefs: currentRefs } = pinCheckRef.current;
    void diagnoseListeningV2StudioSlots({ doc: currentDoc, ownerId, initialPartRefs: currentRefs }).then((res) => {
      if (active) setDiagnostics(res);
    });
    return () => { active = false; };
  }, [scopeMode, pinSignature, ownerId]);

  return { diagnostics, setDiagnostics };
}

function slotStillMatchesDiagnostic(
  doc: ListeningV2Document,
  diagnostic: ListeningV2SlotDiagnostic,
  initialPartRefs?: readonly ListeningV2PartRef[],
): boolean {
  const slot = doc.parts[diagnostic.slot - 1];
  if (!slot) return false;
  if (slot.libraryPin) {
    return slot.libraryPin.partMaterialId === diagnostic.partMaterialId && slot.libraryPin.versionId === diagnostic.pinnedVersionId;
  }
  return slot.taskGroupIds.length > 0 && Boolean(
    initialPartRefs?.some((r) => r.slot === diagnostic.slot && r.partMaterialId === diagnostic.partMaterialId && r.versionId === diagnostic.pinnedVersionId),
  );
}

export const ListeningV2StudioPartsBar: React.FC<ListeningV2StudioPartsBarProps> = ({
  scopeMode, ownerId, doc, numbering, activePartNumber, initialPartRefs,
  editingLocked = false, onSelectPart, onPatchDocument, onSaveDocumentNow, onTrackAction,
}) => {
  const [showLibrary, setShowLibrary] = useState(false);
  const [dismissedSlots, setDismissedSlots] = useState<ReadonlySet<ListeningV2PartNumber>>(new Set());
  const [upgrading, setUpgrading] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const { diagnostics, setDiagnostics } = useSlotDiagnostics({ scopeMode, ownerId, doc, initialPartRefs });

  const latestDocRef = useRef(doc);
  latestDocRef.current = doc;
  const activeDiagnostic = diagnostics.find((item) => item.slot === activePartNumber);
  const populatedPartCount = useMemo(() => countPopulatedListeningV2Parts(doc), [doc]);
  const activePart = doc.parts.find((item) => item.partNumber === activePartNumber) ?? doc.parts[0];
  const activePartHasContent = Boolean(activePart && (activePart.taskGroupIds.length > 0 || activePart.audio || activePart.libraryPin));
  const assemblyBadgeLabel = populatedPartCount === 4 ? 'IELTS Full Listening Test (4 Parts)'
    : populatedPartCount >= 2 ? `Listening Test (${populatedPartCount} Parts)`
      : populatedPartCount === 1 ? 'Listening Part (1 Part)' : 'Empty Draft';

  const handleInsertFromLibrary = async (partDoc: ListeningV2Document, pin: ListeningV2PartLibraryPin) => {
    const applied = onPatchDocument(
      (current) => insertLibraryPartIntoSlot(current, activePartNumber, partDoc, pin),
      { barrier: true, label: `Inserted Part ${activePartNumber} from Library` },
    );
    if (applied === false) return;
    if (onSaveDocumentNow) {
      const committedRev = await onSaveDocumentNow(undefined, {
        silent: true,
        syncingAudioSlot: activePartNumber,
        totalQuestions: numbering.totalQuestions,
        source: 'system',
      });
      if (committedRev === null) return;
    }
    onTrackAction?.('listeningV2StudioInsertLibraryPart', { slot: activePartNumber, partMaterialId: pin.partMaterialId, versionId: pin.versionId });
    toast.success(`Inserted "${partDoc.parts[0]?.title || partDoc.title}" into Part ${activePartNumber}.`);
  };

  const handleUpgradeSlot = async (diagnostic: ListeningV2SlotDiagnostic) => {
    if (!diagnostic.latestVersionId) return;
    setUpgrading(true);
    try {
      const latest = await getListeningV2PublishedVersion(diagnostic.latestVersionId);
      if (!latest) throw new Error('Latest Listening Part version could not be loaded.');
      if (!slotStillMatchesDiagnostic(latestDocRef.current, diagnostic, initialPartRefs)) {
        toast.info(`Part ${diagnostic.slot} changed while loading; update skipped.`);
        return;
      }
      const pin = { partMaterialId: diagnostic.partMaterialId, versionId: latest.versionId, versionNumber: latest.versionNumber };
      const applied = onPatchDocument(
        (current) => insertLibraryPartIntoSlot(current, diagnostic.slot, latest.document, pin),
        { barrier: true, label: `Updated Part ${diagnostic.slot} to v${latest.versionNumber}` },
      );
      if (applied === false) return;
      if (onSaveDocumentNow) {
        const committedRev = await onSaveDocumentNow(undefined, {
          silent: true,
          syncingAudioSlot: diagnostic.slot,
          totalQuestions: numbering.totalQuestions,
          source: 'system',
        });
        if (committedRev === null) return;
      }
      onTrackAction?.('listeningV2StudioUpgradeLibraryPart', { slot: diagnostic.slot, partMaterialId: diagnostic.partMaterialId, versionId: latest.versionId });
      setDiagnostics((prev) => prev.filter((item) => item.slot !== diagnostic.slot));
      toast.success(`Updated Part ${diagnostic.slot} to v${latest.versionNumber}.`);
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Could not update Listening Part version.'); }
    finally { setUpgrading(false); }
  };

  const handleRestorePart = async (diagnostic: ListeningV2SlotDiagnostic) => {
    setRestoring(true);
    try {
      await restoreListeningV2PartViaWorker({ materialId: diagnostic.partMaterialId, visibility: 'private' });
      onTrackAction?.('listeningV2StudioRestorePart', { slot: diagnostic.slot, partMaterialId: diagnostic.partMaterialId });
      setDiagnostics((prev) => prev.filter((item) => item.slot !== diagnostic.slot));
      toast.success(`Restored "${diagnostic.title}" to My Parts (Private).`);
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Could not restore Listening Part.'); }
    finally { setRestoring(false); }
  };

  const handleDetachPin = () => {
    const applied = onPatchDocument(
      (current) => ({
        ...current,
        parts: current.parts.map((part) => {
          if (part.partNumber !== activePartNumber || !part.libraryPin) return part;
          const { libraryPin: _removed, ...rest } = part;
          return rest;
        }) as unknown as ListeningV2Document['parts'],
      }),
      { barrier: true, label: `Detached Part ${activePartNumber} from Library pin` },
    );
    if (applied === false) return;
    onTrackAction?.('listeningV2StudioDetachLibraryPin', { slot: activePartNumber });
    toast.info(`Detached Part ${activePartNumber} from Library pin.`);
  };

  return (
    <>
      <div className="lisv2-sheet-nav">
        <div className="lisv2-sheet-nav-left">
          {scopeMode === 'part' ? (
            <div className="lisv2-studio-part-tabs" data-testid="lisv2-studio-part-only-scope">
              <span className="lisv2-sheet-scope-meta">
                Listening Part · {numbering.totalQuestions} question{numbering.totalQuestions === 1 ? '' : 's'} (1–{numbering.totalQuestions})
              </span>
            </div>
          ) : (
            <div className="lisv2-sheet-nav-cluster">
              <div
                className="lisv2-soft-seg"
                role="tablist"
                aria-label="Listening parts"
                onKeyDown={(event) => {
                  const index = activePartNumber - 1;
                  const total = doc.parts.length;
                  const destinations: Record<string, number> = {
                    ArrowLeft: (index + total - 1) % total,
                    ArrowRight: (index + 1) % total,
                    Home: 0,
                    End: total - 1,
                  };
                  const nextPart = doc.parts[destinations[event.key]];
                  if (!nextPart) return;
                  event.preventDefault();
                  onSelectPart(nextPart.partNumber);
                  event.currentTarget.querySelector<HTMLButtonElement>(`#lisv2-part-tab-${nextPart.partNumber}`)?.focus();
                }}
              >
                {doc.parts.map((part) => (
                  <PartTabButton
                    key={part.partId}
                    part={part}
                    count={numbering.byPartId[part.partId]?.count ?? 0}
                    active={part.partNumber === activePartNumber}
                    hasUpdate={diagnostics.some((n) => n.slot === part.partNumber && !dismissedSlots.has(part.partNumber))}
                    onSelect={() => onSelectPart(part.partNumber)}
                  />
                ))}
              </div>
              <span className="lisv2-sheet-assembly-label" data-testid="lisv2-studio-assembly-label">
                {assemblyBadgeLabel}
              </span>
            </div>
          )}
        </div>

        <div className="lisv2-sheet-nav-right">
          {activePart && (
            <input
              key={activePart.partId}
              id={`lisv2-part-title-${activePart.partNumber}`}
              type="text"
              aria-label={scopeMode === 'part' ? 'Part Subtitle (optional)' : 'Part Title'}
              className="lisv2-part-subtitle-input"
              placeholder={scopeMode === 'part' ? 'Part subtitle…' : `Part ${activePart.partNumber} title…`}
              value={activePart.title}
              disabled={editingLocked}
              onChange={(e) => {
                const val = e.target.value;
                onPatchDocument(
                  (current) => ({
                    ...current,
                    parts: current.parts.map((part) =>
                      part.partNumber === activePart.partNumber ? { ...part, title: val } : part,
                    ) as unknown as ListeningV2Document['parts'],
                  }),
                  { label: 'Edited part title', coalesceKey: `part:${activePart.partId}:title` },
                );
              }}
            />
          )}

          {scopeMode === 'full-test' && ownerId && (
            <div className="lisv2-sheet-slot-actions">
              <button
                type="button"
                className="lisv2-soft-btn is-xs"
                disabled={editingLocked}
                onClick={() => setShowLibrary(true)}
                data-testid="lisv2-insert-library-part-btn"
              >
                Library
              </button>
              <select
                aria-label="Move Part to another slot"
                className="lisv2-soft-select"
                value=""
                disabled={editingLocked}
                data-testid="lisv2-swap-part-slot-select"
                onChange={(e) => {
                  const targetSlot = Number(e.target.value) as ListeningV2PartNumber;
                  if (targetSlot >= 1 && targetSlot <= 4 && targetSlot !== activePartNumber) {
                    onPatchDocument(
                      (current) => swapListeningV2PartSlots(current, activePartNumber, targetSlot),
                      { label: `Swapped Part ${activePartNumber} and Part ${targetSlot}` },
                    );
                    onSelectPart(targetSlot);
                    onTrackAction?.('listeningV2StudioSwapPartSlot', { fromSlot: activePartNumber, toSlot: targetSlot });
                    toast.info(`Swapped Part ${activePartNumber} and Part ${targetSlot}.`);
                  }
                }}
              >
                <option value="">Move to…</option>
                {([1, 2, 3, 4] as const)
                  .filter((slot) => slot !== activePartNumber)
                  .map((slot) => (
                    <option key={slot} value={slot}>
                      Move to Part {slot} (swap)
                    </option>
                  ))}
              </select>
              <button
                type="button"
                className="lisv2-soft-btn is-xs"
                disabled={!activePartHasContent || editingLocked}
                onClick={() => {
                  onPatchDocument(
                    (current) => clearListeningV2PartSlot(current, activePartNumber),
                    { label: `Cleared Part ${activePartNumber} slot` },
                  );
                  onTrackAction?.('listeningV2StudioClearPartSlot', { slot: activePartNumber });
                  toast.info(`Cleared Part ${activePartNumber} slot.`);
                }}
                data-testid="lisv2-clear-part-slot-btn"
              >
                Clear
              </button>
            </div>
          )}
        </div>
      </div>

      {scopeMode === 'full-test' && ownerId && activePart && (
        <ListeningV2PartSlotToolbar
          activePartNumber={activePartNumber}
          libraryPin={activePart.libraryPin}
          diagnostic={activeDiagnostic}
          dismissedSnapshot={dismissedSlots.has(activePartNumber)}
          upgrading={upgrading}
          restoring={restoring}
          onOpenLibrary={() => setShowLibrary(true)}
          onDetachPin={handleDetachPin}
          onUpgradeSlot={(diag) => { void handleUpgradeSlot(diag); }}
          onRestorePart={(diag) => { void handleRestorePart(diag); }}
          onKeepPinnedSnapshot={(slot) => {
            setDismissedSlots((prev) => new Set([...prev, slot]));
            onTrackAction?.('listeningV2StudioKeepPinnedSnapshot', { slot });
            toast.info(`Keeping pinned snapshot for Part ${slot}.`);
          }}
        />
      )}

      {scopeMode === 'full-test' && ownerId && (
        <ListeningV2PartLibraryModal
          open={showLibrary}
          ownerId={ownerId}
          targetSlot={activePartNumber}
          onClose={() => setShowLibrary(false)}
          onInsert={(partDoc, pin) => { void handleInsertFromLibrary(partDoc, pin); }}
        />
      )}
    </>
  );
};
