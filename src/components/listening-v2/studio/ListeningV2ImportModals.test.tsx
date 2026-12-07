import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toast } from '../../modern';
import { createEmptyListeningV2Document } from '../../../types/listeningV2.types';
import type { ListeningV2DraftRecord } from '../../../services/listening-v2/listeningV2Repository.service';
import * as importSession from '../../../services/listening-v2/import/listeningV2ImportSession';
import { ListeningV2StudioShell } from './ListeningV2StudioShell';
import { ListeningV2TranscriptImportModal } from './ListeningV2TranscriptImportModal';

vi.mock('../../../services/firebase', () => ({
  database: {},
}));

function openImportFromOverflow() {
  fireEvent.click(screen.getByTestId('lisv2-studio-overflow-btn'));
  fireEvent.click(screen.getByTestId('lisv2-studio-import-btn'));
}

function openTranscriptImportFromDrawer() {
  const showSidebarBtn = screen.queryByTestId('lisv2-show-sidebar-btn');
  if (showSidebarBtn) {
    fireEvent.click(showSidebarBtn);
  }
  fireEvent.click(screen.getByTestId('lisv2-open-transcript-import-btn'));
}

function makeEmptyDraft(): ListeningV2DraftRecord {
  return {
    testId: 'draft-import-test',
    ownerId: 'teacher-1',
    document: createEmptyListeningV2Document({ documentId: 'draft-import-test', title: 'Import QA Test' }),
    revision: 1,
    updatedAt: Date.now(),
  };
}

const singleTranscriptJson = JSON.stringify({ schema: 'lisv2-transcript-v1', segments: [{ startSeconds: 0, text: 'Single Part' }] });

function multiTranscriptJson(...partNumbers: number[]) {
  return JSON.stringify({
    schema: 'lisv2-transcript-multi-v1',
    parts: partNumbers.map((partNumber) => ({ partNumber, segments: [{ startSeconds: 0, text: `New Part ${partNumber}` }] })),
  });
}

function pasteTranscriptJson(value: string) {
  fireEvent.change(screen.getByTestId('lisv2-transcript-import-input'), { target: { value } });
}

const VALID_PART_1_JSON = JSON.stringify({
  schema: 'lisv2-import-v1',
  parts: [
    {
      partNumber: 1,
      title: 'Part 1: Booking',
      groups: [
        {
          taskType: 'form-completion',
          instructions: 'Write ONE WORD ONLY.',
          wordLimitRule: 'one-word-only',
          formTitle: 'Hotel Booking',
          rows: [
            { label: 'Guest', template: 'Mr {{1}}' },
            { label: 'Room', template: '{{2}} suite' },
          ],
        },
      ],
    },
  ],
  answerKey: {
    '1': { accepted: ['Taylor'] },
    // Question 2 intentionally omitted to test missing-key preview & Review Issues
  },
});

