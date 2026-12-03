import React, { useMemo, useRef, useState } from 'react';
import type { ListeningV2Document } from '../../../types/listeningV2.types';
import { buildListeningV2StudentProjection } from '../../../services/listening-v2/listeningV2Projection.service';
import { ListeningV2RuntimeShell } from '../runtime/ListeningV2RuntimeShell';
import { useFocusTrap } from '../runtime/hooks/useFocusTrap';
import type { ListeningV2AudioPolicy } from '../runtime/listeningV2Runtime.types';

export interface ListeningV2PreviewOverlayProps {
  readonly open: boolean;
  readonly doc: ListeningV2Document;
  readonly onClose: () => void;
}

const STRICT_PREVIEW_POLICY: ListeningV2AudioPolicy = {
  allowReplay: false,
  allowSpeedControl: false,
  allowSkipSection: false,
  allowPauseAudio: false,
};

const PRACTICE_PREVIEW_POLICY: ListeningV2AudioPolicy = {
  allowReplay: true,
  allowSpeedControl: true,
  allowSkipSection: true,
  allowPauseAudio: true,
};

export const ListeningV2PreviewOverlay: React.FC<ListeningV2PreviewOverlayProps> = ({
  open,
  doc,
  onClose,
}) => {
  const [mobilePreview, setMobilePreview] = useState(false);
  const [strictAudio, setStrictAudio] = useState(true);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useFocusTrap({ active: open, containerRef, onClose });

  const projection = useMemo(() => {
    if (!open) return null;
    return buildListeningV2StudentProjection(doc, {
      testId: doc.documentId,
      versionId: 'preview',
      includeTranscript: false,
    });
  }, [open, doc]);

  if (!open || !projection) return null;

  return (
    <div
      ref={containerRef}
      className="lisv2-studio-preview-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Student Runtime Preview"
      data-testid="lisv2-studio-preview-overlay"
      tabIndex={-1}
    >
      <div className="lisv2-studio-preview-bar">
        <div className="lisv2-studio-row">
          <strong>Student Preview</strong>
          <button
            type="button"
            className="lisv2-studio-btn"
            aria-pressed={!mobilePreview}
            onClick={() => setMobilePreview(false)}
          >
            Desktop
          </button>
          <button
            type="button"
            className="lisv2-studio-btn"
            aria-pressed={mobilePreview}
            onClick={() => setMobilePreview(true)}
          >
            Mobile (390px)
          </button>
          <button
            type="button"
            className="lisv2-studio-btn"
            aria-pressed={strictAudio}
            onClick={() => setStrictAudio(true)}
          >
            Inspera Strict
          </button>
          <button
            type="button"
            className="lisv2-studio-btn"
            aria-pressed={!strictAudio}
            onClick={() => setStrictAudio(false)}
          >
            Practice Controls
          </button>
        </div>

        <button type="button" className="lisv2-studio-btn" onClick={onClose}>
          Close Preview
        </button>
      </div>

      <div className="lisv2-studio-preview-body">
        <div
          className="lisv2-studio-preview-frame"
          data-mobile={String(mobilePreview)}
          data-testid="lisv2-studio-preview-frame"
        >
          <ListeningV2RuntimeShell
            projection={projection}
            deliveryMode="preview"
            audioPolicy={strictAudio ? STRICT_PREVIEW_POLICY : PRACTICE_PREVIEW_POLICY}
            forceMobileLayout={mobilePreview}
            skipSoundCheck
            onSubmit={() => {
              // Preview mode never submits to backend
            }}
          />
        </div>
      </div>
    </div>
  );
};
