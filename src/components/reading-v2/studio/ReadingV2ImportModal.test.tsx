import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toast } from '../../modern/ToastNotification';
import { readingV2Ids } from '../../../types/readingV2.types';
import * as autoImportService from '../../../services/reading-v2/readingV2AutoImport.service';
import {
  READING_V2_STRUCTURED_MATERIALS_END,
  READING_V2_STRUCTURED_MATERIALS_START,
} from '../../../services/reading-v2/readingV2ExternalAiPrompt.service';
import { createReadingV2ImportCandidateFromText } from '../../../services/reading-v2/readingV2ImportNormalization.service';
import { ReadingV2ImportModal } from './ReadingV2ImportModal';
import { ReadingV2StudioShell } from './ReadingV2StudioShell';

const VALID_STRUCTURED_OUTPUT = [
  READING_V2_STRUCTURED_MATERIALS_START,
  '```json',
  JSON.stringify({
    materials: [
      {
        passageNumber: 1,
        title: 'Urban Trees',
        passages: [{ title: 'Urban Trees', content: 'Trees cool cities and improve air quality.' }],
        sectionInstructions: [
          {
            id: 'p1-q1-2',
            taskType: 'true-false-not-given',
            questionRange: { start: 1, end: 2 },
            vocabulary: 'TFNG',
          },
        ],
        questions: [
          { questionNumber: 1, type: 'true-false-not-given', sectionInstructionId: 'p1-q1-2', questionText: 'Trees cool cities.', answer: 'TRUE' },
          { questionNumber: 2, type: 'true-false-not-given', sectionInstructionId: 'p1-q1-2', questionText: 'Trees grow underground.', answer: 'FALSE' },
        ],
      },
    ],
  }),
  '```',
  READING_V2_STRUCTURED_MATERIALS_END,
].join('\n');