describe('ListeningV2 Studio Import & Transcript Import Modals', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('announces toast.success ONLY after saveDocumentNow resolves (never on save rejection) and tracks actions', async () => {
    const successSpy = vi.spyOn(toast, 'success').mockImplementation(() => 't1');
    const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => 't2');
    const onTrackAction = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const onSaveDraft = vi
      .fn()
      .mockRejectedValueOnce(new Error('Network write failed'))
      .mockResolvedValueOnce({ ...makeEmptyDraft(), revision: 2 });

    render(
      <ListeningV2StudioShell
        testId="draft-import-test"
        initialDraft={makeEmptyDraft()}
        onBackToMaterials={vi.fn()}
        onSaveDraft={onSaveDraft}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
        onTrackAction={onTrackAction}
      />,
    );

    // Open Import modal via overflow menu
    openImportFromOverflow();
    expect(screen.getByTestId('lisv2-import-modal')).toBeInTheDocument();
    expect(onTrackAction).toHaveBeenCalledWith('listeningV2StudioImportOpen', expect.any(Object));

    // Copy Prompt
    fireEvent.click(screen.getByTestId('lisv2-import-copy-prompt-btn'));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(successSpy).toHaveBeenCalledWith('Import prompt copied to clipboard.');
    expect(onTrackAction).toHaveBeenCalledWith('listeningV2StudioImportCopyPrompt', expect.any(Object));
    successSpy.mockClear();

    // Paste JSON with 1 missing key; verify no provisional banner
    fireEvent.change(screen.getByTestId('lisv2-import-json-input'), {
      target: { value: VALID_PART_1_JSON },
    });
    expect(screen.getByTestId('lisv2-import-preview-summary')).toHaveTextContent('Missing keys: 1');
    expect(screen.queryByText(/provisional/i)).not.toBeInTheDocument();

    // First apply fails save -> toast.success MUST NOT fire, modal stays open
    fireEvent.click(screen.getByTestId('lisv2-import-apply-btn'));
    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith('Network write failed'));
    expect(successSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId('lisv2-import-modal')).toBeInTheDocument();

    // Second apply succeeds -> toast.success fires after save resolves, modal closes
    fireEvent.click(screen.getByTestId('lisv2-import-apply-btn'));
    await waitFor(() =>
      expect(successSpy).toHaveBeenCalledWith('Imported 2 question(s) across 1 Part(s).'),
    );
    expect(onTrackAction).toHaveBeenCalledWith(
      'listeningV2StudioImportApply',
      expect.objectContaining({ questionCount: 2, missingAnswerCount: 1 }),
    );
    expect(screen.queryByTestId('lisv2-import-modal')).not.toBeInTheDocument();
    expect(screen.getByTestId('lisv2-studio-question-count')).toHaveTextContent('2 of 40 questions');
  });

  it('imports transcript JSON preserving startSeconds: 0 order and requires explicit replace confirmation', async () => {
    const successSpy = vi.spyOn(toast, 'success').mockImplementation(() => 't1');
    const onTrackAction = vi.fn();

    const onSaveDraft = vi
      .fn()
      .mockRejectedValueOnce(new Error('Transcript save failed'))
      .mockImplementation(async (doc) => ({ ...makeEmptyDraft(), document: doc, revision: 2 }));

    render(
      <ListeningV2StudioShell
        testId="draft-import-test"
        initialDraft={makeEmptyDraft()}
        onBackToMaterials={vi.fn()}
        onSaveDraft={onSaveDraft}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
        onTrackAction={onTrackAction}
      />,
    );

    // Open Transcript Import modal from Transcript Drawer
    openTranscriptImportFromDrawer();
    expect(screen.getByTestId('lisv2-transcript-import-modal')).toBeInTheDocument();

    // Reject invalid endSeconds < startSeconds
    fireEvent.change(screen.getByTestId('lisv2-transcript-import-input'), {
      target: {
        value: JSON.stringify({
          schema: 'lisv2-transcript-v1',
          segments: [{ startSeconds: 20, endSeconds: 10, text: 'Invalid' }],
        }),
      },
    });
    expect(screen.getByTestId('lisv2-transcript-import-errors')).toBeInTheDocument();
    expect(screen.getByTestId('lisv2-transcript-apply-btn')).toBeDisabled();

    // Apply valid untimed transcript (startSeconds: 0): first save rejects -> NO toast.success!
    fireEvent.change(screen.getByTestId('lisv2-transcript-import-input'), {
      target: {
        value: JSON.stringify({
          schema: 'lisv2-transcript-v1',
          segments: [
            { startSeconds: 0, speaker: 'Host', text: 'Welcome everyone.' },
            { startSeconds: 0, speaker: 'Guest', text: '   ' },
            { startSeconds: 0, speaker: 'Guest', text: 'Glad to be here.' },
          ],
        }),
      },
    });
    fireEvent.click(screen.getByTestId('lisv2-transcript-apply-btn'));
    await waitFor(() => expect(onSaveDraft).toHaveBeenCalledTimes(1));
    expect(successSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId('lisv2-transcript-import-modal')).toBeInTheDocument();

    // Retry succeeds -> toast.success fires after save resolves
    fireEvent.click(screen.getByTestId('lisv2-transcript-apply-btn'));
    await waitFor(() =>
      expect(successSpy).toHaveBeenCalledWith('Imported 2 transcript segment(s) into Part 1.'),
    );
    expect(screen.getByTestId('lisv2-transcript-count')).toHaveTextContent('(2)');

    // Re-open when segments exist -> requires explicit replace confirmation
    openTranscriptImportFromDrawer();
    fireEvent.change(screen.getByTestId('lisv2-transcript-import-input'), {
      target: {
        value: JSON.stringify({
          schema: 'lisv2-transcript-v1',
          segments: [{ startSeconds: 5, speaker: 'Host', text: 'Replacement line.' }],
        }),
      },
    });
    expect(screen.getByTestId('lisv2-transcript-apply-btn')).toBeDisabled();
    fireEvent.click(screen.getByTestId('lisv2-transcript-replace-confirm'));
    expect(screen.getByTestId('lisv2-transcript-apply-btn')).not.toBeDisabled();
    fireEvent.click(screen.getByTestId('lisv2-transcript-apply-btn'));
    await waitFor(() =>
      expect(screen.getByTestId('lisv2-transcript-count')).toHaveTextContent('(1)'),
    );
  });

  it('blocks Escape and backdrop dismissal while import save is in flight', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => 't1');
    let resolveSave!: (rec: ListeningV2DraftRecord) => void;
    const onSaveDraft = vi.fn(
      () =>
        new Promise<ListeningV2DraftRecord>((resolve) => {
          resolveSave = resolve;
        }),
    );

    render(
      <ListeningV2StudioShell
        testId="draft-import-test"
        initialDraft={makeEmptyDraft()}
        onBackToMaterials={vi.fn()}
        onSaveDraft={onSaveDraft}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
      />,
    );

    openImportFromOverflow();
    fireEvent.change(screen.getByTestId('lisv2-import-json-input'), {
      target: { value: VALID_PART_1_JSON },
    });
    fireEvent.click(screen.getByTestId('lisv2-import-apply-btn'));

    // Try dismissing via Escape & backdrop while save is pending
    await waitFor(() => expect(onSaveDraft).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('dialog', { name: 'Import Listening V2 JSON' }));
    expect(screen.getByTestId('lisv2-import-modal')).toBeInTheDocument();

    resolveSave({ ...makeEmptyDraft(), revision: 2 });
    await waitFor(() => expect(screen.queryByTestId('lisv2-import-modal')).not.toBeInTheDocument());
  });

  it('switches to In-App Text Import tab, uploads file, runs sequential extraction, and announces toast.success only after save resolves', async () => {
    const successSpy = vi.spyOn(toast, 'success').mockImplementation(() => 't1');
    const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => 't2');
    const onTrackAction = vi.fn();

    vi.spyOn(importSession, 'extractListeningSourceFromFile').mockResolvedValue({
      ok: true,
      text: 'Part 1: Booking\nGuest: {{1}}\nRoom: {{2}}\n\nAnswer Key:\n1. Taylor',
      channel: 'pdf',
    });
    vi.spyOn(importSession, 'runListeningV2SequentialImport').mockImplementation(
      async ({ checkpoints, onCheckpointUpdate }) => {
        const ready = checkpoints.map((cp) => ({
          ...cp,
          status: 'ready' as const,
          attempts: 1,
          questionCount: 2,
          source: 'workers-ai' as const,
          ir: JSON.parse(VALID_PART_1_JSON),
        }));
        onCheckpointUpdate(ready);
        return ready;
      },
    );

    const onSaveDraft = vi
      .fn()
      .mockRejectedValueOnce(new Error('Draft write failed'))
      .mockResolvedValueOnce({ ...makeEmptyDraft(), revision: 2 });

    render(
      <ListeningV2StudioShell
        testId="draft-import-test"
        initialDraft={makeEmptyDraft()}
        onBackToMaterials={vi.fn()}
        onSaveDraft={onSaveDraft}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
        onTrackAction={onTrackAction}
      />,
    );

    openImportFromOverflow();
    fireEvent.click(screen.getByTestId('lisv2-import-tab-inapp'));
    expect(screen.getByTestId('lisv2-inapp-import-tab')).toBeInTheDocument();
    expect(onTrackAction).toHaveBeenCalledWith('listeningV2StudioImportSwitchTab', { tab: 'in-app' });

    const file = new File(['Part 1 PDF content'], 'sample.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByTestId('lisv2-inapp-file-input'), {
      target: { files: [file] },
    });
    await waitFor(() =>
      expect(screen.getByTestId('lisv2-inapp-file-name')).toHaveTextContent('sample.pdf'),
    );
    expect(screen.getByTestId('lisv2-inapp-part-1')).toBeInTheDocument();
    expect(screen.getByTestId('lisv2-inapp-answer-key-input')).toHaveValue('1. Taylor');

    fireEvent.click(screen.getByTestId('lisv2-inapp-run-btn'));
    await waitFor(() =>
      expect(screen.getByTestId('lisv2-inapp-part-1')).toHaveTextContent('Ready (2 Q)'),
    );
    successSpy.mockClear();

    // First apply rejects -> toast.success must NOT fire
    fireEvent.click(screen.getByTestId('lisv2-inapp-apply-btn'));
    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith('Draft write failed'));
    expect(successSpy).not.toHaveBeenCalled();

    // Second apply resolves -> toast.success fires after save resolves
    fireEvent.click(screen.getByTestId('lisv2-inapp-apply-btn'));
    await waitFor(() =>
      expect(successSpy).toHaveBeenCalledWith('Imported 2 question(s) across 1 Part(s).'),
    );
    expect(onTrackAction).toHaveBeenCalledWith(
      'listeningV2StudioInAppImportApply',
      expect.objectContaining({ partCount: 1, questionCount: 2 }),
    );
    expect(screen.queryByTestId('lisv2-import-modal')).not.toBeInTheDocument();
  });

  it('invalidates ready checkpoints when source text is edited and preserves ready checkpoints across tab switches', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => 't1');
    vi.spyOn(importSession, 'runListeningV2SequentialImport').mockImplementation(
      async ({ checkpoints, onCheckpointUpdate }) => {
        const ready = checkpoints.map((cp) => ({
          ...cp,
          status: 'ready' as const,
          attempts: 1,
          questionCount: 2,
          source: 'workers-ai' as const,
          ir: JSON.parse(VALID_PART_1_JSON),
        }));
        onCheckpointUpdate(ready);
        return ready;
      },
    );

    render(
      <ListeningV2StudioShell
        testId="draft-import-test"
        initialDraft={makeEmptyDraft()}
        onBackToMaterials={vi.fn()}
        onSaveDraft={vi.fn().mockResolvedValue({ ...makeEmptyDraft(), revision: 2 })}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
      />,
    );

    openImportFromOverflow();
    fireEvent.click(screen.getByTestId('lisv2-import-tab-inapp'));
    fireEvent.change(screen.getByTestId('lisv2-inapp-source-input'), { target: { value: 'Part 1: Booking' } });
    fireEvent.click(screen.getByTestId('lisv2-inapp-run-btn'));
    await waitFor(() => expect(screen.getByTestId('lisv2-inapp-apply-btn')).not.toBeDisabled());

    // Switch to External tab and back -> ready checkpoint is preserved!
    fireEvent.click(screen.getByTestId('lisv2-import-tab-external'));
    fireEvent.click(screen.getByTestId('lisv2-import-tab-inapp'));
    expect(screen.getByTestId('lisv2-inapp-apply-btn')).not.toBeDisabled();

    // Edit source text -> stale checkpoints are invalidated and Apply is disabled!
    fireEvent.change(screen.getByTestId('lisv2-inapp-source-input'), { target: { value: 'Part 4: New Lecture' } });
    expect(screen.getByTestId('lisv2-inapp-apply-btn')).toBeDisabled();
  });

  it('renders empty-draft start panel, supports per-Part CTA, plain-script transcript paste, confirm-on-close, and ReviewIssuesPanel session import notes', async () => {
    const successSpy = vi.spyOn(toast, 'success').mockImplementation(() => 't1');
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const onSaveDraft = vi.fn(async (doc) => ({ ...makeEmptyDraft(), document: doc, revision: 2 }));

    render(
      <ListeningV2StudioShell
        testId="draft-import-test"
        initialDraft={makeEmptyDraft()}
        onBackToMaterials={vi.fn()}
        onSaveDraft={onSaveDraft}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
      />,
    );

    // 1. Empty-draft start panel shows 3 choices
    expect(screen.getByTestId('lisv2-studio-empty-start-panel')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('lisv2-empty-start-external-btn'));
    expect(screen.getByTestId('lisv2-import-modal')).toBeInTheDocument();

    // 2. Paste 2-Part JSON where Part 1 has AI note + duplicate non-reusable answer (two-tier) and Part 2 is malformed
    const partialAndNotesJson = JSON.stringify({
      schema: 'lisv2-import-v1',
      parts: [
        {
          partNumber: 1,
          title: 'Part 1',
          groups: [
            {
              taskType: 'matching',
              instructions: 'Match items.',
              layout: 'drag-bank',
              allowReuse: false,
              optionBankTitle: 'Choices',
              options: [
                { label: 'A', text: 'One' },
                { label: 'B', text: 'Two' },
              ],
              items: [
                { questionNumber: 1, prompt: 'First' },
                { questionNumber: 2, prompt: 'Second' },
              ],
            },
          ],
        },
        {
          partNumber: 2,
          groups: [{ taskType: 'broken-type', instructions: 'Bad' }],
        },
      ],
      answerKey: {
        '1': { accepted: ['A'] },
        '2': { accepted: ['a'] },
      },
      notes: ['Q1: Verify audio pronunciation'],
    });
    fireEvent.change(screen.getByTestId('lisv2-import-json-input'), {
      target: { value: partialAndNotesJson },
    });

    expect(screen.getByTestId('lisv2-import-apply-btn')).toHaveTextContent('Apply 1 of 2 Parts');
    expect(screen.getByTestId('lisv2-part-notes-1')).toHaveTextContent('Verify audio pronunciation');

    // Copy fix prompt for failed Part 2
    fireEvent.click(screen.getByTestId('lisv2-part-copy-fix-prompt-2'));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));

    // Closing with ready-but-unapplied Part prompts confirm-on-close
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByTestId('lisv2-import-close-confirm')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

    // Apply Part 1 -> ReviewIssuesPanel surfaces session-only answer review + AI note
    fireEvent.click(screen.getByTestId('lisv2-import-apply-btn'));
    await waitFor(() => expect(screen.queryByTestId('lisv2-import-modal')).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /Review Issues/i }));
    expect(screen.getByTestId('lisv2-studio-import-review-section')).toBeInTheDocument();
    expect(screen.getByTestId('lisv2-studio-import-review-section')).toHaveTextContent('Verify audio pronunciation');
    fireEvent.click(screen.getByTestId('lisv2-import-session-issue-0'));
    expect(screen.queryByTestId('lisv2-studio-review-panel')).not.toBeInTheDocument();

    // 3. Plain-script transcript paste converts speaker lines deterministically
    openTranscriptImportFromDrawer();
    fireEvent.click(screen.getByTestId('lisv2-transcript-mode-plain'));
    fireEvent.change(screen.getByTestId('lisv2-transcript-plain-input'), {
      target: { value: 'Host: Hello world.\nGuest: Thanks for having me.' },
    });
    expect(screen.getByTestId('lisv2-transcript-import-preview')).toHaveTextContent('2 spoken segment(s)');
    fireEvent.click(screen.getByTestId('lisv2-transcript-apply-btn'));
    await waitFor(() =>
      expect(successSpy).toHaveBeenCalledWith('Imported 2 transcript segment(s) into Part 1.'),
    );
  });

  it('keeps confirm-on-close open on second Escape, renders Part answerReviews, focuses jump target, clears stale detected key, and keeps routed External AI recovery inline (P1-3, P2-2, P2-5)', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => 't1');
    const runSpy = vi.spyOn(importSession, 'runListeningV2SequentialImport').mockImplementation(
      async ({ checkpoints, onCheckpointUpdate }) => {
        const ready = checkpoints.map((cp) => ({
          ...cp,
          status: 'ready' as const,
          attempts: 1,
          questionCount: 2,
          source: 'workers-ai' as const,
          ir: JSON.parse(VALID_PART_1_JSON),
        }));
        onCheckpointUpdate(ready);
        return ready;
      },
    );
    const onSaveDraft = vi.fn(async (doc) => ({ ...makeEmptyDraft(), document: doc, revision: 2 }));

    render(
      <ListeningV2StudioShell
        testId="draft-import-test"
        initialDraft={makeEmptyDraft()}
        onBackToMaterials={vi.fn()}
        onSaveDraft={onSaveDraft}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
      />,
    );

    // P2-5: External paste with duplicate allowReuse:false answer renders located answerReviews in card & 2nd Escape stays open
    openImportFromOverflow();
    const dupAnswerJson = JSON.stringify({
      schema: 'lisv2-import-v1',
      parts: [
        {
          partNumber: 1,
          title: 'Part 1',
          groups: [
            {
              taskType: 'matching',
              instructions: 'Match items.',
              layout: 'drag-bank',
              allowReuse: false,
              optionBankTitle: 'Choices',
              options: [
                { label: 'A', text: 'One' },
                { label: 'B', text: 'Two' },
              ],
              items: [
                { questionNumber: 1, prompt: 'First' },
                { questionNumber: 2, prompt: 'Second' },
              ],
            },
          ],
        },
      ],
      answerKey: { '1': { accepted: ['A'] }, '2': { accepted: ['A'] } },
    });
    fireEvent.change(screen.getByTestId('lisv2-import-json-input'), { target: { value: dupAnswerJson } });
    expect(screen.getByTestId('lisv2-part-answer-reviews-1')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByTestId('lisv2-import-close-confirm')).toBeInTheDocument();
    // Second Escape must NOT silently discard!
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByTestId('lisv2-import-modal')).toBeInTheDocument();
    expect(screen.getByTestId('lisv2-import-close-confirm')).toBeInTheDocument();

    // Apply & verify jump focuses [data-interaction-id]
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    fireEvent.click(screen.getByTestId('lisv2-import-apply-btn'));
    await waitFor(() => expect(screen.queryByTestId('lisv2-import-modal')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Review Issues/i }));
    fireEvent.click(screen.getByTestId('lisv2-import-session-issue-0'));
    await waitFor(() =>
      expect(document.activeElement?.closest('[data-interaction-id]')).toBeTruthy(),
    );

    // P1-3 + P2-2: In-App tab direct Run sends embedded Answer Key; editing to keyless source clears stale key; routed External Part disables checkbox & opens inline prompt/recovery box
    openImportFromOverflow();
    fireEvent.click(screen.getByTestId('lisv2-import-tab-inapp'));
    fireEvent.change(screen.getByTestId('lisv2-inapp-source-input'), {
      target: {
        value:
          'PART 1\nQuestions 1-2\nGuest: ____\n\nPART 2\nQuestions 11-15\nLabel the map below.\n\nAnswer Key:\n1. Taylor\n2. Deluxe',
      },
    });
    // Direct Run without clicking Detect Parts first must send embedded Answer Key & skip routed Part 2
    fireEvent.click(screen.getByTestId('lisv2-inapp-run-btn'));
    await waitFor(() => expect(runSpy).toHaveBeenCalledTimes(1));
    expect(runSpy.mock.calls[0]?.[0].answerKeyText).toContain('1. Taylor');
    expect(runSpy.mock.calls[0]?.[0].checkpoints.map((c) => c.partNumber)).toEqual([1]);

    // Routed Part 2 checkbox is disabled and Open External AI opens inline prompt + recovery box (stays on In-App tab)
    const part2Card = screen.getByTestId('lisv2-inapp-part-2');
    const part2Checkbox = part2Card.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(part2Checkbox.disabled).toBe(true);
    fireEvent.click(screen.getByTestId('lisv2-part-route-external-btn-2'));
    expect(screen.getByTestId('lisv2-inapp-import-tab')).toBeInTheDocument();
    expect(screen.getByTestId('lisv2-part-copy-external-prompt-2')).toBeInTheDocument();
    expect(screen.getByTestId('lisv2-inapp-recovery-json-2')).toBeInTheDocument();

    // Replacing source text with keyless source clears previously auto-detected Answer Key
    fireEvent.change(screen.getByTestId('lisv2-inapp-source-input'), {
      target: { value: 'PART 3\nQuestions 21-22\nTopic: ____' },
    });
    expect(screen.getByTestId('lisv2-inapp-answer-key-input')).toHaveValue('');
  });

  it('shows a Use External AI instead CTA on scanned-PDF file extraction errors and clears the error when pasting text', async () => {
    vi.spyOn(toast, 'error').mockImplementation(() => 't-err');
    const onTrackAction = vi.fn();
    vi.spyOn(importSession, 'extractListeningSourceFromFile').mockResolvedValue({
      ok: false,
      error: 'This PDF appears to be scanned/image-only. Use External AI instead.',
    });

    render(
      <ListeningV2StudioShell
        testId="draft-import-test"
        initialDraft={makeEmptyDraft()}
        onBackToMaterials={vi.fn()}
        onSaveDraft={vi.fn().mockResolvedValue({ ...makeEmptyDraft(), revision: 2 })}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
        onTrackAction={onTrackAction}
      />,
    );

    openImportFromOverflow();
    fireEvent.click(screen.getByTestId('lisv2-import-tab-inapp'));

    const scannedPdf = new File(['%PDF-1.4 scanned'], 'cam14t1l.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByTestId('lisv2-inapp-file-input'), {
      target: { files: [scannedPdf] },
    });

    await waitFor(() => {
      expect(screen.getByTestId('lisv2-inapp-file-error')).toHaveTextContent(/scanned\/image-only/i);
    });
    expect(screen.getByTestId('lisv2-inapp-file-error-external-btn')).toBeInTheDocument();

    // Pasting raw text clears the stale scanned-PDF error banner
    fireEvent.change(screen.getByTestId('lisv2-inapp-source-input'), {
      target: { value: 'PART 1\nQuestions 1-2\nName: ____' },
    });
    expect(screen.queryByTestId('lisv2-inapp-file-error')).not.toBeInTheDocument();

    // Triggering the scanned-PDF error again and clicking the CTA switches to External AI tab
    fireEvent.change(screen.getByTestId('lisv2-inapp-file-input'), {
      target: { files: [scannedPdf] },
    });
    const switchBtn = await screen.findByTestId('lisv2-inapp-file-error-external-btn');
    fireEvent.click(switchBtn);
    expect(screen.getByTestId('lisv2-import-json-input')).toBeInTheDocument();
    expect(onTrackAction).toHaveBeenCalledWith('listeningV2StudioImportRouteExternal', {
      reason: 'file_extract_failed',
    });
  });

  it('supports All 4 Parts transcript import (JSON + Plain Script), targeted replace confirm, unique IDs, and standalone Part 4 label', async () => {
    const successSpy = vi.spyOn(toast, 'success').mockImplementation(() => 't-ok');
    const baseDraft = makeEmptyDraft();
    const draftWithPart3Transcript: ListeningV2StudioDraftRecord = {
      ...baseDraft,
      document: {
        ...baseDraft.document,
        parts: baseDraft.document.parts.map((p) =>
          p.partNumber === 3
            ? { ...p, transcript: [{ segmentId: 'seg_1', startSeconds: 0, speaker: 'Tutor', text: 'Existing Part 3 line' }] }
            : p,
        ) as typeof baseDraft.document.parts,
      },
    };
    const onSaveDraft = vi.fn(async (doc) => ({ ...draftWithPart3Transcript, document: doc, revision: 2 }));

    const { unmount } = render(
      <ListeningV2StudioShell
        testId="draft-multi-tr-test"
        initialDraft={draftWithPart3Transcript}
        onBackToMaterials={vi.fn()}
        onSaveDraft={onSaveDraft}
        onPublish={vi.fn()}
      />,
    );

    openTranscriptImportFromDrawer();
    expect(screen.getByTestId('lisv2-transcript-scope-single')).toBeInTheDocument();
    expect(screen.getByTestId('lisv2-transcript-scope-all')).toBeInTheDocument();

    // Switch to All 4 Parts -> Plain Script Paste (Parts 1 & 2 only; Part 3 & 4 remain untouched!)
    fireEvent.click(screen.getByTestId('lisv2-transcript-mode-plain'));
    fireEvent.change(screen.getByTestId('lisv2-transcript-plain-input'), {
      target: {
        value: [
          'Part 1',
          'Host: Welcome to Part 1.',
          'Guest: In part 2 we discuss fees.',
          '',
          'Section 2: Campus Tour',
          'Guide: Welcome to the campus.',
        ].join('\n'),
      },
    });

    expect(screen.getByTestId('lisv2-transcript-apply-btn')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Switch to All 4 Parts' }));

    const preview = screen.getByTestId('lisv2-transcript-import-preview');
    expect(preview).toHaveTextContent('3 spoken segment(s) validated across 2 part(s)');
    expect(preview).toHaveTextContent('Part 1: 2');
    expect(preview).toHaveTextContent('Part 2: 1');
    expect(preview).toHaveTextContent('Unchanged: Part 3, Part 4');
    // Neither Part 1 nor Part 2 had an existing transcript -> no replace confirmation needed!
    expect(screen.queryByTestId('lisv2-transcript-replace-confirm')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('lisv2-transcript-apply-btn'));
    await waitFor(() =>
      expect(successSpy).toHaveBeenCalledWith('Imported 3 transcript segment(s) across 2 part(s): Parts 1, 2.'),
    );
    expect(onSaveDraft).toHaveBeenCalledTimes(1);

    const savedDoc = onSaveDraft.mock.calls[0]![0];
    expect(savedDoc.parts[0]!.transcript).toHaveLength(2);
    expect(savedDoc.parts[1]!.transcript).toHaveLength(1);
    expect(savedDoc.parts[2]!.transcript?.[0]?.text).toBe('Existing Part 3 line');
    const allSegIds = savedDoc.parts.flatMap((p) => (p.transcript ?? []).map((s) => s.segmentId));
    expect(new Set(allSegIds).size).toBe(allSegIds.length);

    // Re-open and paste multi-part JSON targeting Parts 1 & 3 (both now have transcripts) -> requires replace confirm
    openTranscriptImportFromDrawer();
    pasteTranscriptJson(multiTranscriptJson(1, 3));
    expect(screen.getByTestId('lisv2-transcript-apply-btn')).toBeDisabled();
    expect(screen.queryByTestId('lisv2-transcript-replace-confirm')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Switch to All 4 Parts' }));
    const confirmCheckbox = screen.getByTestId('lisv2-transcript-replace-confirm');
    expect(confirmCheckbox.parentElement).toHaveTextContent('Part 1 (2) and Part 3 (1)');
    expect(screen.getByTestId('lisv2-transcript-apply-btn')).toBeDisabled();
    fireEvent.click(confirmCheckbox);
    expect(screen.getByTestId('lisv2-transcript-apply-btn')).not.toBeDisabled();
    pasteTranscriptJson(singleTranscriptJson);
    expect(screen.getByTestId('lisv2-transcript-apply-btn')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Part 1 only' }));
    expect(screen.getByTestId('lisv2-transcript-replace-confirm')).not.toBeChecked();
    unmount();

    // Standalone Part 4 draft displays "Import Part 4 Transcript" and hides All 4 Parts toggle
    const partDraft: ListeningV2StudioDraftRecord = {
      ...baseDraft,
      document: {
        ...baseDraft.document,
        ieltsPartType: 4,
        parts: [baseDraft.document.parts[0]!] as unknown as typeof baseDraft.document.parts,
      },
    };
    render(
      <ListeningV2StudioShell
        testId="draft-part4-tr-test"
        scopeMode="part"
        initialDraft={partDraft}
        onBackToMaterials={vi.fn()}
        onSaveDraft={vi.fn(async (doc) => ({ ...partDraft, document: doc, revision: 2 }))}
        onPublish={vi.fn()}
      />,
    );
    openTranscriptImportFromDrawer();
    expect(screen.getByRole('heading', { name: 'Import Part 4 Transcript' })).toBeInTheDocument();
    expect(screen.queryByTestId('lisv2-transcript-scope-all')).not.toBeInTheDocument();
    pasteTranscriptJson(multiTranscriptJson(1));
    expect(screen.getByTestId('lisv2-transcript-import-errors')).toHaveTextContent('Standalone Part drafts require lisv2-transcript-v1 JSON.');
    expect(screen.getByTestId('lisv2-transcript-apply-btn')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Switch to All 4 Parts' })).not.toBeInTheDocument();
    pasteTranscriptJson(singleTranscriptJson);
    expect(screen.getByTestId('lisv2-transcript-apply-btn')).toBeEnabled();
  });

  it.each(['changed text', 'new conflict'] as const)('requires fresh consent after a payload edit and a live %s', async (change) => {
    const base = makeEmptyDraft().document;
    const setTranscript = (doc: typeof base, number: number, text: string): typeof base => ({
      ...doc,
      parts: doc.parts.map((part) => part.partNumber === number
        ? { ...part, transcript: [{ segmentId: `seg_existing_${number}`, startSeconds: 0, text }] }
        : part) as typeof base.parts,
    });
    let liveDoc = setTranscript(base, 1, 'Original transcript');
    const onCommitTranscript = vi.fn(async (_nextDoc: typeof base) => true);
    const warning = vi.spyOn(toast, 'warning');
    render(<ListeningV2TranscriptImportModal open partNumber={1} scopeMode="full-test"
      getCurrentDocument={() => liveDoc} onCommitTranscript={onCommitTranscript} onClose={vi.fn()} />);
    fireEvent.click(screen.getByTestId('lisv2-transcript-scope-all'));
    const initialPayload = multiTranscriptJson(1, 2);
    pasteTranscriptJson(initialPayload);
    const checkbox = () => screen.getByTestId('lisv2-transcript-replace-confirm');
    const apply = screen.getByTestId('lisv2-transcript-apply-btn');
    fireEvent.click(checkbox());
    expect(apply).toBeEnabled();

    pasteTranscriptJson(initialPayload.replace('New Part 1', 'Revised Part 1'));
    expect(checkbox()).not.toBeChecked();
    expect(apply).toBeDisabled();
    fireEvent.click(checkbox());
    liveDoc = change === 'changed text'
      ? setTranscript(liveDoc, 1, 'Edited without changing the segment count')
      : setTranscript(liveDoc, 2, 'Part 2 was populated after confirmation');
    fireEvent.click(apply);

    expect(onCommitTranscript).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('confirm replacement'));
    expect(checkbox()).not.toBeChecked();
    if (change === 'new conflict') expect(checkbox()).toHaveAccessibleName(/Part 1 \(1\) and Part 2 \(1\)/);
    expect(apply).toBeDisabled();
    fireEvent.click(checkbox());
    fireEvent.click(apply);
    await waitFor(() => expect(onCommitTranscript).toHaveBeenCalledTimes(1));
    expect(onCommitTranscript.mock.calls[0]![0].parts[0].transcript?.[0]?.text).toBe('Revised Part 1');
  });
});
