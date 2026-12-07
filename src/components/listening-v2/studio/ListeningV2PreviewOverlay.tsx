import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ListeningV2Document,
  ListeningV2PartNumber,
} from '../../../types/listeningV2.types';
import {
  buildListeningV2StudentProjection,
  sliceProjectionToPart,
  type ListeningV2StudentPart,
  type ListeningV2StudentProjection,
} from '../../../services/listening-v2/listeningV2Projection.service';
import {
  ListeningV2DeliveryClientError,
  loadListeningV2PartProjection,
  resolveListeningV2PartAudio,
  type ListeningV2ResolvedAudio,
} from '../../../services/listening-v2/listeningV2DeliveryClient';
import './listeningV2PreviewOverlay.css';
import { getListeningV2StudentProjection } from '../../../services/listening-v2/listeningV2Repository.service';
import { getAuth } from 'firebase/auth';
import { createExternalAudioClient, resolveExternalAudioOrigin } from '../../../services/externalAudioClient';
import { ListeningV2RuntimeShell } from '../runtime/ListeningV2RuntimeShell';
import { useFocusTrap } from '../runtime/hooks/useFocusTrap';
import type { ListeningV2AudioPolicy } from '../runtime/listeningV2Runtime.types';

export interface ListeningV2PublishedPreviewTarget {
  readonly testId: string;
  readonly versionId: string;
  readonly title?: string;
}