describe('ReadingV2ImportModal', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('runs Auto Import through the existing readingV2AutoImport pipeline and applies to Studio', async () => {
    const candidate = createReadingV2ImportCandidateFromText({
      text: VALID_STRUCTURED_OUTPUT,
      sourceKind: 'auto-gemini',
    });
    const autoSpy = vi.spyOn(autoImportService, 'generateReadingV2AutoImportCandidate').mockResolvedValue({
      success: true,
      reviewStatus: 'ready',
      structuredPayloadText: VALID_STRUCTURED_OUTPUT,
      diagnostics: [],
      provider: 'gemini',
      model: 'gemini-2.5-flash+auto-v4-staged-adapter',
      candidate,
      passageCount: 1,
      questionCount: 2,
    });
    const onApplyImport = vi.fn();

    render(
      <ReadingV2ImportModal
        open
        existingQuestionCount={0}
        ownerId="teacher-1"
        currentDocumentId={readingV2Ids.documentId('doc-existing')}
        onApplyImport={onApplyImport}
        onClose={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByTestId('rv2-import-auto-input'), {
      target: { value: 'READING PASSAGE 1\nUrban Trees\nTrees cool cities.\nQuestions 1-2\n1 Trees cool cities.' },
    });
    fireEvent.click(screen.getByTestId('rv2-import-auto-run-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('rv2-import-preview-summary')).toHaveTextContent('1 passage, 2 questions');
    });
    expect(autoSpy).toHaveBeenCalledWith(
      expect.objectContaining({ rawTestText: expect.stringContaining('Urban Trees') }),
      expect.objectContaining({ pipelineLane: 'v4-full-doc', forceV4Pipeline: true }),
    );

    fireEvent.click(screen.getByTestId('rv2-import-apply-btn'));
    expect(onApplyImport).toHaveBeenCalledWith(
      expect.objectContaining({
        importMode: 'auto',
        passageCount: 1,
        questionCount: 2,
        document: expect.objectContaining({ documentId: 'doc-existing' }),
        authoringContext: expect.objectContaining({
          origin: expect.objectContaining({ kind: 'import' }),
        }),
      }),
    );
  });

  it('copies the external AI prompt, parses structured output, and requires replace confirmation when existing questions are present', async () => {
    const successSpy = vi.spyOn(toast, 'success').mockImplementation(() => 't1');
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const onApplyImport = vi.fn();

    render(
      <ReadingV2ImportModal
        open
        existingQuestionCount={5}
        ownerId="teacher-1"
        currentDocumentId={readingV2Ids.documentId('doc-existing')}
        onApplyImport={onApplyImport}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('rv2-import-tab-structured'));
    fireEvent.click(screen.getByTestId('rv2-import-copy-prompt-btn'));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(successSpy).toHaveBeenCalledWith('External AI import prompt copied to clipboard.');

    fireEvent.change(screen.getByTestId('rv2-import-structured-input'), {
      target: { value: VALID_STRUCTURED_OUTPUT },
    });

    expect(screen.getByTestId('rv2-import-preview-summary')).toHaveTextContent('1 passage, 2 questions');
    expect(screen.getByTestId('rv2-import-apply-btn')).toBeDisabled();

    fireEvent.click(screen.getByTestId('rv2-import-replace-confirm'));
    expect(screen.getByTestId('rv2-import-apply-btn')).toBeEnabled();

    fireEvent.click(screen.getByTestId('rv2-import-apply-btn'));
    expect(onApplyImport).toHaveBeenCalledWith(
      expect.objectContaining({
        importMode: 'structured',
        passageCount: 1,
        questionCount: 2,
      }),
    );
  });

  it('surfaces Auto Import errors via toast.error and inline alert without closing', async () => {
    const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => 't-err');
    vi.spyOn(autoImportService, 'generateReadingV2AutoImportCandidate').mockResolvedValue({
      success: false,
      reviewStatus: 'blocked',
      error: 'Relay request failed.',
      diagnostics: [],
      provider: 'gemini',
      model: 'gemini-2.5-flash+auto-v4-staged-adapter',
    });

    render(
      <ReadingV2ImportModal
        open
        existingQuestionCount={0}
        ownerId="teacher-1"
        currentDocumentId={readingV2Ids.documentId('doc-existing')}
        onApplyImport={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByTestId('rv2-import-auto-input'), {
      target: { value: 'Some raw passage text' },
    });
    fireEvent.click(screen.getByTestId('rv2-import-auto-run-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('rv2-import-auto-error')).toHaveTextContent('Relay request failed.');
    });
    expect(errorSpy).toHaveBeenCalledWith('Relay request failed.');
  });

  it('integrates with ReadingV2StudioShell so an in-Studio import can be undone and redone cleanly', () => {
    const successSpy = vi.spyOn(toast, 'success').mockImplementation(() => 't-ok');
    vi.spyOn(toast, 'info').mockImplementation(() => 't-info');

    render(<ReadingV2StudioShell mode="create-blank" draftId="studio-import-undo-draft" />);

    expect(screen.getByTestId('rv2-studio-question-count')).toHaveTextContent('0 questions');
    expect(screen.getByTestId('rv2-studio-undo-btn')).toBeDisabled();

    fireEvent.click(screen.getByTestId('rv2-studio-import-btn'));
    expect(screen.getByTestId('rv2-import-modal')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('rv2-import-tab-structured'));
    fireEvent.change(screen.getByTestId('rv2-import-structured-input'), {
      target: { value: VALID_STRUCTURED_OUTPUT },
    });
    fireEvent.click(screen.getByTestId('rv2-import-apply-btn'));

    expect(screen.queryByTestId('rv2-import-modal')).not.toBeInTheDocument();
    expect(screen.getByTestId('rv2-studio-question-count')).toHaveTextContent('2 questions');
    expect(successSpy).toHaveBeenCalledWith('Imported 2 question(s) across 1 passage(s).');
    expect(screen.getByTestId('rv2-studio-undo-btn')).toBeEnabled();

    // Undo restores the pre-import empty draft
    fireEvent.click(screen.getByTestId('rv2-studio-undo-btn'));
    expect(screen.getByTestId('rv2-studio-question-count')).toHaveTextContent('0 questions');
    expect(screen.getByTestId('rv2-studio-redo-btn')).toBeEnabled();

    // Redo reapplies the imported draft
    fireEvent.click(screen.getByTestId('rv2-studio-redo-btn'));
    expect(screen.getByTestId('rv2-studio-question-count')).toHaveTextContent('2 questions');
  });

  it('blocks multi-passage imports when editing a standalone reading-passage draft', () => {
    const multiPassageOutput = [
      READING_V2_STRUCTURED_MATERIALS_START,
      '```json',
      JSON.stringify({
        materials: [
          {
            passageNumber: 1,
            title: 'Passage One',
            passages: [{ title: 'Passage One', content: 'First passage text.' }],
            sectionInstructions: [{ id: 'p1-q1', taskType: 'true-false-not-given', questionRange: { start: 1, end: 1 }, vocabulary: 'TFNG' }],
            questions: [{ questionNumber: 1, type: 'true-false-not-given', sectionInstructionId: 'p1-q1', questionText: 'Q1', answer: 'TRUE' }],
          },
          {
            passageNumber: 2,
            title: 'Passage Two',
            passages: [{ title: 'Passage Two', content: 'Second passage text.' }],
            sectionInstructions: [{ id: 'p2-q2', taskType: 'true-false-not-given', questionRange: { start: 2, end: 2 }, vocabulary: 'TFNG' }],
            questions: [{ questionNumber: 2, type: 'true-false-not-given', sectionInstructionId: 'p2-q2', questionText: 'Q2', answer: 'FALSE' }],
          },
        ],
      }),
      '```',
      READING_V2_STRUCTURED_MATERIALS_END,
    ].join('\n');

    render(
      <ReadingV2ImportModal
        open
        existingQuestionCount={0}
        materialKind="reading-passage"
        ownerId="teacher-1"
        currentDocumentId={readingV2Ids.documentId('doc-standalone')}
        onApplyImport={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('rv2-import-tab-structured'));
    fireEvent.change(screen.getByTestId('rv2-import-structured-input'), {
      target: { value: multiPassageOutput },
    });

    expect(screen.getByTestId('rv2-import-standalone-error')).toHaveTextContent('Standalone Reading Passages can only import a single passage');
    expect(screen.getByTestId('rv2-import-apply-btn')).toBeDisabled();
  });

  it('requires replace confirmation when authored passage content exists even with zero questions', () => {
    const onApply = vi.fn();
    render(
      <ReadingV2ImportModal
        open
        existingQuestionCount={0}
        hasExistingContent
        ownerId="teacher-owner"
        currentDocumentId={readingV2Ids.documentId('doc-passage-only')}
        onApplyImport={onApply}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('rv2-import-tab-structured'));
    fireEvent.change(screen.getByTestId('rv2-import-structured-input'), {
      target: { value: VALID_STRUCTURED_OUTPUT },
    });

    expect(screen.getByTestId('rv2-import-replace-confirm-label')).toHaveTextContent('Replace current authored passage content');
    expect(screen.getByTestId('rv2-import-apply-btn')).toBeDisabled();

    fireEvent.click(screen.getByTestId('rv2-import-replace-confirm'));
    expect(screen.getByTestId('rv2-import-apply-btn')).toBeEnabled();
    fireEvent.click(screen.getByTestId('rv2-import-apply-btn'));
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({
      sourceRecord: expect.objectContaining({ ownerId: 'teacher-owner' }),
    }));
  });

  it('preserves draft ownerId on provenance when a super-admin imports into another teacher draft and keeps replaceImportSource on undo', () => {
    const onDraftChange = vi.fn();
    vi.spyOn(toast, 'success').mockImplementation(() => 't-ok');
    vi.spyOn(toast, 'info').mockImplementation(() => 't-info');

    render(
      <ReadingV2StudioShell
        mode="create-blank"
        draftId="studio-admin-import-draft"
        actorId="super-admin-1"
        metadata={{ ownerId: 'teacher-owner-42', title: 'Untitled' }}
        onDraftChange={onDraftChange}
      />,
    );

    fireEvent.click(screen.getByTestId('rv2-studio-import-btn'));
    fireEvent.click(screen.getByTestId('rv2-import-tab-structured'));
    fireEvent.change(screen.getByTestId('rv2-import-structured-input'), {
      target: { value: VALID_STRUCTURED_OUTPUT },
    });
    fireEvent.click(screen.getByTestId('rv2-import-apply-btn'));

    const importSnapshot = onDraftChange.mock.calls.at(-1)?.[0];
    expect(importSnapshot?.replaceImportSource).toBe(true);
    expect(importSnapshot?.sourceRecords?.at(-1)?.ownerId).toBe('teacher-owner-42');

    // Undoing the import keeps replaceImportSource so repository accepts restoring prior origin after autosave
    fireEvent.click(screen.getByTestId('rv2-studio-undo-btn'));
    const undoSnapshot = onDraftChange.mock.calls.at(-1)?.[0];
    expect(undoSnapshot?.replaceImportSource).toBe(true);
    expect(undoSnapshot?.authoringContext).toBeUndefined();
  });
});
