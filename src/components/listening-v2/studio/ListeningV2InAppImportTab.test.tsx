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

function makeReadyCheckpoint(cp: { partNumber: 1 | 2 | 3 | 4; cardId?: string; sourceText: string }, qNums: [number, number]) {
  const [q1, q2] = qNums;
  return {
    ...cp,
    status: 'ready' as const,
    attempts: 1,
    questionCount: 2,
    questionNumbers: [q1, q2],
    ir: {
      schema: 'lisv2-import-v1' as const,
      parts: [
        {
          partNumber: cp.partNumber,
          groups: [
            {
              taskType: 'sentence-completion' as const,
              instructions: 'Complete the sentences.',
              items: [
                { questionNumber: q1, template: `Item A: {{${q1}}}` },
                { questionNumber: q2, template: `Item B: {{${q2}}}` },
              ],
            },
          ],
        },
      ],
      answerKey: {
        [String(q1)]: { accepted: ['Taylor'] },
        [String(q2)]: { accepted: ['Bristol'] },
      },
    },
    source: 'workers-ai' as const,
  };
}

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

  it('renders an accessible brushed-silver file trigger paired with a visually hidden file input and no manual Detect Parts button', () => {
    renderTab({ mode: 'full-test' });

    const fileInput = screen.getByTestId('lisv2-inapp-file-input');
    const silverTrigger = screen.getByTestId('lisv2-inapp-file-trigger');

    expect(fileInput).toHaveClass('lisv2-sr-only');
    expect(fileInput).toHaveAttribute('id', 'lisv2-inapp-file-input');
    expect(silverTrigger).toHaveClass('lisv2-file-silver-btn');
    expect(silverTrigger).toHaveAttribute('for', 'lisv2-inapp-file-input');
    expect(silverTrigger).toHaveTextContent('Choose file');
    expect(screen.getByText('.pdf · .docx · .txt · .md')).toBeInTheDocument();
    expect(screen.queryByTestId('lisv2-inapp-detect-parts-btn')).not.toBeInTheDocument();
    expect(screen.getByTestId('lisv2-inapp-answer-key-disclosure')).not.toHaveAttribute('open');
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

    expect(await screen.findByTestId('lisv2-inapp-ocr-progress')).toHaveTextContent('Reading PDF · page 2/5…');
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

  it('auto-detects pasted text without Detect Parts and re-scopes Answer Key label, placeholder, and checkpoint range on targetIntent change', async () => {
    const { rerender } = renderTab({ mode: 'full-test' });

    expect(screen.getByLabelText('Full test answer key (Q1–40)')).toHaveAttribute(
      'placeholder',
      '1. Taylor\n2. Deluxe\n11. B\n31. climate',
    );

    // Paste single-part text without explicit Part headings + full-test answer key (auto-detects immediately)
    fireEvent.change(screen.getByTestId('lisv2-inapp-source-input'), {
      target: { value: 'Student seminar discussion\nTopic: ___' },
    });
    fireEvent.change(screen.getByTestId('lisv2-inapp-answer-key-input'), {
      target: { value: '1. Alpha\n21. Gamma\n22. Delta' },
    });

    expect(screen.getByTestId('lisv2-inapp-part-1')).toBeInTheDocument();
    expect(screen.queryByTestId('lisv2-inapp-paste-json-toggle-1')).not.toBeInTheDocument();

    // Switch targetIntent to Single part -> Part 3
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

    expect(screen.getByLabelText('Part 3 answer key (Q21–30)')).toHaveAttribute(
      'placeholder',
      '21. Taylor\n22. Deluxe',
    );
    await waitFor(() => {
      expect(screen.getByTestId('lisv2-inapp-part-3')).toBeInTheDocument();
    });

    sessionMocks.runListeningV2SequentialImport.mockResolvedValueOnce([]);
    fireEvent.click(screen.getByTestId('lisv2-inapp-run-btn'));
    await waitFor(() => expect(sessionMocks.runListeningV2SequentialImport).toHaveBeenCalledOnce());
    const callArg = sessionMocks.runListeningV2SequentialImport.mock.calls[0]?.[0];
    expect(callArg.checkpoints[0]?.partNumber).toBe(3);
    expect(callArg.checkpoints[0]?.filteredAnswerKey).toBe('21. Gamma\n22. Delta');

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
    expect(screen.getByLabelText('Part 1 answer key (Q1–10)')).toHaveAttribute(
      'placeholder',
      '1. Taylor\n2. Deluxe',
    );
  });

  it('auto-structures scanned PDF OCR output, collapses extracted text into <details>, and hides Extract once all parts are ready', async () => {
    const onApplyIr = vi.fn().mockResolvedValue(undefined);
    const onReadyCountChange = vi.fn();

    sessionMocks.extractListeningSourceFromFile.mockResolvedValueOnce({
      ok: true,
      channel: 'pdf-ocr',
      ocrPageCount: 2,
      text: [
        '**PART 1**',
        'Questions 1-2',
        '- Name: 1 ___',
        '- City: 2 ___',
        '**PART 2**',
        'Questions 11-12',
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
      const ready = checkpoints.map((cp: { partNumber: 1 | 2 | 3 | 4; cardId?: string; sourceText: string }) =>
        makeReadyCheckpoint(cp, cp.partNumber === 1 ? [1, 2] : [11, 12]),
      );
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
    fireEvent.change(fileInput, {
      target: { files: [new File(['%PDF-1.4'], 'scanned-listening.pdf', { type: 'application/pdf' })] },
    });

    await waitFor(() => expect(sessionMocks.runListeningV2SequentialImport).toHaveBeenCalledOnce());
    const runArg = sessionMocks.runListeningV2SequentialImport.mock.calls[0]?.[0];
    expect(runArg.checkpoints.map((c: { partNumber: number }) => c.partNumber)).toEqual([1, 2]);
    expect(runArg.answerKeyText).toContain('1. Taylor');

    const sourceDisclosure = screen.getByTestId('lisv2-inapp-source-disclosure');
    expect(sourceDisclosure).not.toHaveAttribute('open');
    expect(screen.getByTestId('lisv2-inapp-file-name')).toHaveTextContent('scanned-listening.pdf');
    expect(await screen.findByTestId('lisv2-inapp-ready-banner')).toHaveTextContent('2 parts · 4 questions ready');

    // All staged parts are ready -> Extract button is hidden so primary Apply (2) stands alone
    expect(screen.queryByTestId('lisv2-inapp-run-btn')).not.toBeInTheDocument();
    const applyBtn = screen.getByTestId('lisv2-inapp-apply-btn');
    expect(applyBtn).not.toBeDisabled();
    expect(applyBtn).toHaveTextContent('Apply (2)');

    fireEvent.click(applyBtn);
    await waitFor(() => expect(onApplyIr).toHaveBeenCalledOnce());
    expect(onApplyIr.mock.calls[0]?.[0]?.parts.map((p: { partNumber: number }) => p.partNumber)).toEqual([1, 2]);
  });

  it('auto-structures regular .docx and .txt uploads immediately and collapses extracted text', async () => {
    sessionMocks.extractListeningSourceFromFile.mockResolvedValueOnce({
      ok: true,
      channel: 'docx',
      text: 'PART 1\nQuestions 1-2\n1. Name ___\n2. City ___',
    });

    sessionMocks.runListeningV2SequentialImport.mockImplementationOnce(async ({ checkpoints, onCheckpointUpdate }) => {
      const ready = checkpoints.map((cp: { partNumber: 1 | 2 | 3 | 4; cardId?: string; sourceText: string }) =>
        makeReadyCheckpoint(cp, [1, 2]),
      );
      onCheckpointUpdate(ready);
      return ready;
    });

    renderTab({ mode: 'full-test' });

    const fileInput = screen.getByTestId('lisv2-inapp-file-input');
    fireEvent.change(fileInput, {
      target: {
        files: [
          new File(['docx-bytes'], 'listening-test.docx', {
            type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          }),
        ],
      },
    });

    await waitFor(() => expect(sessionMocks.runListeningV2SequentialImport).toHaveBeenCalledOnce());
    expect(screen.getByTestId('lisv2-inapp-source-disclosure')).not.toHaveAttribute('open');
    expect(await screen.findByTestId('lisv2-inapp-ready-banner')).toHaveTextContent('1 part · 2 questions ready');
    expect(screen.getByTestId('lisv2-inapp-apply-btn')).toHaveTextContent('Apply (1)');
  });

  it('scopes auto-structured multi-part scanned PDF to the chosen Single part slot', async () => {
    sessionMocks.extractListeningSourceFromFile.mockResolvedValueOnce({
      ok: true,
      channel: 'pdf-ocr',
      ocrPageCount: 2,
      text: 'PART ONE\nQuestions 1-10\n1 ___\nPART TWO\nQuestions 11-20\n11 ___',
    });
    sessionMocks.runListeningV2SequentialImport.mockResolvedValueOnce([]);

    renderTab({ mode: 'slot', targetSlot: 2 });

    fireEvent.change(screen.getByTestId('lisv2-inapp-file-input'), {
      target: { files: [new File(['%PDF-1.4'], 'full-scan.pdf', { type: 'application/pdf' })] },
    });

    await waitFor(() => expect(sessionMocks.runListeningV2SequentialImport).toHaveBeenCalledOnce());
    const runArg = sessionMocks.runListeningV2SequentialImport.mock.calls[0]?.[0];
    expect(runArg.checkpoints.map((c: { partNumber: number }) => c.partNumber)).toEqual([2]);
  });

  it('hides Paste JSON on pending rows and exposes Retry and Paste JSON recovery only when a part fails', async () => {
    sessionMocks.runListeningV2SequentialImport.mockImplementationOnce(async ({ checkpoints, onCheckpointUpdate }) => {
      const failed = checkpoints.map((cp: { partNumber: 1 | 2 | 3 | 4; cardId?: string; sourceText: string }) => ({
        ...cp,
        status: 'failed' as const,
        attempts: 1,
        errorMessage: 'Malformed JSON from model.',
      }));
      onCheckpointUpdate(failed);
      return failed;
    });

    renderTab({ mode: 'full-test' });

    fireEvent.change(screen.getByTestId('lisv2-inapp-source-input'), {
      target: { value: 'PART 1\nQuestions 1-10\n1. Booking name: ___' },
    });

    // Pending row: no Paste JSON or Retry buttons cluttering the row
    expect(screen.getByTestId('lisv2-inapp-part-1')).toBeInTheDocument();
    expect(screen.queryByTestId('lisv2-inapp-paste-json-toggle-1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('lisv2-inapp-retry-part-1')).not.toBeInTheDocument();

    // Run extraction -> fails -> Retry & Paste JSON recovery actions appear
    fireEvent.click(screen.getByTestId('lisv2-inapp-run-btn'));
    expect(await screen.findByTestId('lisv2-inapp-retry-part-1')).toHaveTextContent('Retry');
    expect(screen.getByTestId('lisv2-inapp-paste-json-toggle-1')).toHaveTextContent('Paste JSON');
    expect(screen.getByTestId('lisv2-part-copy-fix-prompt-1')).toHaveTextContent('Fix prompt');
  });
});
