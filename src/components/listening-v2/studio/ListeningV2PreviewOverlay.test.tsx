import React, { useRef, useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCanonical40QuestionListeningV2Document } from '../../../services/listening-v2/fixtures/listeningV2CanonicalFixtures';
import { ListeningV2PreviewOverlay } from './ListeningV2PreviewOverlay';

vi.mock('../../../services/listening-v2/listeningV2Repository.service', () => ({
  getListeningV2StudentProjection: vi.fn(async () => null),
}));

vi.mock('../../../services/listening-v2/listeningV2DeliveryClient', () => ({
  ListeningV2DeliveryClientError: class extends Error {
    status = 500;
  },
  loadListeningV2PartProjection: vi.fn(async () => null),
  resolveListeningV2PartAudio: vi.fn(async () => null),
}));

describe('ListeningV2PreviewOverlay', () => {
  afterEach(() => {
    cleanup();
  });

  it('toggles This Part (Part N) vs Full Test, preserves Q11-20 numbering, and restores focus on close', async () => {
    const doc = createCanonical40QuestionListeningV2Document();

    function Harness() {
      const [open, setOpen] = useState(false);
      const triggerRef = useRef<HTMLButtonElement | null>(null);
      return (
        <div>
          <button ref={triggerRef} type="button" onClick={() => setOpen(true)}>
            Open Preview
          </button>
          <ListeningV2PreviewOverlay
            open={open}
            draftId={doc.documentId}
            doc={doc}
            scopeMode="full-test"
            activePartNumber={2}
            returnFocusRef={triggerRef}
            onClose={() => setOpen(false)}
          />
        </div>
      );
    }

    render(<Harness />);
    const openBtn = screen.getByRole('button', { name: 'Open Preview' });
    openBtn.focus();
    fireEvent.click(openBtn);

    expect(screen.getByTestId('lisv2-studio-preview-overlay')).toBeInTheDocument();
    const thisPartBtn = screen.getByRole('button', { name: 'This Part (Part 2)' });
    const fullTestBtn = screen.getByRole('button', { name: 'Full Test' });
    expect(thisPartBtn).toHaveAttribute('aria-pressed', 'true');
    expect(fullTestBtn).toHaveAttribute('aria-pressed', 'false');

    // Sliced to Part 2 only, preserving original Q11..20 numbering
    expect(screen.getByTestId('lisv2-part-banner')).toHaveTextContent('Part 2');
    expect(screen.getByTestId('lisv2-part-banner')).toHaveTextContent('Questions 11–20');
    expect(screen.queryByTestId('lisv2-part-tab-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('lisv2-part-tab-2')).toBeInTheDocument();

    // Toggle to Full Test: all 4 parts rendered, initialized on Part 2 via initialPartNumber
    fireEvent.click(fullTestBtn);
    expect(fullTestBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('lisv2-part-banner')).toHaveTextContent('Part 2');
    expect(screen.getByTestId('lisv2-part-tab-1')).toBeInTheDocument();
    expect(screen.getByTestId('lisv2-part-tab-4')).toBeInTheDocument();

    // Mobile & audio mode toggles preserved
    fireEvent.click(screen.getByRole('button', { name: 'Mobile (390px)' }));
    expect(screen.getByTestId('lisv2-studio-preview-frame')).toHaveAttribute('data-mobile', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Practice Controls' }));
    expect(screen.getByRole('button', { name: 'Practice Controls' })).toHaveAttribute('aria-pressed', 'true');

    // Closing restores focus to returnFocusRef
    fireEvent.click(screen.getByRole('button', { name: 'Close Preview' }));
    await waitFor(() => {
      expect(screen.queryByTestId('lisv2-studio-preview-overlay')).not.toBeInTheDocument();
      expect(document.activeElement).toBe(openBtn);
    });
  });

  it('omits the This Part / Full Test toggle when scopeMode is "part"', () => {
    const doc = createCanonical40QuestionListeningV2Document();

    render(
      <ListeningV2PreviewOverlay
        open
        draftId={doc.documentId}
        doc={doc}
        scopeMode="part"
        activePartNumber={1}
        onClose={() => {}}
      />,
    );

    expect(screen.queryByRole('button', { name: /This Part/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Full Test' })).not.toBeInTheDocument();
  });
});
