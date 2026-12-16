import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ListeningV2InAppImportTab } from './ListeningV2InAppImportTab';
import type { ListeningV2ImportTargetIntent } from '../../../services/listening-v2/import/listeningV2Import.types';
import type { ListeningV2ImportPartCheckpoint } from '../../../services/listening-v2/import/listeningV2ImportSession';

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

function makeReadyCheckpoint(cp: { partNumber: 1 | 2 | 3 | 4; cardId?: string; sourceText: string }, qNums: [number, number]): ListeningV2ImportPartCheckpoint {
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

  function renderTab(targetIntent: ListeningV2ImportTargetIntent = { mode: 'full-test' }, onApplyIr = vi.fn().mockResolvedValue(undefined)) {
    return {
      onApplyIr,
      ...render(
        <ListeningV2InAppImportTab
          targetIntent={targetIntent}
          applying={false}
          onBusyChange={vi.fn()}
          onReadyCountChange={vi.fn()}
          onSwitchToExternal={vi.fn()}
          onApplyIr={onApplyIr}
          onCancel={vi.fn()}
        />,
      ),
    };
  }

  it('renders Choose file and Answer key on the same top bar, opens/edits/closes the Answer key popover, and re-scopes on targetIntent change', async () => {
    const { rerender } = renderTab({ mode: 'full-test' });

    const fileInput = screen.getByTestId('lisv2-inapp-file-input');
    const silverTrigger = screen.getByTestId('lisv2-inapp-file-trigger');
    const answerKeyBtn = screen.getByTestId('lisv2-inapp-answer-key-btn');

    expect(fileInput).toHaveClass('lisv2-sr-only');
    expect(silverTrigger).toHaveClass('lisv2-file-silver-btn');
    expect(silverTrigger).toHaveTextContent('Choose file');
    expect(answerKeyBtn).toHaveTextContent('Answer key');
    expect(answerKeyBtn).toHaveAttribute('aria-expanded', 'false');
    expect(answerKeyBtn).not.toHaveAttribute('aria-haspopup');
    expect(screen.queryByTestId('lisv2-inapp-answer-key-disclosure')).not.toBeInTheDocument();
    expect(screen.queryByTestId('lisv2-inapp-answer-key-popover')).not.toBeInTheDocument();

    // Open Answer key popover, edit, and close with Done
    fireEvent.click(answerKeyBtn);
    expect(screen.getByTestId('lisv2-inapp-answer-key-popover')).toBeInTheDocument();
    expect(screen.getByLabelText('Full test answer key (Q1–40)')).toHaveAttribute('placeholder', '1. Taylor\n2. Deluxe\n11. B\n31. climate');

    fireEvent.change(screen.getByTestId('lisv2-inapp-answer-key-input'), {
      target: { value: '1. Alpha\n21. Gamma\n22. Delta' },
    });
    expect(answerKeyBtn).toHaveTextContent('Answer key · added');

    fireEvent.click(screen.getByTestId('lisv2-inapp-answer-key-done-btn'));
    expect(screen.queryByTestId('lisv2-inapp-answer-key-popover')).not.toBeInTheDocument();

    // Paste text & switch targetIntent to Part 3 slot
    fireEvent.change(screen.getByTestId('lisv2-inapp-source-input'), {
      target: { value: 'Student seminar discussion\nTopic: ___' },
    });
    expect(screen.getByTestId('lisv2-inapp-part-1')).toBeInTheDocument();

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

    await waitFor(() => expect(screen.getByTestId('lisv2-inapp-part-3')).toBeInTheDocument());

    // Open popover again and verify Escape closes it + label updated for Part 3
    fireEvent.click(screen.getByTestId('lisv2-inapp-answer-key-btn'));
    expect(screen.getByLabelText('Part 3 answer key (Q21–30)')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('lisv2-inapp-answer-key-popover')).not.toBeInTheDocument();

    sessionMocks.runListeningV2SequentialImport.mockResolvedValueOnce([]);
    fireEvent.click(screen.getByTestId('lisv2-inapp-run-btn'));
    await waitFor(() => expect(sessionMocks.runListeningV2SequentialImport).toHaveBeenCalledOnce());
    const callArg = sessionMocks.runListeningV2SequentialImport.mock.calls[0]?.[0];
    expect(callArg.checkpoints[0]?.partNumber).toBe(3);
    expect(callArg.checkpoints[0]?.filteredAnswerKey).toBe('21. Gamma\n22. Delta');
  });

  it('shows one unified frosted-blur loading overlay with % progression across OCR and Structuring and aborts cleanly via Stop', async () => {
    let ocrSignal: AbortSignal | undefined;
    let resolveOcr!: (value: { ok: true; channel: 'pdf-ocr'; ocrPageCount: number; text: string }) => void;
    let structSignal: AbortSignal | undefined;
    let resolveStruct!: (value: readonly ListeningV2ImportPartCheckpoint[]) => void;

    sessionMocks.extractListeningSourceFromFile.mockImplementationOnce((_file: File, options?: {
      signal?: AbortSignal;
      onOcrProgress?: (progress: { currentPage: number; totalPages: number; ocrPageIndex: number; totalOcrPages: number }) => void;
    }) => {
      ocrSignal = options?.signal;
      options?.onOcrProgress?.({ currentPage: 2, totalPages: 5, ocrPageIndex: 2, totalOcrPages: 5 });
      return new Promise((resolve) => {
        resolveOcr = resolve;
      });
    });

    sessionMocks.runListeningV2SequentialImport.mockImplementationOnce(({ checkpoints, deps }) => {
      structSignal = deps?.signal;
      return new Promise((resolve) => {
        resolveStruct = resolve;
      }).then(() => checkpoints);
    });

    renderTab({ mode: 'full-test' });
    fireEvent.change(screen.getByTestId('lisv2-inapp-file-input'), {
      target: { files: [new File(['%PDF-1.4'], 'scanned-test.pdf', { type: 'application/pdf' })] },
    });

    expect(await screen.findByTestId('lisv2-import-loading-overlay')).toBeInTheDocument();
    expect(screen.getByTestId('lisv2-import-progress-label')).toHaveTextContent('Reading PDF · page 2/5');
    expect(screen.getByTestId('lisv2-import-progress-percent')).toHaveTextContent('18%');
    expect(ocrSignal?.aborted).toBe(false);

    // Finish OCR -> transitions smoothly into Structuring in the same overlay
    resolveOcr({
      ok: true,
      channel: 'pdf-ocr',
      ocrPageCount: 5,
      text: 'PART 1\nQuestions 1-2\n1 ___\n2 ___\nPART 2\nQuestions 11-12\n11 ___\n12 ___',
    });

    await waitFor(() => {
      expect(screen.getByTestId('lisv2-import-progress-label')).toHaveTextContent('Structuring · Part 1 of 2');
    });
    expect(screen.getByTestId('lisv2-import-progress-percent')).toHaveTextContent('45%');

    // Single Stop button aborts structuring cleanly
    fireEvent.click(screen.getByTestId('lisv2-inapp-stop-btn'));
    expect(structSignal?.aborted).toBe(true);

    resolveStruct([]);
    await waitFor(() => {
      expect(screen.queryByTestId('lisv2-import-loading-overlay')).not.toBeInTheDocument();
    });
    expect(sessionMocks.toastInfo).toHaveBeenCalledWith('Structuring stopped.');
  });

  it('auto-chains .pdf OCR and .docx uploads into Result state without dumping raw extracted text, showing compact horizontal pill strip and ready summary', async () => {
    const { onApplyIr } = renderTab({ mode: 'full-test' });

    sessionMocks.extractListeningSourceFromFile.mockResolvedValueOnce({
      ok: true,
      channel: 'pdf-ocr',
      ocrPageCount: 2,
      text: '**PART 1**\nQuestions 1-2\n- Name: 1 ___\n- City: 2 ___\n**PART 2**\nQuestions 11-12\n11. Cafe\n12. Library\n**ANSWER KEY**\n1. Taylor\n2. Bristol\n11. A\n12. B',
    });
    sessionMocks.runListeningV2SequentialImport.mockImplementationOnce(async ({ checkpoints, onCheckpointUpdate }) => {
      const ready = checkpoints.map((cp: ListeningV2ImportPartCheckpoint) =>
        makeReadyCheckpoint(cp, cp.partNumber === 1 ? [1, 2] : [11, 12]),
      );
      onCheckpointUpdate(ready);
      return ready;
    });

    fireEvent.change(screen.getByTestId('lisv2-inapp-file-input'), {
      target: { files: [new File(['%PDF-1.4'], 'scanned-listening.pdf', { type: 'application/pdf' })] },
    });

    expect(await screen.findByTestId('lisv2-inapp-ready-banner')).toHaveTextContent('2 parts · 4 questions ready');
    expect(screen.getByTestId('lisv2-inapp-part-strip')).toBeInTheDocument();
    expect(screen.getByTestId('lisv2-inapp-part-1')).toHaveTextContent('Part 1 · 2 Q');
    expect(screen.getByTestId('lisv2-inapp-part-2')).toHaveTextContent('Part 2 · 2 Q');
    expect(screen.getByTestId('lisv2-inapp-answer-key-btn')).toHaveTextContent('Answer key · detected');

    // No raw text box or "View / edit extracted text" dump in Result state
    expect(screen.queryByTestId('lisv2-inapp-source-input')).not.toBeInTheDocument();
    expect(screen.queryByTestId('lisv2-inapp-source-disclosure')).not.toBeInTheDocument();
    expect(screen.queryByTestId('lisv2-inapp-run-btn')).not.toBeInTheDocument();

    const applyBtn = screen.getByTestId('lisv2-inapp-apply-btn');
    expect(applyBtn).toHaveTextContent('Apply (2)');
    fireEvent.click(applyBtn);
    await waitFor(() => expect(onApplyIr).toHaveBeenCalledOnce());
  });

  it('shows plain-English Briefing Card for failed Part 4, runs Part-only manual-retry, and enforces 2/2 retry budget with adaptive solutions', async () => {
    sessionMocks.extractListeningSourceFromFile.mockResolvedValueOnce({
      ok: true,
      channel: 'docx',
      text: [
        'PART 1\nQuestions 1-2\n1 ___\n2 ___',
        'PART 2\nQuestions 11-12\n11 ___\n12 ___',
        'PART 3\nQuestions 21-22\n21 ___\n22 ___',
        'PART 4\nQuestions 31-32\n31. Research topic ___\n32. Method ___',
      ].join('\n\n'),
    });

    sessionMocks.runListeningV2SequentialImport.mockImplementationOnce(async ({ checkpoints, onCheckpointUpdate }) => {
      const result: ListeningV2ImportPartCheckpoint[] = checkpoints.map((cp: ListeningV2ImportPartCheckpoint) => {
        if (cp.partNumber === 4) {
          return {
            ...cp,
            status: 'failed',
            attempts: 2,
            retriesUsed: 1,
            lastStrategy: 'targeted-repair',
            errorCode: 'invalid_note_block',
            errorMessage: '$.parts[0].groups[0].blocks[1]: invalid_note_block expected indent 0|1|2',
          };
        }
        const ranges: Record<number, [number, number]> = { 1: [1, 2], 2: [11, 12], 3: [21, 22] };
        return makeReadyCheckpoint(cp, ranges[cp.partNumber] ?? [1, 2]);
      });
      onCheckpointUpdate(result);
      return result;
    });

    renderTab({ mode: 'full-test' });
    fireEvent.change(screen.getByTestId('lisv2-inapp-file-input'), {
      target: { files: [new File(['docx'], 'full-test.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })] },
    });

    const card = await screen.findByTestId('lisv2-inapp-recovery-card-4');
    expect(card).toHaveTextContent('Part 4 needs a cleaner layout.');
    expect(card).toHaveTextContent('We kept 3 of 4 ready Parts and will not send those Parts again.');
    expect(screen.getByTestId('lisv2-inapp-retry-budget-4')).toHaveTextContent('1 of 2 retries left');

    // Paste JSON drawer is collapsed by default; technical schema jargon is tucked inside <details>
    expect(screen.queryByTestId('lisv2-inapp-recovery-json-4')).not.toBeInTheDocument();
    expect(screen.getByTestId('lisv2-inapp-technical-details-4')).not.toHaveAttribute('open');
    expect(screen.getByTestId('lisv2-inapp-apply-btn')).toHaveTextContent('Apply (3)');
    expect(screen.getByTestId('lisv2-inapp-apply-btn')).not.toBeDisabled();

    // Retry sends ONLY Part 4 in mode: 'manual-retry', and exhausting 2/2 removes Retry and reveals Edit Part 4 text
    sessionMocks.extractSingleListeningV2Part.mockImplementationOnce(async ({ checkpoint }) => ({
      ...checkpoint,
      status: 'failed' as const,
      attempts: 3,
      retriesUsed: 2,
      lastStrategy: 'clean-slate-rebuild' as const,
      errorCode: 'invalid_note_block',
      errorMessage: '$.parts[0].groups[0].blocks[1]: invalid_note_block',
    }));

    const retryBtn = screen.getByTestId('lisv2-inapp-retry-part-4');
    expect(retryBtn).toHaveTextContent('Try alternate rebuild (1 left)');
    fireEvent.click(retryBtn);

    await waitFor(() => expect(sessionMocks.extractSingleListeningV2Part).toHaveBeenCalledOnce());
    const retryArg = sessionMocks.extractSingleListeningV2Part.mock.calls[0]?.[0];
    expect(retryArg.checkpoint.partNumber).toBe(4);
    expect(retryArg.mode).toBe('manual-retry');

    await waitFor(() => {
      expect(screen.queryByTestId('lisv2-inapp-retry-part-4')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('lisv2-inapp-retry-budget-4')).toHaveTextContent('Retry limit reached (2/2)');
    expect(screen.getByTestId('lisv2-inapp-edit-source-4')).toHaveTextContent('Edit Part 4 text');
    expect(screen.getByTestId('lisv2-inapp-paste-json-toggle-4')).toHaveTextContent('Fix with External AI');

    // Expanding Fix with External AI reveals Part 4 prompt copy + JSON textarea
    fireEvent.click(screen.getByTestId('lisv2-inapp-paste-json-toggle-4'));
    expect(screen.getByTestId('lisv2-inapp-recovery-json-4')).toBeInTheDocument();

    // Editing Part 4 source snippet runs mode: 'edited-source' on ONLY Part 4 with edited text
    sessionMocks.extractSingleListeningV2Part.mockImplementationOnce(async ({ checkpoint }) =>
      makeReadyCheckpoint(checkpoint, [31, 32]),
    );

    fireEvent.click(screen.getByTestId('lisv2-inapp-edit-source-4'));
    const editArea = screen.getByTestId('lisv2-inapp-edit-source-input-4');
    fireEvent.change(editArea, { target: { value: 'PART 4\nQuestions 31-32\n31. Cleaned topic ___\n32. Cleaned method ___' } });
    fireEvent.click(screen.getByTestId('lisv2-inapp-reextract-edited-4'));

    await waitFor(() => expect(sessionMocks.extractSingleListeningV2Part).toHaveBeenCalledTimes(2));
    const editedArg = sessionMocks.extractSingleListeningV2Part.mock.calls[1]?.[0];
    expect(editedArg.checkpoint.partNumber).toBe(4);
    expect(editedArg.mode).toBe('edited-source');
    expect(editedArg.checkpoint.sourceText).toContain('Cleaned topic');

    expect(await screen.findByTestId('lisv2-inapp-ready-banner')).toHaveTextContent('4 parts · 8 questions ready');
    expect(screen.getByTestId('lisv2-inapp-apply-btn')).toHaveTextContent('Apply (4)');
  });
});
