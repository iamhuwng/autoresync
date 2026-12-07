import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ListeningV2StudioPartsBar } from './ListeningV2StudioPartsBar';
import { createBlankListeningV2Document } from './listeningV2StudioFactories';
import { deriveListeningV2Numbers } from '../../../services/listening-v2/listeningV2Numbering.service';
import type { ListeningV2Document } from '../../../types/listeningV2.types';

vi.mock('../../../services/firebase', () => ({
  database: {},
}));

vi.mock('../../modern', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock('../../../services/listening-v2/listeningV2SlotDiagnostics.service', () => ({
  diagnoseListeningV2StudioSlots: vi.fn().mockResolvedValue([]),
}));

vi.mock('./ListeningV2PartLibraryModal', () => ({
  ListeningV2PartLibraryModal: ({
    open,
    onInsert,
  }: {
    open: boolean;
    onInsert: (
      doc: ListeningV2Document,
      pin: { partMaterialId: string; versionId: string; versionNumber: number },
    ) => void;
  }) =>
    open ? (
      <button
        type="button"
        onClick={() => {
          const libDoc = createBlankListeningV2Document('Library Part Title');
          onInsert(libDoc, {
            partMaterialId: 'lib_part_1',
            versionId: 'lib_part_1_v1',
            versionNumber: 1,
          });
        }}
      >
        Confirm Mock Library Insert
      </button>
    ) : null,
}));

describe('ListeningV2StudioPartsBar', () => {
  it('routes insertLibraryPartIntoSlot through a functional updater so unflushed edits are preserved and enforces a history barrier', () => {
    const renderDoc = createBlankListeningV2Document('Stale Render Title');
    const latestDoc: ListeningV2Document = {
      ...renderDoc,
      title: 'Fresh Unflushed Title',
    };

    let patchedDoc: ListeningV2Document | null = null;
    let receivedBarrier: boolean | undefined;

    const onPatchDocument = vi.fn((updater, options) => {
      receivedBarrier = options?.barrier;
      patchedDoc = updater(latestDoc);
    });
    const onSaveDocumentNow = vi.fn().mockResolvedValue(2);

    render(
      <ListeningV2StudioPartsBar
        scopeMode="full-test"
        ownerId="teacher_1"
        doc={renderDoc}
        numbering={deriveListeningV2Numbers(renderDoc)}
        activePartNumber={1}
        onSelectPart={vi.fn()}
        onPatchDocument={onPatchDocument}
        onSaveDocumentNow={onSaveDocumentNow}
      />,
    );

    // Conditional Library-pin banner is hidden when slot has no libraryPin
    expect(screen.queryByTestId('lisv2-slot-library-toolbar')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('lisv2-insert-library-part-btn'));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Mock Library Insert/i }));

    expect(onPatchDocument).toHaveBeenCalledTimes(1);
    expect(receivedBarrier).toBe(true);
    // Functional updater read latestDoc ('Fresh Unflushed Title'), NOT stale renderDoc!
    expect(patchedDoc?.title).toBe('Fresh Unflushed Title');
    expect(patchedDoc?.parts[0]?.libraryPin?.partMaterialId).toBe('lib_part_1');
    // Save reads latestDocRef when executed (undefined doc arg) with syncingAudioSlot
    expect(onSaveDocumentNow).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({
        silent: true,
        syncingAudioSlot: 1,
        source: 'system',
      }),
    );
  });

  it('shows conditional Library-pin banner only when libraryPin is present and supports Detach pin', () => {
    const baseDoc = createBlankListeningV2Document('Pinned Test');
    const pinnedDoc: ListeningV2Document = {
      ...baseDoc,
      parts: baseDoc.parts.map((part) =>
        part.partNumber === 1
          ? {
              ...part,
              libraryPin: {
                partMaterialId: 'lib_part_1',
                versionId: 'lib_part_1_v2',
                versionNumber: 2,
              },
            }
          : part,
      ) as unknown as ListeningV2Document['parts'],
    };

    let patchedDoc: ListeningV2Document | null = null;
    const onPatchDocument = vi.fn((updater) => {
      patchedDoc = updater(pinnedDoc);
    });

    render(
      <ListeningV2StudioPartsBar
        scopeMode="full-test"
        ownerId="teacher_1"
        doc={pinnedDoc}
        numbering={deriveListeningV2Numbers(pinnedDoc)}
        activePartNumber={1}
        onSelectPart={vi.fn()}
        onPatchDocument={onPatchDocument}
      />,
    );

    expect(screen.getByTestId('lisv2-slot-library-toolbar')).toBeInTheDocument();
    expect(screen.getByText(/Pinned Library Part · v2/i)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('lisv2-detach-library-pin-btn'));
    expect(patchedDoc?.parts[0]?.libraryPin).toBeUndefined();
  });

  it('remounts the Part Title input cleanly per Part tab and preserves custom titles across Parts 1–4', () => {
    const Harness: React.FC = () => {
      const [doc, setDoc] = React.useState<ListeningV2Document>(() => createBlankListeningV2Document('Cam 14 Test 1'));
      const [activePart, setActivePart] = React.useState<1 | 2 | 3 | 4>(1);
      return (
        <ListeningV2StudioPartsBar
          scopeMode="full-test"
          ownerId="teacher_1"
          doc={doc}
          numbering={deriveListeningV2Numbers(doc)}
          activePartNumber={activePart}
          onSelectPart={setActivePart}
          onPatchDocument={(updater) => setDoc((prev) => updater(prev))}
        />
      );
    };

    render(<Harness />);

    fireEvent.click(screen.getByRole('tab', { name: /Part 3/i }));
    const part3Input = screen.getByLabelText('Part Title') as HTMLInputElement;
    fireEvent.change(part3Input, { target: { value: 'Part 3: Cities Built by the Sea' } });
    expect(part3Input.value).toBe('Part 3: Cities Built by the Sea');

    fireEvent.click(screen.getByRole('tab', { name: /Part 4/i }));
    const part4Input = screen.getByLabelText('Part Title') as HTMLInputElement;
    expect(part4Input).not.toBe(part3Input);
    fireEvent.change(part4Input, { target: { value: 'Part 4: Marine Renewable Energy' } });
    expect(part4Input.value).toBe('Part 4: Marine Renewable Energy');

    // Switching back to Part 3 and Part 4 retains both custom titles
    fireEvent.click(screen.getByRole('tab', { name: /Part 3/i }));
    expect((screen.getByLabelText('Part Title') as HTMLInputElement).value).toBe('Part 3: Cities Built by the Sea');
    fireEvent.click(screen.getByRole('tab', { name: /Part 4/i }));
    expect((screen.getByLabelText('Part Title') as HTMLInputElement).value).toBe('Part 4: Marine Renewable Energy');
  });
});
