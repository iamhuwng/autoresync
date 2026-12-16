import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ListeningV2InAppImportTab } from './ListeningV2InAppImportTab';
import type { ListeningV2ImportTargetIntent } from '../../../services/listening-v2/import/listeningV2Import.types';

const sessionMocks = vi.hoisted(() => ({
  extractListeningSourceFromFile: vi.fn(),
  runListeningV2SequentialImport: vi.fn(),
  extractSingleListeningV2Part: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  toastWarning: vi.fn(),
}));

vi.mock('../../../services/listening-v2/import/listeningV2ImportSession', async () => {
  const actual = await vi.importActual<typeof import('../../../services/listening-v2/import/listeningV2ImportSession')>(
    '../../../services/listening-v2/import/listeningV2ImportSession',
  );
  return {
    ...actual,
    extractListeningSourceFromFile: sessionMocks.extractListeningSourceFromFile,
    runListeningV2SequentialImport: sessionMocks.runListeningV2SequentialImport,
    extractSingleListeningV2Part: sessionMocks.extractSingleListeningV2Part,
  };
});

vi.mock('../../modern', () => ({
  toast: {
    success: sessionMocks.toastSuccess,
    error: sessionMocks.toastError,
    info: sessionMocks.toastInfo,
    warning: sessionMocks.toastWarning,
  },
}));

