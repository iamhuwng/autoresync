import React, { useRef } from 'react';
import { useFocusTrap } from '../runtime/hooks/useFocusTrap';

export interface ListeningV2BuildFullTestModalProps {
  readonly open: boolean;
  readonly publishedVersionNumber: number;
  readonly onPublishFirst: () => void;
  readonly onBuildUsingPublished: () => void;
  readonly onClose: () => void;
}

export const ListeningV2BuildFullTestModal: React.FC<ListeningV2BuildFullTestModalProps> = ({
  open,
  publishedVersionNumber,
  onPublishFirst,
  onBuildUsingPublished,
  onClose,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap({ active: open, containerRef: panelRef, onClose });

  if (!open) return null;

  const nextVersion = publishedVersionNumber + 1;

  return (
    <div
      className="lisv2-studio-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Build Full Test with unpublished edits"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        className="lisv2-studio-modal"
        data-testid="lisv2-build-full-test-dirty-modal"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 style={{ margin: 0, fontSize: '1.125rem' }}>
          Build Full Test from v{publishedVersionNumber}
        </h2>
        <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--studio-muted)' }}>
          Uses published v{publishedVersionNumber} (you have unpublished edits) — Publish v
          {nextVersion} first, or Build using v{publishedVersionNumber}?
        </p>
        <div className="lisv2-studio-row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="lisv2-studio-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="lisv2-studio-btn"
            data-testid="lisv2-build-using-published-btn"
            onClick={onBuildUsingPublished}
          >
            Build Using v{publishedVersionNumber}
          </button>
          <button
            type="button"
            className="lisv2-studio-btn lisv2-studio-btn-primary"
            data-testid="lisv2-publish-before-build-btn"
            onClick={onPublishFirst}
          >
            Publish v{nextVersion} First
          </button>
        </div>
      </div>
    </div>
  );
};
