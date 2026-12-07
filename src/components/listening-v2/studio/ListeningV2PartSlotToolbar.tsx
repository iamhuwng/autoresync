import React from 'react';
import type { ListeningV2PartLibraryPin, ListeningV2PartNumber } from '../../../types/listeningV2.types';
import type { ListeningV2SlotDiagnostic } from '../../../services/listening-v2/listeningV2SlotDiagnostics.service';

interface ListeningV2PartSlotToolbarProps {
  readonly activePartNumber: ListeningV2PartNumber;
  readonly libraryPin?: ListeningV2PartLibraryPin;
  readonly diagnostic?: ListeningV2SlotDiagnostic;
  readonly dismissedSnapshot?: boolean;
  readonly upgrading: boolean;
  readonly restoring?: boolean;
  readonly onOpenLibrary: () => void;
  readonly onDetachPin?: () => void;
  readonly onUpgradeSlot: (diagnostic: ListeningV2SlotDiagnostic) => void;
  readonly onRestorePart?: (diagnostic: ListeningV2SlotDiagnostic) => void;
  readonly onKeepPinnedSnapshot?: (slot: ListeningV2PartNumber) => void;
}

function diagnosticToneColor(state: ListeningV2SlotDiagnostic['state']): string {
  if (state === 'stale-draft-pin') return 'var(--studio-accent)';
  if (state === 'archived' || state === 'inaccessible') return 'var(--studio-warn)';
  return 'var(--studio-danger)';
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
      className="lisv2-studio-pin-diagnostic"
      style={{ color: diagnosticToneColor(diagnostic.state) }}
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
  activePartNumber, libraryPin, diagnostic, dismissedSnapshot = false,
  upgrading, restoring = false, onOpenLibrary, onDetachPin, onUpgradeSlot,
  onRestorePart, onKeepPinnedSnapshot,
}) => {
  const showDiagnostic = Boolean(diagnostic && !dismissedSnapshot);
  if (!libraryPin && !showDiagnostic) return null;

  return (
    <div
      className="lisv2-studio-pin-banner"
      data-testid="lisv2-slot-library-toolbar"
    >
      <div className="lisv2-studio-row" style={{ justifyContent: 'space-between' }}>
        <div className="lisv2-studio-row">
          {libraryPin && (
            <span className="lisv2-studio-meta-pill" data-tone="published">
              Pinned Library Part · v{libraryPin.versionNumber}
            </span>
          )}
          <button
            type="button"
            className="lisv2-studio-btn lisv2-studio-btn-compact"
            onClick={onOpenLibrary}
          >
            {showDiagnostic && diagnostic!.state !== 'stale-draft-pin'
              ? 'Replace from Library'
              : 'Change Library Part'}
          </button>
          {libraryPin && onDetachPin && (
            <button
              type="button"
              className="lisv2-studio-btn lisv2-studio-btn-compact"
              data-testid="lisv2-detach-library-pin-btn"
              onClick={onDetachPin}
            >
              Detach pin
            </button>
          )}
        </div>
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
