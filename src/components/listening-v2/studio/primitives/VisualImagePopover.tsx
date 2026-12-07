import React, { useEffect, useId, useRef, useState } from 'react';
import {
  LISTENING_V2_ALLOWED_IMAGE_MIME_TYPES,
  ListeningV2ImageUploadError,
  uploadListeningV2VisualImage,
  validateListeningV2PastedImageUrl,
  type ListeningV2ImageUploadProgress,
} from '../../../../services/listening-v2/listeningV2ImageUpload.service';
import { useFocusTrap } from '../../runtime/hooks/useFocusTrap';
import './primitives.css';

export interface VisualImagePopoverProps {
  readonly open: boolean;
  readonly title?: string;
  readonly imageUrl: string;
  readonly imageAlt?: string;
  readonly showAltField?: boolean;
  readonly disabled?: boolean;
  readonly onApply: (next: { readonly imageUrl: string; readonly imageAlt?: string }) => void;
  readonly onRemove?: () => void;
  readonly onClose: () => void;
  readonly restoreFocusTo?: HTMLElement | null;
}

const ACCEPT_ATTR = LISTENING_V2_ALLOWED_IMAGE_MIME_TYPES.join(',');

export const VisualImagePopover: React.FC<VisualImagePopoverProps> = ({
  open,
  title = 'Visual Image',
  imageUrl,
  imageAlt = '',
  showAltField = false,
  disabled = false,
  onApply,
  onRemove,
  onClose,
  restoreFocusTo,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const urlInputId = useId();
  const altInputId = useId();
  const fileInputId = useId();

  const [urlDraft, setUrlDraft] = useState(imageUrl);
  const [altDraft, setAltDraft] = useState(imageAlt);
  const [uploadProgress, setUploadProgress] = useState<ListeningV2ImageUploadProgress | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const isUploading = uploadProgress !== null;

  useEffect(() => {
    if (!open) {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      return;
    }
    setUrlDraft(imageUrl);
    setAltDraft(imageAlt);
    setErrorMessage(null);
    setUploadProgress(null);
    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, [open, imageUrl, imageAlt]);

  useFocusTrap({ active: open, containerRef, onClose, restoreFocusTo });

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const root = containerRef.current;
      if (root && event.target instanceof Node && !root.contains(event.target)) onClose();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || disabled || isUploading) return;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setErrorMessage(null);
    setUploadProgress({ phase: 'uploading', percent: 0 });
    try {
      const uploaded = await uploadListeningV2VisualImage(file, {
        signal: controller.signal,
        onProgress: setUploadProgress,
      });
      if (controller.signal.aborted) return;
      setUrlDraft(uploaded.url);
      setUploadProgress(null);
      onApply({ imageUrl: uploaded.url, ...(showAltField ? { imageAlt: altDraft } : {}) });
      if (!showAltField) onClose();
    } catch (error) {
      if (controller.signal.aborted) return;
      setUploadProgress(null);
      if (error instanceof ListeningV2ImageUploadError) {
        if (error.code !== 'aborted') setErrorMessage(error.message);
      } else {
        setErrorMessage('Image upload failed. Please try again.');
      }
    } finally {
      if (abortControllerRef.current === controller) abortControllerRef.current = null;
    }
  };

  const handleApplyUrl = (event: React.FormEvent) => {
    event.preventDefault();
    if (disabled || isUploading) return;
    const validation = validateListeningV2PastedImageUrl(urlDraft);
    if (!validation.ok) {
      setErrorMessage(validation.message);
      return;
    }
    setErrorMessage(null);
    onApply({ imageUrl: validation.url, ...(showAltField ? { imageAlt: altDraft } : {}) });
    onClose();
  };

  const progressText = uploadProgress
    ? uploadProgress.phase === 'promoting'
      ? 'Finalizing permanent URL...'
      : `Uploading ${uploadProgress.percent}%`
    : null;

  return (
    <div ref={containerRef} role="dialog" aria-label={title} className="lisv2-prim-popover lisv2-visual-image-popover" tabIndex={-1}>
      <div className="lisv2-prim-popover-header">
        <strong className="lisv2-prim-popover-title">{title}</strong>
        <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" aria-label={`Close ${title}`} onClick={onClose}>
          Close
        </button>
      </div>

      <div className="lisv2-prim-field">
        <label htmlFor={fileInputId} className="lisv2-prim-label">Upload image (PNG, JPEG, WEBP, GIF — max 10 MB)</label>
        <input id={fileInputId} type="file" accept={ACCEPT_ATTR} disabled={disabled || isUploading} onChange={handleFileChange} />
        {progressText && <p role="status" className="lisv2-prim-hint">{progressText}</p>}
      </div>

      <form className="lisv2-prim-field" onSubmit={handleApplyUrl} noValidate>
        <label htmlFor={urlInputId} className="lisv2-prim-label">Or paste permanent https:// image URL</label>
        <input
          id={urlInputId}
          type="url"
          className="lisv2-prim-input"
          placeholder="https://cdn.example.com/map.png"
          value={urlDraft}
          disabled={disabled || isUploading}
          onChange={(e) => {
            setUrlDraft(e.target.value);
            if (errorMessage) setErrorMessage(null);
          }}
        />

        {showAltField && (
          <div className="lisv2-prim-field">
            <label htmlFor={altInputId} className="lisv2-prim-label">Image description (alt text)</label>
            <input
              id={altInputId}
              type="text"
              className="lisv2-prim-input"
              placeholder="e.g. Ground floor plan of the sports centre"
              value={altDraft}
              disabled={disabled || isUploading}
              onChange={(e) => setAltDraft(e.target.value)}
            />
          </div>
        )}

        {errorMessage && (
          <div role="alert" className="lisv2-prim-warning-box">
            <span className="lisv2-prim-warning-text">{errorMessage}</span>
          </div>
        )}

        <div className="lisv2-prim-popover-footer">
          <button type="submit" className="lisv2-studio-btn lisv2-studio-btn-compact lisv2-studio-btn-primary" disabled={disabled || isUploading}>
            Apply image
          </button>
          {onRemove && imageUrl && (
            <button
              type="button"
              className="lisv2-studio-btn lisv2-studio-btn-compact lisv2-studio-btn-danger"
              disabled={disabled || isUploading}
              onClick={() => {
                onRemove();
                onClose();
              }}
            >
              Remove image
            </button>
          )}
        </div>
      </form>
    </div>
  );
};
