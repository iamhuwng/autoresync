import React, { useEffect, useRef, useState } from 'react';
import type {
  ListeningV2DraftRecord,
  ListeningV2VersionIndexEntry,
  ListeningV2Visibility,
} from '../../../services/listening-v2/listeningV2Repository.service';
import type { ListeningV2PublishPreview } from '../../../services/listening-v2/listeningV2PublishHelpers';
import { useFocusTrap } from '../runtime/hooks/useFocusTrap';

export interface VersionHistoryModalProps {
  readonly open: boolean;
  readonly versions: readonly ListeningV2VersionIndexEntry[];
  readonly loading: boolean;
  readonly onClose: () => void;
}

export const VersionHistoryModal: React.FC<VersionHistoryModalProps> = ({
  open,
  versions,
  loading,
  onClose,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap({ active: open, containerRef: panelRef, onClose });

  if (!open) return null;

  return (
    <div
      className="lisv2-studio-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Version History"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        className="lisv2-studio-modal"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="lisv2-studio-row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0, fontSize: '1.125rem' }}>Version History</h2>
          <button type="button" className="lisv2-studio-btn" onClick={onClose}>
            Close
          </button>
        </div>

        {loading ? (
          <p style={{ margin: 0, color: 'var(--studio-muted)' }}>Loading versions…</p>
        ) : versions.length === 0 ? (
          <p style={{ margin: 0, color: 'var(--studio-muted)' }}>
            No published versions yet. Publish your draft to create Version 1.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {versions.map((v) => (
              <div key={v.versionId} className="lisv2-studio-subcard">
                <div className="lisv2-studio-row" style={{ justifyContent: 'space-between' }}>
                  <strong>Version {v.versionNumber}</strong>
                  <span style={{ fontSize: '0.8125rem', color: 'var(--studio-muted)' }}>
                    {new Date(v.publishedAt).toLocaleString()}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export interface RevisionConflictModalProps {
  readonly conflict: {
    readonly expectedRevision: number;
    readonly actualRevision: number;
    readonly remoteDraft: ListeningV2DraftRecord;
  } | null;
  readonly busy: boolean;
  readonly onKeepAsCopy: () => void;
  readonly onReloadLatest: () => void;
  readonly onApplyUpgradedSlot?: () => void;
  readonly onClose: () => void;
}

export const RevisionConflictModal: React.FC<RevisionConflictModalProps> = ({
  conflict,
  busy,
  onKeepAsCopy,
  onReloadLatest,
  onApplyUpgradedSlot,
  onClose,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap({ active: Boolean(conflict), containerRef: panelRef, onClose });

  if (!conflict) return null;

  return (
    <div
      className="lisv2-studio-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Draft Revision Conflict"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        className="lisv2-studio-modal"
        data-testid="lisv2-studio-conflict-modal"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 style={{ margin: 0, fontSize: '1.125rem' }}>Newer Version Found</h2>
        <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--studio-muted)' }}>
          This test was updated in another tab or session (revision {conflict.actualRevision} vs
          your revision {conflict.expectedRevision}). Choose how to proceed without losing work:
        </p>

        <div className="lisv2-studio-row" style={{ justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="lisv2-studio-btn"
            disabled={busy}
            onClick={onReloadLatest}
          >
            Reload latest
          </button>
          {onApplyUpgradedSlot && (
            <button
              type="button"
              className="lisv2-studio-btn"
              disabled={busy}
              onClick={onApplyUpgradedSlot}
              data-testid="lisv2-apply-upgraded-slot-btn"
            >
              Apply upgraded slot
            </button>
          )}
          <button
            type="button"
            className="lisv2-studio-btn lisv2-studio-btn-primary"
            disabled={busy}
            onClick={onKeepAsCopy}
          >
            Keep as copy
          </button>
        </div>
      </div>
    </div>
  );
};

export interface PublishConfirmModalProps {
  readonly open: boolean;
  readonly totalQuestions: number;
  readonly warningCount: number;
  readonly defaultVisibility: ListeningV2Visibility;
  readonly publishing: boolean;
  readonly publishError?: string | null;
  readonly publishPreview?: ListeningV2PublishPreview;
  readonly onConfirmPublish: (
    visibility: ListeningV2Visibility,
    options?: { readonly publishDerivedPartsPublic?: boolean },
  ) => void;
  readonly onClose: () => void;
}

export const PublishConfirmModal: React.FC<PublishConfirmModalProps> = ({
  open,
  totalQuestions,
  warningCount,
  defaultVisibility,
  publishing,
  publishError,
  publishPreview,
  onConfirmPublish,
  onClose,
}) => {
  const [visibility, setVisibility] = useState<ListeningV2Visibility>(defaultVisibility);
  const [publishDerivedPartsPublic, setPublishDerivedPartsPublic] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap({ active: open, containerRef: panelRef, onClose });

  useEffect(() => {
    if (open) {
      setVisibility(defaultVisibility);
      setPublishDerivedPartsPublic(false);
    }
  }, [open, defaultVisibility]);

  if (!open) return null;

  const isStandalonePart = publishPreview?.materialKind === 'listening-v2-part';
  const modalTitle = isStandalonePart ? 'Publish Listening Part' : 'Publish Listening Test';
  const showDerivedPublicOptIn =
    !isStandalonePart && visibility === 'public' && (publishPreview?.newPartCount ?? 0) > 0;

  return (
    <div
      className="lisv2-studio-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={modalTitle}
      onClick={onClose}
    >
      <div
        ref={panelRef}
        className="lisv2-studio-modal"
        data-testid="lisv2-studio-publish-modal"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 style={{ margin: 0, fontSize: '1.125rem' }}>{modalTitle}</h2>
        <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--studio-muted)' }}>
          Total questions: <strong>{totalQuestions}</strong>
          {warningCount > 0 ? ` · ${warningCount} suggestion(s) noted.` : ' · Ready to publish.'}
        </p>

        {publishPreview && !isStandalonePart && publishPreview.items.length > 0 && (
          <div className="lisv2-studio-subcard" data-testid="lisv2-publish-parts-preview">
            <div style={{ fontSize: '0.8125rem', fontWeight: 600, marginBottom: '0.35rem' }}>
              Listening Parts summary ({publishPreview.newPartCount} new · {publishPreview.reusedPartCount} reused · {publishPreview.revisedPartCount} revised)
            </div>
            <ul style={{ margin: 0, paddingLeft: '1.1rem', fontSize: '0.8125rem', color: 'var(--studio-muted)' }}>
              {publishPreview.items.map((item) => (
                <li key={`${item.slot}-${item.action}`}>
                  <strong>Part {item.slot}:</strong> {item.canonicalTitle} ({item.action})
                </li>
              ))}
            </ul>
            {publishPreview.hasSlotGaps && (
              <p style={{ margin: '0.35rem 0 0', fontSize: '0.75rem', color: 'var(--studio-warn)' }}>
                Note: Your populated Parts have empty slot gaps. You can swap slots before publishing if desired.
              </p>
            )}
          </div>
        )}

        <fieldset style={{ border: 'none', padding: 0, margin: 0 }}>
          <legend style={{ fontWeight: 600, fontSize: '0.875rem', marginBottom: '0.5rem' }}>
            Visibility
          </legend>
          <div className="lisv2-studio-row">
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.375rem' }}>
              <input
                type="radio"
                name="lisv2-publish-visibility"
                checked={visibility === 'private'}
                onChange={() => {
                  setVisibility('private');
                  setPublishDerivedPartsPublic(false);
                }}
              />
              Private (only your classes &amp; homework)
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.375rem' }}>
              <input
                type="radio"
                name="lisv2-publish-visibility"
                checked={visibility === 'public'}
                onChange={() => setVisibility('public')}
              />
              Public (visible in Library)
            </label>
          </div>
        </fieldset>

        {showDerivedPublicOptIn && (
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.5rem',
              fontSize: '0.8125rem',
              padding: '0.5rem 0.65rem',
              borderRadius: '6px',
              background: 'var(--sheet-subtle)',
              borderWidth: 1,
              borderStyle: 'solid',
              borderColor: 'var(--hairline)',
            }}
          >
            <input
              type="checkbox"
              data-testid="lisv2-publish-derived-parts-public-checkbox"
              checked={publishDerivedPartsPublic}
              onChange={(e) => setPublishDerivedPartsPublic(e.target.checked)}
            />
            Also make newly extracted Listening Parts public (existing Parts keep their current visibility)
          </label>
        )}

        {publishError && (
          <div
            role="alert"
            data-testid="lisv2-publish-error-banner"
            className="lisv2-studio-subcard"
            style={{
              background: 'var(--studio-danger-bg, #fef2f2)',
              borderColor: 'var(--studio-danger-border, #fecaca)',
              color: 'var(--studio-danger, #b91c1c)',
              fontSize: '0.8125rem',
            }}
          >
            {publishError}
          </div>
        )}

        <div className="lisv2-studio-row" style={{ justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="lisv2-studio-btn"
            disabled={publishing}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="lisv2-studio-btn lisv2-studio-btn-primary"
            disabled={publishing}
            onClick={() => onConfirmPublish(visibility, { publishDerivedPartsPublic })}
          >
            {publishing ? 'Publishing…' : 'Confirm Publish'}
          </button>
        </div>
      </div>
    </div>
  );
};

export interface UnsavedChangesModalProps {
  readonly open: boolean;
  readonly saving: boolean;
  readonly onStayAndSave: () => void;
  readonly onDiscardAndLeave: () => void;
  readonly onClose: () => void;
}

export const UnsavedChangesModal: React.FC<UnsavedChangesModalProps> = ({
  open,
  saving,
  onStayAndSave,
  onDiscardAndLeave,
  onClose,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap({ active: open, containerRef: panelRef, onClose });

  if (!open) return null;

  return (
    <div
      className="lisv2-studio-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Unsaved Changes"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        className="lisv2-studio-modal"
        data-testid="lisv2-studio-unsaved-modal"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 style={{ margin: 0, fontSize: '1.125rem' }}>Unsaved Changes</h2>
        <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--studio-muted)' }}>
          You have unsaved edits in this Listening test. Save your draft before leaving, or discard
          unsaved changes.
        </p>
        <div className="lisv2-studio-row" style={{ justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="lisv2-studio-btn lisv2-studio-btn-danger"
            disabled={saving}
            onClick={onDiscardAndLeave}
          >
            Discard &amp; Leave
          </button>
          <button
            type="button"
            className="lisv2-studio-btn lisv2-studio-btn-primary"
            disabled={saving}
            onClick={onStayAndSave}
          >
            {saving ? 'Saving…' : 'Stay & Save'}
          </button>
        </div>
      </div>
    </div>
  );
};