describe('ListeningV2InAppImportTab', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  function renderTab(targetIntent: ListeningV2ImportTargetIntent = { mode: 'full-test' }) {
    return render(
      <ListeningV2InAppImportTab
        targetIntent={targetIntent}
        applying={false}
        onBusyChange={vi.fn()}
        onReadyCountChange={vi.fn()}
        onSwitchToExternal={vi.fn()}
        onApplyIr={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
  }

  it('renders an accessible brushed-silver file trigger paired with a visually hidden file input and scanned PDF copy', () => {
    renderTab({ mode: 'full-test' });

    const fileInput = screen.getByTestId('lisv2-inapp-file-input');
    const silverTrigger = screen.getByTestId('lisv2-inapp-file-trigger');

    expect(fileInput).toHaveClass('lisv2-sr-only');
    expect(fileInput).toHaveAttribute('id', 'lisv2-inapp-file-input');
    expect(silverTrigger).toHaveClass('lisv2-file-silver-btn');
    expect(silverTrigger).toHaveAttribute('for', 'lisv2-inapp-file-input');
    expect(silverTrigger).toHaveTextContent('Choose file');
    expect(screen.getByText(/\(text or scanned\)/i)).toBeInTheDocument();
  });

  it('shows live scanned PDF AI OCR progress and lets the teacher stop OCR cleanly via AbortSignal', async () => {
    let capturedSignal: AbortSignal | undefined;
    let resolveExtraction!: (value: { ok: false; error: string; code: string }) => void;

    sessionMocks.extractListeningSourceFromFile.mockImplementation((_file: File, options?: {
      signal?: AbortSignal;
      onOcrProgress?: (progress: { currentPage: number; totalPages: number; ocrPageIndex: number; totalOcrPages: number }) => void;
    }) => {
      capturedSignal = options?.signal;
      options?.onOcrProgress?.({ currentPage: 2, totalPages: 5, ocrPageIndex: 2, totalOcrPages: 5 });
      return new Promise((resolve) => {
        resolveExtraction = resolve;
      });
    });

    renderTab({ mode: 'full-test' });

    const fileInput = screen.getByTestId('lisv2-inapp-file-input');
    const pdfFile = new File(['%PDF-1.4'], 'scanned-test.pdf', { type: 'application/pdf' });
    fireEvent.change(fileInput, { target: { files: [pdfFile] } });

    expect(await screen.findByTestId('lisv2-inapp-ocr-progress')).toHaveTextContent(
      'Reading scanned PDF with AI (page 2 of 5)…',
    );
    expect(screen.getByTestId('lisv2-inapp-file-trigger')).toHaveTextContent('Reading file…');

    fireEvent.click(screen.getByTestId('lisv2-inapp-ocr-stop-btn'));
    expect(capturedSignal?.aborted).toBe(true);

    resolveExtraction({ ok: false, error: 'PDF OCR cancelled.', code: 'aborted' });
    await waitFor(() => {
      expect(screen.queryByTestId('lisv2-inapp-ocr-progress')).not.toBeInTheDocument();
    });
    expect(sessionMocks.toastInfo).toHaveBeenCalledWith('Scanned PDF OCR stopped.');
    expect(screen.queryByTestId('lisv2-inapp-file-error')).not.toBeInTheDocument();
  });

  it('updates Answer Key label, placeholder, and staged single-part checkpoint scoping when targetIntent changes', async () => {
    const { rerender } = renderTab({ mode: 'full-test' });

    expect(screen.getByLabelText('Optional Full Test Answer Key (Q1–40)')).toHaveAttribute(
      'placeholder',
      '1. Taylor\n2. Deluxe\n11. B\n31. climate',
    );

    // Stage single-part text without explicit Part headings + full-test answer key
    fireEvent.change(screen.getByTestId('lisv2-inapp-source-input'), {
      target: { value: 'Student seminar discussion\nTopic: ___' },
    });
    fireEvent.change(screen.getByTestId('lisv2-inapp-answer-key-input'), {
      target: { value: '1. Alpha\n21. Gamma\n22. Delta' },
    });
    fireEvent.click(screen.getByTestId('lisv2-inapp-detect-parts-btn'));

    expect(screen.getByTestId('lisv2-inapp-part-1')).toBeInTheDocument();

    // Switch targetIntent to Single Empty Part -> Part 3
    rerender(
      <ListeningV2InAppImportTab
        targetIntent={{ mode: 'slot', targetSlot: 3 }}
        applying={false}
        onBusyChange={vi.fn()}
        onReadyCountChange={vi.fn()}
        onSwitchToExternal={vi.fn()}
        onApplyIr={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Optional Part 3 Answer Key (Q21–30)')).toHaveAttribute(
      'placeholder',
      '21. Taylor\n22. Deluxe',
    );
    await waitFor(() => {
      expect(screen.getByTestId('lisv2-inapp-part-3')).toBeInTheDocument();
    });

    // Running extraction now sends Part 3 with only Q21-30 scoped answer key
    sessionMocks.runListeningV2SequentialImport.mockResolvedValueOnce([]);
    fireEvent.click(screen.getByTestId('lisv2-inapp-run-btn'));
    await waitFor(() => expect(sessionMocks.runListeningV2SequentialImport).toHaveBeenCalledOnce());
    const callArg = sessionMocks.runListeningV2SequentialImport.mock.calls[0]?.[0];
    expect(callArg.checkpoints[0]?.partNumber).toBe(3);
    expect(callArg.checkpoints[0]?.filteredAnswerKey).toBe('21. Gamma\n22. Delta');

    // Standalone Part mode uses Part 1 (Q1-10)
    rerender(
      <ListeningV2InAppImportTab
        targetIntent={{ mode: 'standalone-part' }}
        applying={false}
        onBusyChange={vi.fn()}
        onReadyCountChange={vi.fn()}
        onSwitchToExternal={vi.fn()}
        onApplyIr={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Optional Part 1 Answer Key (Q1–10)')).toHaveAttribute(
      'placeholder',
      '1. Taylor\n2. Deluxe',
    );
  });

  it('automatically structures scanned PDF OCR output into ready Listening V2 Parts usable directly by the modal', async () => {
    const onApplyIr = vi.fn().mockResolvedValue(undefined);
    const onReadyCountChange = vi.fn();

    sessionMocks.extractListeningSourceFromFile.mockResolvedValueOnce({
      ok: true,
      channel: 'pdf-ocr',
      ocrPageCount: 2,
      text: [
        '**PART 1**',
        'Questions 1-2',
        'Complete the notes below.',
        '- Name: 1 ___',
        '- City: 2 ___',
        '**PART 2**',
        'Questions 11-12',
        'Label the map below.',
        '[Visual diagram/map present]',
        '11. Cafe',
        '12. Library',
        '**ANSWER KEY**',
        '1. Taylor',
        '2. Bristol',
        '11. A',
        '12. B',
      ].join('\n'),
    });

    sessionMocks.runListeningV2SequentialImport.mockImplementationOnce(async ({ checkpoints, onCheckpointUpdate }) => {
      const ready = checkpoints.map((cp) => ({
        ...cp,
        status: 'ready' as const,
        attempts: 1,
        questionCount: 2,
        questionNumbers: cp.partNumber === 1 ? [1, 2] : [11, 12],
        ir: {
          schema: 'lisv2-import-v1' as const,
          parts: [
            {
              partNumber: cp.partNumber,
              groups: [
                {
                  taskType: 'sentence-completion' as const,
                  instructions: 'Complete the sentences.',
                  items:
                    cp.partNumber === 1
                      ? [
                          { questionNumber: 1, template: 'Name: {{1}}' },
                          { questionNumber: 2, template: 'City: {{2}}' },
                        ]
                      : [
                          { questionNumber: 11, template: 'Cafe: {{11}}' },
                          { questionNumber: 12, template: 'Library: {{12}}' },
                        ],
                },
              ],
            },
          ],
          answerKey:
            cp.partNumber === 1
              ? { '1': { accepted: ['Taylor'] }, '2': { accepted: ['Bristol'] } }
              : { '11': { accepted: ['A'] }, '12': { accepted: ['B'] } },
        },
        source: 'workers-ai' as const,
      }));
      onCheckpointUpdate(ready);
      return ready;
    });

    render(
      <ListeningV2InAppImportTab
        targetIntent={{ mode: 'full-test' }}
        applying={false}
        onBusyChange={vi.fn()}
        onReadyCountChange={onReadyCountChange}
        onSwitchToExternal={vi.fn()}
        onApplyIr={onApplyIr}
        onCancel={vi.fn()}
      />,
    );

    const fileInput = screen.getByTestId('lisv2-inapp-file-input');
    const pdfFile = new File(['%PDF-1.4'], 'scanned-listening.pdf', { type: 'application/pdf' });
    fireEvent.change(fileInput, { target: { files: [pdfFile] } });

    await waitFor(() => expect(sessionMocks.runListeningV2SequentialImport).toHaveBeenCalledOnce());
    const runArg = sessionMocks.runListeningV2SequentialImport.mock.calls[0]?.[0];
    // Both Part 1 and map-containing Part 2 are automatically structured without external-AI lockout
    expect(runArg.checkpoints.map((c: { partNumber: number }) => c.partNumber)).toEqual([1, 2]);
    expect(runArg.answerKeyText).toContain('1. Taylor');
    expect(runArg.answerKeyText).toContain('11. A');

    // Above-the-fold ready banner & Apply Ready Parts (2) are immediately usable
    expect(await screen.findByTestId('lisv2-inapp-ready-banner')).toHaveTextContent(
      'Ready for Studio: 2 Part(s) (4 questions) structured.',
    );
    const applyBtn = screen.getByTestId('lisv2-inapp-apply-btn');
    expect(applyBtn).not.toBeDisabled();
    expect(applyBtn).toHaveTextContent('Apply Ready Parts (2)');

    fireEvent.click(applyBtn);
    await waitFor(() => expect(onApplyIr).toHaveBeenCalledOnce());
    expect(onApplyIr.mock.calls[0]?.[0]?.parts.map((p: { partNumber: number }) => p.partNumber)).toEqual([1, 2]);
  });

  it('scopes auto-structured multi-part scanned PDF to the chosen Single Empty Part slot', async () => {
    sessionMocks.extractListeningSourceFromFile.mockResolvedValueOnce({
      ok: true,
      channel: 'pdf-ocr',
      ocrPageCount: 2,
      text: 'PART ONE\nQuestions 1-10\n1 ___\nPART TWO\nQuestions 11-20\n11 ___',
    });
    sessionMocks.runListeningV2SequentialImport.mockResolvedValueOnce([]);

    renderTab({ mode: 'slot', targetSlot: 2 });

    const fileInput = screen.getByTestId('lisv2-inapp-file-input');
    fireEvent.change(fileInput, {
      target: { files: [new File(['%PDF-1.4'], 'full-scan.pdf', { type: 'application/pdf' })] },
    });

    await waitFor(() => expect(sessionMocks.runListeningV2SequentialImport).toHaveBeenCalledOnce());
    const runArg = sessionMocks.runListeningV2SequentialImport.mock.calls[0]?.[0];
    expect(runArg.checkpoints.map((c: { partNumber: number }) => c.partNumber)).toEqual([2]);
  });
});
