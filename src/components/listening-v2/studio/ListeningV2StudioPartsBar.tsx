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
import type { SaveDocumentNowOptions } from './useListeningV2DraftSaveQueue';

interface ListeningV2StudioPartsBarProps {
  readonly scopeMode: 'full-test' | 'part';
  readonly ownerId?: string;
  readonly doc: ListeningV2Document;
  readonly numbering: DerivedListeningV2Numbering;
  readonly activePartNumber: ListeningV2PartNumber;
  readonly initialPartRefs?: readonly ListeningV2PartRef[];
  readonly onSelectPart: (partNumber: ListeningV2PartNumber) => void;
  readonly onAddGroup: () => void;
  readonly onPatchDocument: (updater: (current: ListeningV2Document) => ListeningV2Document) => void;
  readonly onSaveDocumentNow?: (nextDoc: ListeningV2Document, options?: SaveDocumentNowOptions) => Promise<number | null>;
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
      aria-selected={active}
      className="lisv2-studio-part-tab"
      data-testid={`lisv2-studio-part-tab-${part.partNumber}`}
      data-active={String(active)}
      onClick={onSelect}
    >
      <span>Part {part.partNumber}</span>
      <span>({count})</span>
      {hasAudio && <span className="lisv2-studio-audio-dot" title="Audio attached" />}
      {hasUpdate && <span title="Part slot needs attention">●</span>}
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
  onSelectPart, onAddGroup, onPatchDocument, onSaveDocumentNow, onTrackAction,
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
  const activePart = doc.parts.find((item) => item.partNumber === activePartNumber);
  const activePartHasContent = Boolean(activePart && (activePart.taskGroupIds.length > 0 || activePart.audio || activePart.libraryPin));
  const assemblyBadgeLabel = populatedPartCount === 4 ? 'IELTS Full Listening Test (4 Parts)'
    : populatedPartCount >= 2 ? `Listening Test (${populatedPartCount} Parts)`
      : populatedPartCount === 1 ? 'Listening Part (1 Part)' : 'Empty Draft';

  const handleInsertFromLibrary = (partDoc: ListeningV2Document, pin: ListeningV2PartLibraryPin) => {
    const nextDoc = insertLibraryPartIntoSlot(doc, activePartNumber, partDoc, pin);
    onPatchDocument(() => nextDoc);
    void onSaveDocumentNow?.(nextDoc, { silent: true, syncingAudioSlot: activePartNumber, totalQuestions: numbering.totalQuestions });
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
      const nextDoc = insertLibraryPartIntoSlot(latestDocRef.current, diagnostic.slot, latest.document, pin);
      onPatchDocument((current) => insertLibraryPartIntoSlot(current, diagnostic.slot, latest.document, pin));
      void onSaveDocumentNow?.(nextDoc, { silent: true, syncingAudioSlot: diagnostic.slot, totalQuestions: numbering.totalQuestions });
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

  return (
    <>
      <div className="lisv2-studio-parts-bar">
        {scopeMode === 'part' ? (
          <div className="lisv2-studio-part-tabs" data-testid="lisv2-studio-part-only-scope">
            <span className="lisv2-studio-meta-pill" data-tone="published">
              Listening Part · {numbering.totalQuestions} question{numbering.totalQuestions === 1 ? '' : 's'} (1–{numbering.totalQuestions})
            </span>
          </div>
        ) : (
          <div className="lisv2-studio-part-tabs" role="tablist" aria-label="Listening parts">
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
            <span className="lisv2-studio-meta-pill" data-testid="lisv2-studio-assembly-label">{assemblyBadgeLabel}</span>
          </div>
        )}
        <button type="button" className="lisv2-studio-btn lisv2-studio-btn-primary" onClick={onAddGroup}>+ Add Question Group</button>
      </div>
      {scopeMode === 'full-test' && ownerId && (
        <ListeningV2PartSlotToolbar
          activePartNumber={activePartNumber}
          hasContent={activePartHasContent}
          diagnostic={activeDiagnostic}
          dismissedSnapshot={dismissedSlots.has(activePartNumber)}
          upgrading={upgrading}
          restoring={restoring}
          onOpenLibrary={() => setShowLibrary(true)}
          onUpgradeSlot={(diag) => { void handleUpgradeSlot(diag); }}
          onRestorePart={(diag) => { void handleRestorePart(diag); }}
          onKeepPinnedSnapshot={(slot) => {
            setDismissedSlots((prev) => new Set([...prev, slot]));
            onTrackAction?.('listeningV2StudioKeepPinnedSnapshot', { slot }); toast.info(`Keeping pinned snapshot for Part ${slot}.`);
          }}
          onSwapSlot={(targetSlot) => {
            onPatchDocument((current) => swapListeningV2PartSlots(current, activePartNumber, targetSlot)); onSelectPart(targetSlot);
            onTrackAction?.('listeningV2StudioSwapPartSlot', { fromSlot: activePartNumber, toSlot: targetSlot }); toast.info(`Swapped Part ${activePartNumber} and Part ${targetSlot}.`);
          }}
          onClearSlot={() => {
            onPatchDocument((current) => clearListeningV2PartSlot(current, activePartNumber));
            onTrackAction?.('listeningV2StudioClearPartSlot', { slot: activePartNumber }); toast.info(`Cleared Part ${activePartNumber} slot.`);
          }}
        />
      )}
      {scopeMode === 'full-test' && ownerId && (
        <ListeningV2PartLibraryModal
          open={showLibrary}
          ownerId={ownerId}
          targetSlot={activePartNumber}
          onClose={() => setShowLibrary(false)}
          onInsert={handleInsertFromLibrary}
        />
      )}
    </>
  );
};