export interface ListeningV2PreviewOverlayProps {
  readonly open: boolean;
  readonly draftId?: string;
  readonly doc?: ListeningV2Document | null;
  readonly publishedTarget?: ListeningV2PublishedPreviewTarget | null;
  readonly activePartNumber?: ListeningV2PartNumber;
  readonly scopeMode?: 'full-test' | 'part';
  readonly returnFocusRef?: React.RefObject<HTMLElement | null>;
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

function usePublishedPreviewProjection(
  open: boolean,
  publishedTarget?: ListeningV2PublishedPreviewTarget | null,
) {
  const [projection, setProjection] = useState<ListeningV2StudentProjection | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !publishedTarget) {
      setProjection(null);
      setLoading(false);
      setError(null);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    setProjection(null);

    async function load() {
      const target = publishedTarget!;
      try {
        const next = await loadListeningV2PartProjection({
          testId: target.testId,
          versionId: target.versionId,
          mode: 'teacher_preview',
        });
        if (active) setProjection(next);
      } catch (err) {
        if (err instanceof ListeningV2DeliveryClientError && (err.status === 401 || err.status === 403 || err.status === 404)) {
          if (active) setError(err.message || 'You are not authorized to preview this Listening material.');
          return;
        }
        try {
          const fallback = await getListeningV2StudentProjection(target.versionId);
          if (!active) return;
          if (fallback && fallback.testId === target.testId && fallback.versionId === target.versionId) {
            setProjection(fallback);
          } else {
            setError('Preview is currently unavailable for this Listening material.');
          }
        } catch {
          if (active) setError('Preview is currently unavailable for this Listening material.');
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => { active = false; };
  }, [open, publishedTarget?.testId, publishedTarget?.versionId]);

  return { projection, loading, error };
}

export const ListeningV2PreviewOverlay: React.FC<ListeningV2PreviewOverlayProps> = ({
  open,
  draftId,
  doc,
  publishedTarget,
  activePartNumber,
  scopeMode = 'full-test',
  returnFocusRef,
  onClose,
}) => {
  const [mobilePreview, setMobilePreview] = useState(false);
  const [strictAudio, setStrictAudio] = useState(true);
  const defaultScope: 'part' | 'full' =
    activePartNumber !== undefined && scopeMode === 'full-test' ? 'part' : 'full';
  const [previewScope, setPreviewScope] = useState<'part' | 'full'>(defaultScope);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const handleClose = useCallback(() => {
    setPreviewScope(defaultScope);
    onClose();
  }, [defaultScope, onClose]);

  useFocusTrap({
    active: open,
    containerRef,
    onClose: handleClose,
    restoreFocusTo: returnFocusRef?.current ?? undefined,
  });

  const publishedState = usePublishedPreviewProjection(open, publishedTarget);

  const draftProjection = useMemo(() => {
    if (!open || publishedTarget || !doc) return null;
    return buildListeningV2StudentProjection(doc, {
      testId: doc.documentId,
      versionId: 'preview',
      includeTranscript: false,
    });
  }, [open, publishedTarget, doc]);

  const baseProjection = publishedTarget ? publishedState.projection : draftProjection;
  const canTogglePartScope = Boolean(
    !publishedTarget &&
      scopeMode === 'full-test' &&
      activePartNumber !== undefined &&
      baseProjection &&
      baseProjection.parts.length > 1,
  );
  const effectiveScope: 'part' | 'full' = canTogglePartScope ? previewScope : 'full';
  const projection = useMemo(() => {
    if (!baseProjection) return null;
    if (effectiveScope === 'part' && activePartNumber !== undefined) {
      return sliceProjectionToPart(baseProjection, activePartNumber);
    }
    return baseProjection;
  }, [activePartNumber, baseProjection, effectiveScope]);

  const resolvePartAudioUrl = useCallback(async (
    part: ListeningV2StudentPart,
  ): Promise<ListeningV2ResolvedAudio> => {
    if (publishedTarget) {
      return resolveListeningV2PartAudio({
        testId: publishedTarget.testId,
        versionId: publishedTarget.versionId,
        mode: 'teacher_preview',
      }, part);
    }
    const sourcePart = doc?.parts.find((p) => p.partId === part.partId);
    const externalAssetId = sourcePart?.audio?.externalAudio?.assetId;
    if (doc && externalAssetId) {
      const origin = resolveExternalAudioOrigin({ role: 'teacher' });
      if (!origin) return null;
      const client = createExternalAudioClient(origin, async () => {
        const user = getAuth().currentUser;
        if (!user) throw new Error('Teacher session required for audio preview.');
        return user.getIdToken();
      });
      const preview = await client.previewDraft(
        { testType: 'ielts-listening', draftId: draftId || doc.documentId, sectionId: part.partId },
        externalAssetId,
      );
      return { url: preview.url, expiresAt: preview.expiresAt };
    }
    return sourcePart?.audio?.streamUrl || sourcePart?.audio?.audioUrl || part.audio?.streamUrl || part.audio?.audioUrl || null;
  }, [doc, draftId, publishedTarget]);

  if (!open || (!publishedTarget && !doc)) return null;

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
          <strong>{publishedTarget?.title ? `Preview: ${publishedTarget.title}` : 'Student Preview'}</strong>
          {canTogglePartScope && activePartNumber !== undefined && (
            <>
              <button
                type="button"
                className="lisv2-studio-btn"
                aria-pressed={effectiveScope === 'part'}
                onClick={() => setPreviewScope('part')}
              >
                This Part (Part {activePartNumber})
              </button>
              <button
                type="button"
                className="lisv2-studio-btn"
                aria-pressed={effectiveScope === 'full'}
                onClick={() => setPreviewScope('full')}
              >
                Full Test
              </button>
            </>
          )}
          <button type="button" className="lisv2-studio-btn" aria-pressed={!mobilePreview} onClick={() => setMobilePreview(false)}>
            Desktop
          </button>
          <button type="button" className="lisv2-studio-btn" aria-pressed={mobilePreview} onClick={() => setMobilePreview(true)}>
            Mobile (390px)
          </button>
          <button type="button" className="lisv2-studio-btn" aria-pressed={strictAudio} onClick={() => setStrictAudio(true)}>
            Inspera Strict
          </button>
          <button type="button" className="lisv2-studio-btn" aria-pressed={!strictAudio} onClick={() => setStrictAudio(false)}>
            Practice Controls
          </button>
        </div>
        <button type="button" className="lisv2-studio-btn" onClick={handleClose}>Close Preview</button>
      </div>

      <div className="lisv2-studio-preview-body">
        <div className="lisv2-studio-preview-frame" data-mobile={String(mobilePreview)} data-testid="lisv2-studio-preview-frame">
          {publishedTarget && publishedState.loading && (
            <div role="status" style={{ padding: '2rem', textAlign: 'center', color: '#475569' }}>
              Loading student preview…
            </div>
          )}
          {publishedTarget && publishedState.error && (
            <div role="alert" style={{ padding: '2rem', textAlign: 'center', color: '#b91c1c' }}>
              {publishedState.error}
            </div>
          )}
          {projection && (
            <ListeningV2RuntimeShell
              key={effectiveScope === 'part' ? `part-${activePartNumber}` : `full-${activePartNumber ?? 1}`}
              projection={projection}
              deliveryMode="preview"
              audioPolicy={strictAudio ? STRICT_PREVIEW_POLICY : PRACTICE_PREVIEW_POLICY}
              resolvePartAudioUrl={resolvePartAudioUrl}
              initialPartNumber={activePartNumber}
              forceMobileLayout={mobilePreview}
              skipSoundCheck
              onSubmit={() => {
                // Preview mode never submits to backend
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
};
