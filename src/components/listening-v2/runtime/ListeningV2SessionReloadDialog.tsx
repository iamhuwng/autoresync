import React, { useRef } from 'react';
import { useFocusTrap } from './hooks/useFocusTrap';

export interface ListeningV2SessionReloadDialogProps {
  readonly open: boolean;
  readonly message?: string | null;
  readonly onReload?: () => void;
}

const DEFAULT_RELOAD_MESSAGE =
  'Please reload the page to continue — your saved answers are preserved.';

export const ListeningV2SessionReloadDialog: React.FC<ListeningV2SessionReloadDialogProps> = ({
  open,
  message,
  onReload,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  // Intentionally non-dismissible via Escape — the user must reload to recover the upgraded session.
  useFocusTrap({ active: open, containerRef: panelRef, onClose: () => {} });

  if (!open) return null;

  const handleReload = () => {
    if (onReload) {
      onReload();
      return;
    }
    if (typeof window !== 'undefined' && typeof window.location?.reload === 'function') {
      window.location.reload();
    }
  };

  return (
    <div
      className="lisv2-dialog-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Session Reload Required"
      data-testid="lisv2-session-reload-dialog"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1200,
        background: 'rgba(15, 23, 42, 0.55)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1rem',
      }}
    >
      <div
        ref={panelRef}
        className="lisv2-dialog-panel"
        tabIndex={-1}
        style={{
          background: '#ffffff',
          color: '#0f172a',
          borderRadius: '12px',
          maxWidth: '440px',
          width: '100%',
          padding: '1.5rem',
          boxShadow: '0 20px 40px rgba(15, 23, 42, 0.22)',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.875rem',
        }}
      >
        <h2 style={{ margin: 0, fontSize: '1.125rem' }}>Reload Required</h2>
        <p style={{ margin: 0, fontSize: '0.9375rem', color: '#334155', lineHeight: 1.5 }}>
          {message?.trim() || DEFAULT_RELOAD_MESSAGE}
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.25rem' }}>
          <button
            type="button"
            className="lisv2-btn lisv2-btn-primary"
            data-testid="lisv2-session-reload-btn"
            onClick={handleReload}
          >
            Reload Page
          </button>
        </div>
      </div>
    </div>
  );
};
