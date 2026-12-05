import React from 'react';
import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import type { ListeningV2SlotDiagnostic } from '../../../services/listening-v2/listeningV2SlotDiagnostics.service';

interface ListeningV2PartSlotToolbarProps {
  readonly activePartNumber: ListeningV2PartNumber;
  readonly hasContent: boolean;
  readonly diagnostic?: ListeningV2SlotDiagnostic;
  readonly dismissedSnapshot?: boolean;
  readonly upgrading: boolean;
  readonly restoring?: boolean;
  readonly onOpenLibrary: () => void;
  readonly onUpgradeSlot: (diagnostic: ListeningV2SlotDiagnostic) => void;
  readonly onRestorePart?: (diagnostic: ListeningV2SlotDiagnostic) => void;
  readonly onKeepPinnedSnapshot?: (slot: ListeningV2PartNumber) => void;
  readonly onSwapSlot?: (targetSlot: ListeningV2PartNumber) => void;
  readonly onClearSlot?: () => void;
}

const ALL_SLOTS: readonly ListeningV2PartNumber[] = [1, 2, 3, 4];

function diagnosticToneColor(state: ListeningV2SlotDiagnostic['state']): string {
  if (state === 'stale-draft-pin') return '#0f766e';
  if (state === 'archived' || state === 'inaccessible') return '#92400e';
  return '#b91c1c';
}

function SlotDiagnosticBanner({
  activePartNumber, diagnostic, upgrading, restoring, onUpgradeSlot, onRestorePart, onKeepPinnedSnapshot,
}: {
  activePartNumber: ListeningV2PartNumber;
  diagnostic: ListeningV2SlotDiagnostic;
  upgrading: boolean;
  restoring: boolean;
  onUpgradeSlot: (diagnostic: ListeningV2SlotDiagnostic) => void;
  onRestorePart?: (diagnostic: ListeningV2SlotDiagnostic) => void;
  onKeepPinnedSnapshot?: (slot: ListeningV2PartNumber) => void;
}) {
  return (
    <div
      role={diagnostic.state === 'stale-draft-pin' ? 'status' : 'alert'}
      data-testid={`lisv2-slot-diagnostic-${diagnostic.state}`}
      style={{
        display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between',
        gap: '0.5rem', paddingTop: '0.45rem', borderTop: '1px solid #e2e8f0',
        fontSize: '0.84rem', color: diagnosticToneColor(diagnostic.state),
      }}
    >
      <span style={{ fontWeight: 500 }}>{diagnostic.message}</span>
      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
        {diagnostic.state === 'stale-draft-pin' && diagnostic.latestVersionId && (
          <button
            type="button"
            className="lisv2-studio-btn lisv2-studio-btn-primary"
            disabled={upgrading}
            onClick={() => onUpgradeSlot(diagnostic)}
            data-testid="lisv2-upgrade-part-version-btn"
          >
            {upgrading ? 'Updating…' : `Update to v${diagnostic.latestVersionNumber ?? ''}`}
          </button>
        )}
        {diagnostic.state === 'archived' && diagnostic.isOwned && onRestorePart && (
          <button
            type="button"
            className="lisv2-studio-btn lisv2-studio-btn-primary"
            disabled={restoring}
            onClick={() => onRestorePart(diagnostic)}
            data-testid="lisv2-restore-part-btn"
          >
            {restoring ? 'Restoring…' : 'Restore Part'}
          </button>
        )}
        {diagnostic.playable && onKeepPinnedSnapshot && (
          <button
            type="button"
            className="lisv2-studio-btn"
            onClick={() => onKeepPinnedSnapshot(activePartNumber)}
            data-testid="lisv2-keep-pinned-snapshot-btn"
          >
            Keep pinned snapshot
          </button>
        )}
      </div>
    </div>
  );
}

export const ListeningV2PartSlotToolbar: React.FC<ListeningV2PartSlotToolbarProps> = ({
  activePartNumber, hasContent, diagnostic, dismissedSnapshot = false,
  upgrading, restoring = false, onOpenLibrary, onUpgradeSlot,
  onRestorePart, onKeepPinnedSnapshot, onSwapSlot, onClearSlot,
}) => {
  const showDiagnostic = Boolean(diagnostic && !dismissedSnapshot);
  return (
    <div
      data-testid="lisv2-slot-library-toolbar"
      style={{
        display: 'grid', gap: '0.5rem', marginBottom: '0.75rem',
        padding: '0.55rem 0.75rem', borderRadius: '8px', border: '1px solid #e2e8f0', background: '#f8fafc',
      }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem' }}>
        <button
          type="button"
          className="lisv2-studio-btn"
          onClick={onOpenLibrary}
          data-testid="lisv2-insert-library-part-btn"
        >
          {showDiagnostic && diagnostic!.state !== 'stale-draft-pin' ? 'Replace from Library' : 'Insert from Library'}
        </button>
        {onSwapSlot && (
          <select
            aria-label="Move Part to another slot"
            className="lisv2-studio-select"
            style={{ width: 'auto', minWidth: '140px' }}
            value=""
            data-testid="lisv2-swap-part-slot-select"
            onChange={(e) => {
              const target = Number(e.target.value) as ListeningV2PartNumber;
              if (target >= 1 && target <= 4 && target !== activePartNumber) onSwapSlot(target);
            }}
          >
            <option value="">Move to Part…</option>
            {ALL_SLOTS.filter((slot) => slot !== activePartNumber).map((slot) => (
              <option key={slot} value={slot}>Move to Part {slot} (swap)</option>
            ))}
          </select>
        )}
        {onClearSlot && (
          <button
            type="button"
            className="lisv2-studio-btn"
            disabled={!hasContent}
            onClick={onClearSlot}
            data-testid="lisv2-clear-part-slot-btn"
          >
            Clear Part slot
          </button>
        )}
      </div>
      {showDiagnostic && diagnostic && (
        <SlotDiagnosticBanner
          activePartNumber={activePartNumber}
          diagnostic={diagnostic}
          upgrading={upgrading}
          restoring={restoring}
          onUpgradeSlot={onUpgradeSlot}
          onRestorePart={onRestorePart}
          onKeepPinnedSnapshot={onKeepPinnedSnapshot}
        />
      )}
    </div>
  );
};
