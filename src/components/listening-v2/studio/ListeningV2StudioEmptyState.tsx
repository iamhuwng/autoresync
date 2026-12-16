import React from 'react';
import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';

export interface ListeningV2StudioEmptyStateProps {
  readonly isEntireDraftEmpty: boolean;
  readonly activePartNumber: ListeningV2PartNumber;
  readonly activePartHasAudio: boolean;
  readonly onOpenExternalImport: () => void;
  readonly onOpenInAppImport: () => void;
  readonly onOpenPartImport: (partNumber: ListeningV2PartNumber) => void;
  readonly onBuildManually: () => void;
}

export const ListeningV2StudioEmptyState: React.FC<ListeningV2StudioEmptyStateProps> = ({
  isEntireDraftEmpty,
  activePartNumber,
  activePartHasAudio,
  onOpenExternalImport,
  onOpenInAppImport,
  onOpenPartImport,
  onBuildManually,
}) => {
  if (isEntireDraftEmpty) {
    return (
      <section
        className="lisv2-studio-empty"
        data-testid="lisv2-studio-empty-start-panel"
        aria-label="Start building your Listening test"
        style={{ textAlign: 'left', maxWidth: '720px', margin: '1rem auto' }}
      >
        <h2 style={{ margin: '0 0 0.35rem', fontSize: '1.125rem' }}>
          How would you like to start?
        </h2>
        <p style={{ margin: '0 0 1rem', fontSize: '0.875rem', color: 'var(--studio-muted)' }}>
          Import an existing IELTS Listening test from any source, or build question groups manually.
          {activePartHasAudio ? ' Existing Part audio will be preserved.' : ''}
        </p>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))',
            gap: '0.75rem',
          }}
        >
          <div className="lisv2-studio-subcard" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', justifyContent: 'space-between' }}>
            <div>
              <strong style={{ display: 'block', fontSize: '0.9375rem', marginBottom: '0.25rem' }}>
                Import with your AI
              </strong>
              <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--studio-muted)' }}>
                Best for PDFs with tables, flow-charts, map images, screenshots, or scans. Copy our prompt into ChatGPT, Claude, or Gemini and paste JSON back.
              </p>
            </div>
            <button
              type="button"
              className="lisv2-studio-btn lisv2-studio-btn-primary"
              data-testid="lisv2-empty-start-external-btn"
              onClick={onOpenExternalImport}
            >
              Import with your AI
            </button>
          </div>

          <div className="lisv2-studio-subcard" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', justifyContent: 'space-between' }}>
            <div>
              <strong style={{ display: 'block', fontSize: '0.9375rem', marginBottom: '0.25rem' }}>
                Import from text or file
              </strong>
              <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--studio-muted)' }}>
                Paste raw text or upload a <code>.txt</code>, <code>.md</code>, <code>.docx</code>, or <code>.pdf</code> (text or scanned) to extract Parts sequentially in-app.
              </p>
            </div>
            <button
              type="button"
              className="lisv2-studio-btn"
              data-testid="lisv2-empty-start-inapp-btn"
              onClick={onOpenInAppImport}
            >
              Import from text or file
            </button>
          </div>

          <div className="lisv2-studio-subcard" style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', justifyContent: 'space-between' }}>
            <div>
              <strong style={{ display: 'block', fontSize: '0.9375rem', marginBottom: '0.25rem' }}>
                Build manually
              </strong>
              <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--studio-muted)' }}>
                Start authoring Part {activePartNumber} directly by adding IELTS Listening question groups one by one.
              </p>
            </div>
            <button
              type="button"
              className="lisv2-studio-btn"
              data-testid="lisv2-empty-start-manual-btn"
              onClick={onBuildManually}
            >
              Build manually
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <div className="lisv2-studio-empty" data-testid="lisv2-studio-empty-part-panel">
      <p style={{ margin: '0 0 0.75rem' }}>
        Part {activePartNumber} has no question groups yet.
        {activePartHasAudio ? ' Attached audio in this Part will be preserved on import.' : ''}
      </p>
      <div className="lisv2-studio-row" style={{ justifyContent: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
        <button
          type="button"
          className="lisv2-studio-btn lisv2-studio-btn-primary"
          data-testid="lisv2-empty-part-import-btn"
          onClick={() => onOpenPartImport(activePartNumber)}
        >
          Import into Part {activePartNumber}
        </button>
        <button
          type="button"
          className="lisv2-studio-btn"
          data-testid="lisv2-empty-part-add-group-btn"
          onClick={onBuildManually}
        >
          + Add Question Group
        </button>
      </div>
    </div>
  );
};
