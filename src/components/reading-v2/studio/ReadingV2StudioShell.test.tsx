import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../services/firebase', () => ({
  database: {},
}));

vi.mock('./ReadingV2PassageEditor', () => ({
  ReadingV2PassageEditor: ({
    ariaLabel,
    onChange,
    value,
  }: {
    readonly ariaLabel?: string;
    readonly onChange: (value: any[]) => void;
    readonly value: any[];
  }) => (
    <div
      aria-label={ariaLabel ?? 'Passage editor'}
      contentEditable
      data-engine="tiptap"
      onInput={(event) => onChange([{ ...(value[0] ?? {}), text: event.currentTarget.textContent ?? '' }, ...value.slice(1)])}
      role="textbox"
      suppressContentEditableWarning
    >
      {value.map((paragraph) => paragraph.text).join('\n\n')}
    </div>
  ),
}));

import {
  ReadingV2StudioShell,
  createManualReadingV2TaskGroup,
  createReadingV2ManualPassage,
  updateReadingV2PassageText,
} from './ReadingV2StudioShell';
import { createReadingV2CanonicalFixture } from '../../../services/reading-v2/fixtures/readingV2CanonicalFixtures';
import {
  createReadingV2ImportCandidateFromText,
  normalizeReadingV2ImportCandidate,
  resolveReadingV2ImportReview,
} from '../../../services/reading-v2/readingV2ImportNormalization.service';
import { validateReadingV2Draft } from '../../../services/reading-v2/readingV2Validation.service';
import {
  READING_V2_STRUCTURED_MATERIALS_END,
  READING_V2_STRUCTURED_MATERIALS_START,
} from '../../../services/reading-v2/readingV2ExternalAiPrompt.service';
import { generateReadingV2PreviewOnly } from '../../../services/reading-v2/readingV2PublishPipeline.service';
import {
  deserializeReadingV2CanonicalToEditorDocument,
  validateReadingV2EditorDocument,
} from '../../../services/reading-v2/readingV2EditorDocument.service';
import { readingV2Ids, type ReadingV2Document, type ReadingV2SectionId } from '../../../types/readingV2.types';
import { createReadingV2ManualAuthoringContext, type ReadingV2AuthoringSourceRecord } from '../../../services/reading-v2/readingV2AuthoringQuality.service';
import { toast } from '../../modern/ToastNotification';

const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

const setClipboard = (clipboard: Pick<Clipboard, 'writeText'> | undefined): void => {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: clipboard,
  });
};

const ALL_READING_TASK_TYPES = [
  'Sentence Completion',
  'Summary Completion: words from passage',
  'Summary Completion: choose from list',
  'Note Completion',
  'Table Completion',
  'Flowchart Completion',
  'Diagram Labelling',
  'True / False / Not Given',
  'Yes / No / Not Given',
  'Matching Headings',
  'Matching Information',
  'Matching Features',
  'Matching Sentence Endings',
  'Multiple Choice',
  'Multiple Selection',
  'Short Answer Questions',
] as const;

const openAddQuestionGroupModal = () => {
  fireEvent.click(screen.getAllByRole('button', { name: 'Add Question Group' })[0]!);
  return screen.getByRole('dialog', { name: 'Add Question Group' });
};

const chooseTaskType = (label: string) => {
  const dialog = screen.getByRole('dialog', { name: 'Add Question Group' });
  fireEvent.change(within(dialog).getByLabelText('Search question types'), {
    target: { value: label },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: label }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
};

const fillPassage = (
  document: ReadingV2Document,
  passageNumber: number,
  title: string,
  text: string,
): ReadingV2Document => {
  const sectionId = document.sectionIds[passageNumber - 1];
  const section = sectionId ? document.sections[sectionId] : undefined;
  const stimulusId = section?.stimulusIds[0];
  const stimulus = stimulusId ? document.stimuli[stimulusId] : undefined;

  if (!section || !stimulus || stimulus.content.kind !== 'passage-content') {
    return document;
  }

  return {
    ...document,
    sections: {
      ...document.sections,
      [section.sectionId]: {
        ...section,
        title,
      },
    },
    stimuli: {
      ...document.stimuli,
      [stimulus.stimulusId]: {
        ...stimulus,
        title,
        content: {
          ...stimulus.content,
          paragraphs: [
            {
              ...(stimulus.content.paragraphs[0] ?? {}),
              text,
            },
          ],
        },
      },
    },
  };
};

const completionTaskTypes = new Set([
  'sentence-completion',
  'summary-completion-text',
  'summary-completion-list',
  'note-completion',
]);
const visibleBlankPattern = /_{3,}|\[\s*blank\s*\]|\{\{\s*blank\s*\}\}/i;

const fillAllQuestions = (document: ReadingV2Document): ReadingV2Document => ({
  ...document,
  interactions: Object.fromEntries(
    Object.values(document.interactions).map((interaction, index) => {
      const parentTaskGroup = document.taskGroups[interaction.taskGroupId];
      const promptText = interaction.promptText?.trim() ? interaction.promptText : `Question prompt ${index + 1}`;
      const publishablePromptText = parentTaskGroup && completionTaskTypes.has(parentTaskGroup.officialTaskType) && !visibleBlankPattern.test(promptText)
        ? `${promptText} [blank]`
        : promptText;

      return [
        interaction.interactionId,
        {
          ...interaction,
          promptText: publishablePromptText,
          scoringRule: {
            ...interaction.scoringRule,
            maxScore: 1,
            acceptableAnswers: interaction.scoringRule.acceptableAnswers?.length
              ? interaction.scoringRule.acceptableAnswers
              : [`answer ${index + 1}`],
          },
          placeholder: false,
        },
      ];
    }),
  ),
});

const createPublishableThreePassageDocument = (): ReadingV2Document => {
  let document = createReadingV2CanonicalFixture('sentence-completion');
  document = fillPassage(document, 1, 'Passage One', 'Passage one text for preview.');
  document = createReadingV2ManualPassage(document, 2);
  document = fillPassage(document, 2, 'Passage Two', 'Passage two text for preview.');
  document = createManualReadingV2TaskGroup(document, 'sentence-completion', document.sectionIds[1] as ReadingV2SectionId);
  document = createReadingV2ManualPassage(document, 3);
  document = fillPassage(document, 3, 'Passage Three', 'Passage three text for preview.');
  document = createManualReadingV2TaskGroup(document, 'sentence-completion', document.sectionIds[2] as ReadingV2SectionId);
  return fillAllQuestions(document);
};

afterEach(() => {
  toast.clear();
  if (originalClipboardDescriptor) {
    Object.defineProperty(navigator, 'clipboard', originalClipboardDescriptor);
  } else {
    delete (navigator as Navigator & { clipboard?: Clipboard }).clipboard;
  }
});

const updatePassageEditorText = (value: string): HTMLElement => {
  const editor = screen.getByLabelText(/^Passage \d+ text$/);
  editor.textContent = value;
  fireEvent.input(editor);
  return editor;
};

describe('ReadingV2StudioShell Build Workspace', () => {
  it('renders the Ambient Editorial Top Bar and drops legacy developer/extraction clutter', () => {
    render(<ReadingV2StudioShell mode="create-blank" />);

    expect(screen.getByLabelText('Test title')).toHaveAttribute('placeholder', 'Untitled IELTS Reading Test');
    expect(screen.getByRole('button', { name: 'Save Draft' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Review \d+ issues/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next issue (J)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Preview' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Exit' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Test settings' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy parsing diagnostics' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Developer details' })).not.toBeInTheDocument();
    expect(screen.queryByText('Structure Outline')).not.toBeInTheDocument();
    expect(screen.queryByText('Extraction Scope')).not.toBeInTheDocument();
    expect(screen.queryByText(/Revision token/i)).not.toBeInTheDocument();
  });

  it('surfaces import blockers and jumps teachers to the repair area', () => {
    const onAction = vi.fn();
    const structuredPayload = [
      READING_V2_STRUCTURED_MATERIALS_START,
      '```json',
      JSON.stringify({
        materials: [
          {
            passageNumber: 1,
            title: 'Partial key passage',
            passages: [
              {
                title: 'Partial key passage',
                content: 'This structured source passage has enough content for import diagnostics.',
              },
            ],
            sectionInstructions: [
              {
                id: 'p1-q1-2',
                text: 'Complete the sentences below.',
                questionRange: { start: 1, end: 2 },
              },
            ],
            questions: [
              {
                questionNumber: 1,
                type: 'sentence-completion',
                sectionInstructionId: 'p1-q1-2',
                questionText: 'Imported sentence one ___.',
              },
              {
                questionNumber: 2,
                type: 'sentence-completion',
                sectionInstructionId: 'p1-q1-2',
                questionText: 'Imported sentence two ___.',
              },
            ],
          },
        ],
      }),
      '```',
      READING_V2_STRUCTURED_MATERIALS_END,
    ].join('\n');
    const candidate = createReadingV2ImportCandidateFromText({
      text: structuredPayload,
      answerKeyText: '1 answer',
      fileName: 'studio-partial-key.md',
    });
    const normalized = normalizeReadingV2ImportCandidate(candidate);

    render(
      <ReadingV2StudioShell
        mode="create-from-import"
        document={normalized.document}
        importCandidate={candidate}
        metadata={{ title: 'Partial Key Diagnostics' }}
        onAction={onAction}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Review \d+ issues/ }));
    expect(screen.getByRole('dialog', { name: 'Review issues' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Review import details' })).not.toBeInTheDocument();
  });

  it('keeps historical provider repair diagnostics out of current publish readiness', () => {
    const candidate = createReadingV2ImportCandidateFromText({
      text: [
        '## Imported Reading passage',
        '',
        'This imported passage has enough text to become an editable Reading V2 passage paragraph.',
        '',
        '#### Questions 1-2',
        'Do the following statements agree with the information? TRUE, FALSE, NOT GIVEN',
        '**1** Imported statement one',
        '**2** Imported statement two',
      ].join('\n'),
      answerKeyText: ['1 TRUE', '2 FALSE'].join('\n'),
      fileName: 'provider-repaired.md',
    });
    const candidateWithProviderBlocker = {
      ...candidate,
      autoImportDiagnostics: [
        {
          code: 'groq-output-missing-group',
          severity: 'warning',
          message: 'Groq output omitted hinted group 1-2.',
          passageNumber: 1,
          questionNumber: 1,
          groupRange: '1-2',
          sourceRange: 'Q1-2',
          repairScopes: ['question-range'],
        },
      ],
      publishBlockingPlaceholders: [
        ...candidate.publishBlockingPlaceholders,
        'Auto import needs teacher review before publish: Groq output omitted hinted group 1-2.',
      ],
    };
    const normalized = normalizeReadingV2ImportCandidate(candidate);

    render(
      <ReadingV2StudioShell
        mode="create-from-import"
        document={normalized.document}
        importCandidate={candidateWithProviderBlocker}
        metadata={{ title: 'Provider Repair Blocker' }}
      />,
    );

    expect(screen.getByRole('button', { name: 'Publish' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Review 0 issues' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Developer details' })).not.toBeInTheDocument();
  });

  it('keeps imported source diagnostics out of the authoring action bar', () => {
    const candidate = createReadingV2ImportCandidateFromText({ text: 'Imported passage content', answerKeyText: '1 answer', fileName: 'source.md' });
    render(<ReadingV2StudioShell mode="create-from-import" importCandidate={candidate} metadata={{ title: 'Imported source' }} />);
    expect(screen.queryByRole('button', { name: 'Accept into Draft' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Review import details' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Review \d+ issues/ })).toBeInTheDocument();
  });

  it('tracks question-link navigation and repair actions from the Studio shell', () => {
    const onAction = vi.fn();
    const document = createReadingV2CanonicalFixture('sentence-completion');
    const firstTaskGroup = Object.values(document.taskGroups)[0]!;
    const firstInteractionId = firstTaskGroup.interactionIds[0]!;
    const orphanDocument: ReadingV2Document = {
      ...document,
      interactions: {
        ...document.interactions,
        [firstInteractionId]: {
          ...document.interactions[firstInteractionId]!,
          primaryAnchorId: undefined,
          contextAnchorIds: undefined,
        },
      },
    };

    render(
      <ReadingV2StudioShell
        mode="resume-draft"
        document={orphanDocument}
        metadata={{ title: 'Question link repair' }}
        onAction={onAction}
      />,
    );

    fireEvent.click(screen.getByTestId(`rv2-group-links-toggle-${firstTaskGroup.taskGroupId}`));
    fireEvent.click(screen.getByRole('button', { name: 'Link to passage' }));

    expect(onAction).toHaveBeenCalledWith('questionLinkRepair', expect.objectContaining({
      outcome: 'orphan-question-linked-to-passage',
      interactionId: firstInteractionId,
    }));
    expect(onAction).toHaveBeenCalledWith('questionLinkNavigate', expect.objectContaining({
      outcome: 'repair',
      interactionId: firstInteractionId,
    }));
  });

  it('switches between Passage 1, Passage 2, and Passage 3 and updates both panels', () => {
    render(<ReadingV2StudioShell mode="create-blank" metadata={{ title: 'Switch test' }} />);

    fireEvent.click(screen.getByRole('button', { name: '+ Add Passage' }));
    fireEvent.click(screen.getByRole('button', { name: '+ Add Passage' }));
    fireEvent.click(screen.getByRole('tab', { name: /Passage 1/ }));

    expect(screen.getByLabelText('Passage 1 text')).toBeInTheDocument();
    expect(screen.getByLabelText('Passage 1 question groups')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Passage 2/ }));
    expect(screen.getByLabelText('Passage 2 text')).toBeInTheDocument();
    expect(screen.getByLabelText('Passage 2 question groups')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Passage title'), { target: { value: 'Second passage' } });
    updatePassageEditorText('Second passage body.');
    expect(screen.getByLabelText('Passage title')).toHaveValue('Second passage');
    expect(screen.getByLabelText('Passage 2 text')).toHaveTextContent('Second passage body.');

    fireEvent.click(screen.getByRole('tab', { name: /Passage 3/ }));
    expect(screen.getByLabelText('Passage 3 text')).toBeInTheDocument();
    expect(screen.getByLabelText('Passage 3 question groups')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Passage 2/ }));
    expect(screen.getByLabelText('Passage title')).toHaveValue('Second passage');
  });

  it('adds and removes empty passages from the passage selector', () => {
    render(<ReadingV2StudioShell mode="create-blank" metadata={{ title: 'Passage controls' }} />);

    expect(screen.queryByRole('tab', { name: /Passage 2/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '+ Add Passage' }));
    expect(screen.getByRole('tab', { name: /Passage 2/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Passage 2 text')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove Passage 2' }));
    expect(screen.queryByRole('tab', { name: /Passage 2/ })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Passage 1 text')).toBeInTheDocument();
  });

  it('hides passage collection controls when revising an individual Reading Passage', () => {
    render(
      <ReadingV2StudioShell
        mode="revise-published"
        metadata={{
          title: 'Single Passage Revision',
          materialKind: 'reading-passage',
        }}
      />,
    );

    expect(screen.getByLabelText('Passage 1 text')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add Passage/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove Passage 1' })).not.toBeInTheDocument();
  });

  it('hides passage collection controls outside manual and import creation modes', () => {
    const { rerender } = render(
      <ReadingV2StudioShell
        mode="resume-draft"
        metadata={{ title: 'Resumed Full Test', materialKind: 'full-test' }}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Add Passage' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove Passage 1' })).not.toBeInTheDocument();

    rerender(
      <ReadingV2StudioShell
        mode="revise-published"
        metadata={{ title: 'Revised Full Test', materialKind: 'full-test' }}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Add Passage' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove Passage 1' })).not.toBeInTheDocument();
  });

  it('keeps Add Passage available for imported and Auto V4 studio outcomes', () => {
    const candidate = createReadingV2ImportCandidateFromText({
      text: [
        '## Imported Reading passage',
        '',
        'This imported passage has enough text to become an editable Reading V2 passage paragraph.',
        '',
        '#### Questions 1-2',
        'Do the following statements agree with the information? TRUE, FALSE, NOT GIVEN',
        '**1** Imported statement one',
        '**2** Imported statement two',
      ].join('\n'),
      answerKeyText: ['1 TRUE', '2 FALSE'].join('\n'),
      fileName: 'import-with-passage-controls.md',
    });
    const normalized = normalizeReadingV2ImportCandidate(candidate);

    const { rerender } = render(
      <ReadingV2StudioShell
        mode="create-from-import"
        document={normalized.document}
        importCandidate={candidate}
        metadata={{ title: 'Imported full test' }}
      />,
    );

    expect(screen.getByRole('button', { name: '+ Add Passage' })).toBeInTheDocument();

    rerender(
      <ReadingV2StudioShell
        mode="create-from-auto"
        document={normalized.document}
        importCandidate={candidate}
        metadata={{ title: 'Auto V4 full test' }}
      />,
    );

    expect(screen.getByRole('button', { name: '+ Add Passage' })).toBeInTheDocument();
  });

  it.each([false, true])('ignores old Auto V4 warning text without current source facts (source warning: %s)', async (hasSourceIssue) => {
    const onPublish = vi.fn().mockResolvedValue({ publishOutcome: 'success', duplicateWarnings: [] });
    const resolvedDoc = resolveReadingV2ImportReview(createReadingV2CanonicalFixture('sentence-completion'));

    render(
      <ReadingV2StudioShell
        mode="create-from-auto"
        document={resolvedDoc}
        importCandidate={{
          sourceKind: 'auto-gemini',
          rawText: 'sample text',
          evidence: ['auto-v4'],
          uncertaintyMarkers: [],
          publishBlockingPlaceholders: [
            'Draft validation: some old blocker',
            ...(hasSourceIssue ? ['Auto import needs teacher review before publish: Source ledger detected questions 3-4 missing.'] : []),
          ],
        }}
        metadata={{ title: 'Auto V4 Test Title' }}
        onPublish={onPublish}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Accept into Draft' })).not.toBeInTheDocument();
    const publishButton = screen.getByRole('button', { name: 'Publish' });
    await act(async () => {
      fireEvent.click(publishButton);
    });
    expect(onPublish).toHaveBeenCalledTimes(1);
  });

  it('keeps Passage 3 editable when selected directly from a blank test', () => {
    render(<ReadingV2StudioShell mode="create-blank" metadata={{ title: 'Direct passage 3 test' }} />);

    fireEvent.click(screen.getByRole('button', { name: '+ Add Passage' }));
    fireEvent.click(screen.getByRole('button', { name: '+ Add Passage' }));
    fireEvent.click(screen.getByRole('tab', { name: /Passage 3/ }));
    expect(screen.getByLabelText('Passage 3 text')).toBeInTheDocument();
    expect(screen.getByLabelText('Passage 3 question groups')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Passage title'), { target: { value: 'Third passage' } });
    updatePassageEditorText('Third passage body.');
    expect(screen.getByLabelText('Passage title')).toHaveValue('Third passage');
    expect(screen.getByLabelText('Passage 3 text')).toHaveTextContent('Third passage body.');

    openAddQuestionGroupModal();
    chooseTaskType('Table Completion');
    const passageThreeQuestions = screen.getByLabelText('Passage 3 question groups');
    expect(within(passageThreeQuestions).getByText('Table Completion')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Passage 1/ }));
    expect(within(screen.getByLabelText('Passage 1 question groups')).queryByText('Table Completion')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Passage 3/ }));
    expect(screen.getByLabelText('Passage title')).toHaveValue('Third passage');
    expect(screen.getByLabelText('Passage 3 text')).toHaveTextContent('Third passage body.');
    expect(within(screen.getByLabelText('Passage 3 question groups')).getByText('Table Completion')).toBeInTheDocument();
  }, 30000);

  it('keeps task type categories collapsed until search filters the Add Question Group modal', () => {
    render(<ReadingV2StudioShell mode="create-blank" metadata={{ title: 'Modal test' }} />);

    const dialog = openAddQuestionGroupModal();
    const continueButton = within(dialog).getByRole('button', { name: 'Continue' });
    expect(continueButton).toBeDisabled();
    expect(dialog.querySelector('details.reading-v2-build-modal__category[open]')).not.toBeInTheDocument();

    ALL_READING_TASK_TYPES.forEach((label) => {
      fireEvent.change(within(dialog).getByLabelText('Search question types'), {
        target: { value: label },
      });
      expect(within(dialog).getByText(label)).toBeInTheDocument();
    });

    fireEvent.change(within(dialog).getByLabelText('Search question types'), {
      target: { value: 'Multiple Selection' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Multiple Selection' }));
    expect(continueButton).not.toBeDisabled();
  });

  it('creates question groups for the selected passage and keeps numbering global', () => {
    render(<ReadingV2StudioShell mode="create-blank" metadata={{ title: 'Global numbering' }} />);

    openAddQuestionGroupModal();
    chooseTaskType('Sentence Completion');
    expect(within(screen.getByLabelText('Passage 1 question groups')).getByText('Questions 1-2')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '+ Add Passage' }));
    fireEvent.click(screen.getByRole('tab', { name: /Passage 2/ }));
    openAddQuestionGroupModal();
    chooseTaskType('Multiple Choice');

    const passageTwoQuestions = screen.getByLabelText('Passage 2 question groups');
    expect(within(passageTwoQuestions).getByText('Multiple Choice')).toBeInTheDocument();
    expect(within(passageTwoQuestions).getByText('Questions 3-4')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Passage 1/ }));
    const passageOneQuestions = screen.getByLabelText('Passage 1 question groups');
    expect(within(passageOneQuestions).queryByText('Multiple Choice')).not.toBeInTheDocument();
  }, 30000);

  it('duplicates a question group into an independent editable copy', () => {
    render(<ReadingV2StudioShell mode="create-blank" metadata={{ title: 'Duplicate group' }} />);

    openAddQuestionGroupModal();
    chooseTaskType('Table Completion');

    const passageOneQuestions = screen.getByLabelText('Passage 1 question groups');
    const originalCard = within(passageOneQuestions).getByText('Questions 1-2').closest('article');
    expect(originalCard).toBeTruthy();
    fireEvent.click(within(originalCard as HTMLElement).getByRole('button', { name: 'Duplicate' }));

    expect(within(passageOneQuestions).getByText('Questions 3-4')).toBeInTheDocument();
    const duplicatedTitleInput = within(passageOneQuestions).getByLabelText('Table title') as HTMLInputElement;
    fireEvent.change(duplicatedTitleInput, { target: { value: 'Copied table title' } });
    expect(duplicatedTitleInput).toHaveValue('Copied table title');

    fireEvent.click(within(passageOneQuestions).getByRole('button', { name: /Questions 1-2/ }));
    expect(within(passageOneQuestions).getByLabelText('Table title')).toHaveValue('Table Completion Table');
  }, 30000);

  it('saves structured table edits only after editor-block normalization keeps anchors valid', async () => {
    const onSaveDraft = vi.fn(async () => ({ revision: 2 }));

    render(
      <ReadingV2StudioShell
        mode="create-blank"
        draftId="structured-normalized-draft"
        metadata={{ title: 'Structured normalized draft' }}
        onSaveDraft={onSaveDraft}
      />,
    );

    openAddQuestionGroupModal();
    chooseTaskType('Table Completion');

    fireEvent.change(screen.getByLabelText('Table title'), {
      target: { value: 'Editor block normalized table' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Draft' }));

    await waitFor(() => expect(onSaveDraft).toHaveBeenCalled());
    const savedDocument = onSaveDraft.mock.calls[0]?.[0].document as ReadingV2Document;
    const tableStimulus = Object.values(savedDocument.stimuli).find((stimulus) =>
      stimulus.content.kind === 'table-content',
    );

    expect(tableStimulus).toEqual(expect.objectContaining({ title: 'Editor block normalized table' }));
    expect(validateReadingV2EditorDocument(deserializeReadingV2CanonicalToEditorDocument(savedDocument))).toEqual([]);
  }, 30000);

  it('builds preview from the edited table draft instead of the initial document', async () => {
    const onPreview = vi.fn(async (snapshot) =>
      generateReadingV2PreviewOnly({
        draftId: snapshot.draftId,
        ownerId: snapshot.metadata.ownerId,
        document: snapshot.document,
      }).projection);

    render(
      <ReadingV2StudioShell
        mode="create-blank"
        draftId="table-preview-draft"
        metadata={{ title: 'Table preview draft' }}
        onPreview={onPreview}
      />,
    );

    openAddQuestionGroupModal();
    chooseTaskType('Table Completion');
    fireEvent.change(screen.getByLabelText('Table title'), {
      target: { value: 'Edited table in preview' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));

    await waitFor(() => expect(onPreview).toHaveBeenCalled());
    const previewSnapshot = onPreview.mock.calls[0]?.[0];
    expect(JSON.stringify(previewSnapshot.document)).toContain('Edited table in preview');
    expect(await screen.findByRole('dialog', { name: 'Reading V2 teacher preview' })).toBeInTheDocument();
  }, 30000);

  it('saves incomplete drafts while publish remains blocked by teacher-readable validation', async () => {
    const onSaveDraft = vi.fn(async () => ({ revision: 2 }));
    const onPreview = vi.fn(async (snapshot) =>
      generateReadingV2PreviewOnly({
        draftId: snapshot.draftId,
        ownerId: snapshot.metadata.ownerId,
        document: snapshot.document,
      }).projection);
    render(
      <ReadingV2StudioShell
        mode="create-blank"
        draftId="incomplete-draft"
        onSaveDraft={onSaveDraft}
        onPreview={onPreview}
      />,
    );

    expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /Review \d+ issues/ }));
    const reviewIssues = screen.getByRole('dialog', { name: 'Review issues' });
    expect(within(reviewIssues).getByText('5 current issues')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save Draft' }));

    await waitFor(() => expect(onSaveDraft).toHaveBeenCalledWith(expect.objectContaining({
      draftId: 'incomplete-draft',
      document: expect.any(Object),
    })));

    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByRole('dialog', { name: 'Reading V2 teacher preview' })).toBeInTheDocument();
    expect(onPreview).toHaveBeenCalledWith(expect.objectContaining({
      draftId: 'incomplete-draft',
    }));
  });

  it('creates a manual choose-two group as one prompt with two numbered marks', () => {
    const document = createManualReadingV2TaskGroup(createReadingV2CanonicalFixture('sentence-completion'), 'multiple-select');
    const group = Object.values(document.taskGroups).find((entry) => entry.officialTaskType === 'multiple-select')!;
    expect(group.interactionIds).toHaveLength(1);
    expect(document.interactions[group.interactionIds[0]]).toMatchObject({
      responseShape: { kind: 'multi-select', selectionLimit: 2 },
      scoringRule: { maxScore: 2, orderMatters: false },
      reviewLabel: { answerSlotCount: 2 },
    });
  });

  it('offers completion blank repair and confirms destructive question deletes', () => {
    const completionDocument = createReadingV2CanonicalFixture('sentence-completion');
    const documentWithoutVisibleBlanks: ReadingV2Document = {
      ...completionDocument,
      interactions: Object.fromEntries(
        Object.entries(completionDocument.interactions).map(([interactionId, interaction]) => [
          interactionId,
          {
            ...interaction,
            promptText: (interaction.promptText ?? '').replace(/_{3,}|\[\s*blank\s*\]/gi, 'the missing word'),
          },
        ]),
      ) as ReadingV2Document['interactions'],
    };

    render(
      <ReadingV2StudioShell
        mode="resume-draft"
        draftId="completion-ux-draft"
        document={documentWithoutVisibleBlanks}
        metadata={{ title: 'Completion UX draft' }}
      />,
    );

    const firstSentence = screen.getAllByLabelText('Question 1 sentence text')[0] as HTMLTextAreaElement;
    fireEvent.change(firstSentence, { target: { value: 'Repaired sentence prefix' } });
    firstSentence.setSelectionRange(firstSentence.value.length, firstSentence.value.length);
    fireEvent.click(screen.getAllByRole('button', { name: 'Insert blank for Question 1' })[0]!);
    expect(firstSentence.value).toBe('Repaired sentence prefix _____');
    expect(screen.getAllByText('Blank in sentence: Q1')[0]).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: 'Delete row for Question 1' })[0]!);
    expect(screen.getByText(/Delete Question 1/i)).toBeInTheDocument();
    expect(screen.getAllByText('Question 1')[0]).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Keep row' }));
    expect(screen.queryByText(/Delete Question 1/i)).not.toBeInTheDocument();
  });

  it('offers normal-workspace copy recovery for stale drafts', async () => {
    const onDuplicateDraft = vi.fn();
    render(<ReadingV2StudioShell mode="resume-draft" operationalState="conflict" draftId="source-draft" onDuplicateDraft={onDuplicateDraft} />);
    expect(screen.getByRole('button', { name: 'Keep as a copy' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep as a copy' }));
    expect(onDuplicateDraft).toHaveBeenCalled();
  });

  it('locks the workspace and captures one snapshot while keeping-as-copy is pending', async () => {
    let resolveCopy!: (value: unknown) => void;
    const onDuplicateDraft = vi.fn(() => new Promise((resolve) => { resolveCopy = resolve; }));
    const document = createReadingV2CanonicalFixture('sentence-completion');
    render(
      <ReadingV2StudioShell
        mode="resume-draft"
        operationalState="conflict"
        draftId="source-draft"
        document={document}
        metadata={{ title: 'Captured title', ownerId: 'teacher-1' }}
        onDuplicateDraft={onDuplicateDraft}
      />,
    );

    const copyButton = screen.getByRole('button', { name: 'Keep as a copy' });
    fireEvent.click(copyButton);
    fireEvent.click(copyButton);
    expect(onDuplicateDraft).toHaveBeenCalledOnce();
    expect(copyButton).toBeDisabled();
    expect(onDuplicateDraft.mock.calls[0]?.[0]).toMatchObject({ metadata: { title: 'Captured title' } });

    resolveCopy({
      draftId: 'copy-draft',
      materialId: 'copy-material',
      document,
      metadata: onDuplicateDraft.mock.calls[0][0].metadata,
      revision: 1,
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Keep as a copy' })).toBeEnabled());
  });

  it('enables structured task types while marker-based passage tools stay out of the TipTap editor', () => {
    render(<ReadingV2StudioShell mode="create-blank" metadata={{ title: 'Structured controls' }} />);

    expect(screen.getByLabelText('Passage 1 text')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add table' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add diagram' })).not.toBeInTheDocument();

    const dialog = openAddQuestionGroupModal();
    fireEvent.change(within(dialog).getByLabelText('Search question types'), {
      target: { value: 'Flowchart Completion' },
    });
    expect(within(dialog).getByRole('button', { name: /Flowchart Completion/ })).toBeEnabled();
    fireEvent.change(within(dialog).getByLabelText('Search question types'), {
      target: { value: 'Diagram Labelling' },
    });
    expect(within(dialog).getByRole('button', { name: /Diagram Labelling/ })).toBeEnabled();
    expect(within(dialog).queryByText(/image persistence and runtime preview/i)).not.toBeInTheDocument();
  });

  it('does not expose forbidden internal terms in the normal teacher workspace', () => {
    render(<ReadingV2StudioShell mode="create-blank" metadata={{ title: 'Teacher safe copy' }} />);

    const normalTeacherText = screen.getByRole('main').textContent?.toLowerCase() ?? '';
    [
      'stimulus',
      'canonical',
      'schema',
      'provenance',
      'extraction scope',
      'material kind',
      'anchor',
      'task group id',
      'revision token',
      'publish-blocking placeholder',
      'unresolved extraction evidence',
      'canonical validation',
    ].forEach((term) => {
      expect(normalTeacherText).not.toContain(term);
    });
  });

  it('opens a student-facing preview from the current publishable draft', async () => {
    const document = createPublishableThreePassageDocument();
    const onPreview = vi.fn(async (snapshot) =>
      generateReadingV2PreviewOnly({
        draftId: snapshot.draftId,
        ownerId: snapshot.metadata.ownerId,
        document: snapshot.document,
      }).projection);

    render(
      <ReadingV2StudioShell
        mode="resume-draft"
        draftId="preview-draft"
        document={document}
        metadata={{ title: 'Preview ready test' }}
        onPreview={onPreview}
      />,
    );

    expect(screen.getByRole('button', { name: 'Publish' })).not.toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));

    expect(await screen.findByRole('dialog', { name: 'Reading V2 teacher preview' })).toBeInTheDocument();
    expect(onPreview).toHaveBeenCalledWith(expect.objectContaining({
      draftId: 'preview-draft',
      document: expect.objectContaining({ documentId: document.documentId }),
    }));
  });

  it('compares a bank, saves a teacher confirmation, and clears its review finding', async () => {
    const document = createReadingV2CanonicalFixture('summary-completion-list');
    const group = Object.values(document.taskGroups)[0];
    const option = document.optionSets[group.optionSetRefs[0]].options[0];
    const source: ReadingV2AuthoringSourceRecord = { kind: 'reading-v2-import-source', schemaVersion: 1, sourceId: 'bank-source', ownerId: 'teacher', createdAt: '2026-11-07', sourceKind: 'pasted-text', rawText: 'Original bank', lineIndex: [{ lineId: 'bank-line', lineNumber: 1, rawText: 'Original bank', normalizedText: 'Original bank' }] };
    const authoringContext = { ...createReadingV2ManualAuthoringContext(), scope: { kind: 'supplied' as const, requirementIds: ['bank'] }, requirements: [{ requirementId: 'bank', kind: 'bank' as const, sourceId: source.sourceId, lineIds: ['bank-line'], target: { taskGroupId: group.taskGroupId }, bankItems: [{ label: option.label, text: 'Original wording' }] }] };
    const onSaveDraft = vi.fn(async (_snapshot: any) => ({ revision: 2 }));
    const onAction = vi.fn();
    render(<ReadingV2StudioShell mode="resume-draft" document={document} metadata={{ title: 'Bank review' }} actorId="teacher" authoringContext={authoringContext} resolvedSourceEvidence={[source]} onSaveDraft={onSaveDraft} onAction={onAction} />);
    fireEvent.click(screen.getByRole('button', { name: 'Review 1 issue' }));
    const dialog = screen.getByRole('dialog', { name: 'Review issues' });
    expect(within(dialog).getByRole('table', { name: 'Compare source and current answer choices' })).toHaveTextContent(option.text);
    expect(within(dialog).getByText(/Original wording/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /Go to Questions/ })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve current answer bank' }));
    await waitFor(() => expect(onSaveDraft).toHaveBeenCalledOnce());
    expect(onSaveDraft.mock.calls[0][0].authoringContext.interpretations[0]).toMatchObject({ actorId: 'teacher' });
    expect(onSaveDraft.mock.calls[0][0].authoringContext.interpretations[0].bankItems).toEqual(
      expect.arrayContaining([expect.objectContaining({ optionId: option.optionId })]),
    );
    expect(screen.getByText('All issues resolved.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Publish' })).toBeEnabled();
    expect(onAction).toHaveBeenCalledWith('sourceInterpretationChange', expect.objectContaining({ outcome: 'saved' }));
  });

  it('retains an explicit teacher word-limit edit without asking for another source confirmation', async () => {
    const document = createReadingV2CanonicalFixture('sentence-completion');
    Object.values(document.interactions).forEach((interaction) => { document.interactions[interaction.interactionId] = { ...interaction,
      scoringRule: { ...interaction.scoringRule, acceptableAnswers: ['stone'] } }; });
    const group = Object.values(document.taskGroups)[0];
    document.taskGroups[group.taskGroupId] = { ...group, instructionBlocks: [{ id: 'limit', text: 'Choose NO MORE THAN TWO WORDS from the passage.' }] };
    const source: ReadingV2AuthoringSourceRecord = { kind: 'reading-v2-import-source', schemaVersion: 1, sourceId: 'instruction-source', ownerId: 'teacher',
      createdAt: '2026-11-08', sourceKind: 'pasted-text', rawText: 'Choose NO MORE THAN TWO WORDS from the passage.', lineIndex: [] };
    const context = { ...createReadingV2ManualAuthoringContext(), origin: { kind: 'import' as const, sourceId: source.sourceId },
      scope: { kind: 'supplied' as const, requirementIds: ['instruction'] }, requirements: [{ requirementId: 'instruction', kind: 'instruction' as const,
        sourceId: source.sourceId, lineIds: [], target: { taskGroupId: group.taskGroupId }, instructionFacts: { wordLimit: 2, numberAllowance: 'none' as const } }] };
    const onSaveDraft = vi.fn(async () => ({ revision: 2 }));
    render(<ReadingV2StudioShell mode="resume-draft" document={document} metadata={{ title: 'Teacher rule edit' }} actorId="teacher"
      authoringContext={context} resolvedSourceEvidence={[source]} onSaveDraft={onSaveDraft} />);
    fireEvent.change(screen.getByLabelText('Sentence completion word limit'), { target: { value: '1' } });
    expect(screen.getByRole('button', { name: 'Publish', exact: true })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Save Draft', exact: true }));
    await waitFor(() => expect(onSaveDraft).toHaveBeenCalledOnce());
    const saved = onSaveDraft.mock.calls[0][0];
    expect(saved.document.taskGroups[group.taskGroupId].instructionBlocks[0].text).toContain('ONE WORD ONLY');
    expect(saved.authoringContext.interpretations[0]).toMatchObject({ actorId: 'teacher', instructionFacts: { wordLimit: 1, numberAllowance: 'none' } });
    expect(saved.authoringContext.requirements[0].instructionFacts.wordLimit).toBe(2);
  });

  it('offers the exact compatible bank association and resolves it from Review', async () => {
    const wrongDocument = createReadingV2CanonicalFixture('yes-no-not-given');
    const rightDocument = createReadingV2CanonicalFixture('matching-features');
    const rightGroupId = Object.values(rightDocument.taskGroups)[0]!.taskGroupId;
    rightDocument.taskGroups[rightGroupId] = {
      ...rightDocument.taskGroups[rightGroupId]!,
      groupTitle: 'Questions 9-13',
    };
    const document: ReadingV2Document = {
      ...wrongDocument,
      sectionIds: [...wrongDocument.sectionIds, ...rightDocument.sectionIds],
      sections: { ...wrongDocument.sections, ...rightDocument.sections },
      stimuli: { ...wrongDocument.stimuli, ...rightDocument.stimuli },
      anchors: { ...wrongDocument.anchors, ...rightDocument.anchors },
      taskGroups: { ...wrongDocument.taskGroups, ...rightDocument.taskGroups },
      interactions: { ...wrongDocument.interactions, ...rightDocument.interactions },
      optionSets: { ...wrongDocument.optionSets, ...rightDocument.optionSets },
    };
    const wrongGroup = Object.values(wrongDocument.taskGroups)[0]!;
    const rightOptions = rightDocument.optionSets[rightDocument.taskGroups[rightGroupId]!.optionSetRefs[0]!]!.options;
    const source: ReadingV2AuthoringSourceRecord = {
      kind: 'reading-v2-import-source',
      schemaVersion: 1,
      sourceId: 'association-source',
      ownerId: 'teacher',
      createdAt: '2026-11-07',
      sourceKind: 'pasted-text',
      rawText: 'A Feature A\nB Feature B\nC Feature C\nD Feature D\nE Feature E',
      lineIndex: [{ lineId: 'bank-line', lineNumber: 1, rawText: 'A Feature A', normalizedText: 'A Feature A' }],
    };
    const authoringContext = {
      ...createReadingV2ManualAuthoringContext(),
      scope: { kind: 'supplied' as const, requirementIds: ['association-bank'] },
      requirements: [{
        requirementId: 'association-bank',
        sourceId: source.sourceId,
        kind: 'bank' as const,
        lineIds: ['bank-line'],
        expectedTaskType: 'matching-features' as const,
        target: { taskGroupId: wrongGroup.taskGroupId, sectionId: wrongGroup.sectionId },
        bankItems: rightOptions.map(({ label, text }) => ({ label, text })),
      }],
    };
    const onSaveDraft = vi.fn(async (snapshot: any) => ({ revision: snapshot.revision + 1 }));

    render(<ReadingV2StudioShell
      mode="resume-draft"
      document={document}
      metadata={{ title: 'Association recovery' }}
      actorId="teacher"
      authoringContext={authoringContext}
      resolvedSourceEvidence={[source]}
      onSaveDraft={onSaveDraft}
    />);

    fireEvent.click(screen.getByRole('button', { name: 'Review 1 issue' }));
    const dialog = screen.getByRole('dialog', { name: 'Review issues' });
    const link = within(dialog).getByRole('button', { name: 'Link to Questions 9-13' });
    fireEvent.click(link);

    await waitFor(() => expect(onSaveDraft).toHaveBeenCalledOnce());
    expect(onSaveDraft.mock.calls[0]![0].authoringContext.requirements[0]).toMatchObject({
      target: { taskGroupId: rightGroupId },
    });
    await waitFor(() => expect(within(dialog).getByText('All issues resolved.')).toBeInTheDocument());
  });

  it('edits the top title directly inline and publishes the updated metadata title', async () => {
    const document = createPublishableThreePassageDocument();
    const onPublish = vi.fn(async () => ({
      snapshotVersionId: 'snapshot-renamed-title',
      firebaseCommitStatus: 'committed' as const,
    }));

    render(
      <ReadingV2StudioShell
        mode="resume-draft"
        draftId="renamed-title-draft"
        document={document}
        metadata={{ title: 'Original Reading Title' }}
        onPublish={onPublish}
      />,
    );

    const titleInput = screen.getByLabelText('Test title');
    expect(titleInput).toHaveValue('Original Reading Title');
    fireEvent.change(titleInput, { target: { value: 'Edited Reading Title' } });
    expect(titleInput).toHaveValue('Edited Reading Title');

    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));

    await waitFor(() => expect(onPublish).toHaveBeenCalledOnce());
    expect(onPublish.mock.calls[0]?.[0].metadata).toMatchObject({
      title: 'Edited Reading Title',
    });
  });

  it('publishes full-test public visibility from the Top Bar Settings popover', async () => {
    const document = createPublishableThreePassageDocument();
    const onPublish = vi.fn(async () => ({
      snapshotVersionId: 'snapshot-master-public',
      firebaseCommitStatus: 'committed' as const,
    }));

    render(
      <ReadingV2StudioShell
        mode="resume-draft"
        draftId="master-public-draft"
        document={document}
        metadata={{ title: 'Master Visibility Test', materialKind: 'full-test', visibility: 'private' }}
        onPublish={onPublish}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Test settings' }));
    const visibilitySelect = screen.getByLabelText('Visibility');
    expect(visibilitySelect).toHaveValue('private');

    fireEvent.change(visibilitySelect, { target: { value: 'public' } });
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));

    await waitFor(() => expect(onPublish).toHaveBeenCalledOnce());
    expect(onPublish.mock.calls[0]?.[0].metadata).toMatchObject({
      materialKind: 'full-test',
      visibility: 'public',
    });
  });

  it('preserves hidden test-type metadata when publishing from Studio', async () => {
    const document = createPublishableThreePassageDocument();
    const onPublish = vi.fn(async () => ({
      snapshotVersionId: 'snapshot-hidden-metadata',
      firebaseCommitStatus: 'committed' as const,
      firebaseCommitPath: 'reading_v2/publish_commits/hidden-metadata:snapshot-hidden-metadata',
      firebaseOperationCount: 1,
    }));

    render(
      <ReadingV2StudioShell
        mode="resume-draft"
        draftId="hidden-metadata-draft"
        document={document}
        metadata={{
          title: 'Hidden metadata full test',
          primaryTestTypeId: 'ielts',
          testTypeIds: ['ielts'],
        }}
        onPublish={onPublish}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));

    await waitFor(() => expect(onPublish).toHaveBeenCalledOnce());
    expect(onPublish.mock.calls[0]?.[0].metadata).toMatchObject({
      primaryTestTypeId: 'ielts',
      testTypeIds: ['ielts'],
    });
  });

  it('uses an exit confirmation before leaving the workspace', () => {
    const onExit = vi.fn();
    render(<ReadingV2StudioShell mode="create-blank" onExit={onExit} />);

    fireEvent.click(screen.getByRole('button', { name: 'Exit' }));

    expect(onExit).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Exit confirmation')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Leave Workspace' }));
    expect(onExit).toHaveBeenCalledOnce();
  });
});


describe('structured passage edits', () => {
  it('keeps linked blocks and rejects deleting a referenced block', () => {
    const document = createReadingV2CanonicalFixture('matching-headings');
    const section = document.sections[document.sectionIds[0]]!;
    const stimulus = document.stimuli[section.stimulusIds[0]]!;
    if (stimulus.content.kind !== 'passage-content') throw new Error('Expected passage');
    const paragraphs = stimulus.content.paragraphs.map((paragraph, index) => index === 0
      ? { ...paragraph, text: 'Edited **first** block' }
      : { ...paragraph, blockKind: 'heading' as const, headingLevel: 2 as const });
    const updated = updateReadingV2PassageText(document, 1, paragraphs);
    expect(updated?.stimuli[stimulus.stimulusId]?.content).toEqual({ kind: 'passage-content', paragraphs });
    expect(updated?.taskGroups).toEqual(document.taskGroups);
    expect(updated?.anchors[paragraphs[1]!.anchorId!]).toEqual(document.anchors[paragraphs[1]!.anchorId!]);
    expect(updateReadingV2PassageText(document, 1, paragraphs.slice(0, 1))).toBeNull();
  });

  it('allows passage edits while an unrelated flowchart is incomplete', () => {
    const original = createReadingV2CanonicalFixture('matching-headings');
    const section = original.sections[original.sectionIds[0]]!;
    const stimulus = original.stimuli[section.stimulusIds[0]]!;
    if (stimulus.content.kind !== 'passage-content') throw new Error('Expected passage');
    const extraId = readingV2Ids.stimulusId('incomplete-flow');
    const document = {
      ...original,
      sections: { ...original.sections, [section.sectionId]: { ...section, stimulusIds: [...section.stimulusIds, extraId] } },
      stimuli: { ...original.stimuli, [extraId]: { stimulusId: extraId, kind: 'flowchart-shell' as const, content: { kind: 'flowchart-content' as const, steps: [] }, anchorIds: [] } },
    };
    expect(() => deserializeReadingV2CanonicalToEditorDocument(document)).toThrow();
    const paragraphs = stimulus.content.paragraphs.map((paragraph, index) => index ? paragraph : { ...paragraph, text: 'Edited' });
    expect(updateReadingV2PassageText(document, 1, paragraphs)?.stimuli[stimulus.stimulusId]?.content).toEqual({ kind: 'passage-content', paragraphs });
  });

  it('rejects deletion of a context anchor and duplicate or foreign anchors', () => {
    const original = createReadingV2CanonicalFixture('matching-headings');
    const section = original.sections[original.sectionIds[0]]!;
    const stimulus = original.stimuli[section.stimulusIds[0]]!;
    if (stimulus.content.kind !== 'passage-content') throw new Error('Expected passage');
    const [first, second] = stimulus.content.paragraphs;
    const groups = Object.fromEntries(Object.entries(original.taskGroups).map(([id, group]) => [id, {
      ...group, stimulusRefs: group.stimulusRefs.map((ref) => ({ ...ref, anchorIds: [first!.anchorId!] })),
    }]));
    const interactions = Object.fromEntries(Object.entries(original.interactions).map(([id, interaction]) => [id, {
      ...interaction, primaryAnchorId: first!.anchorId, contextAnchorIds: [second!.anchorId!],
    }]));
    const document = { ...original, taskGroups: groups, interactions };
    expect(updateReadingV2PassageText(document, 1, [first!])).toBeNull();
    expect(updateReadingV2PassageText(document, 1, [first!, { ...second!, anchorId: first!.anchorId }])).toBeNull();
    const foreign = readingV2Ids.anchorId('foreign-anchor');
    const withForeign = { ...document, anchors: { ...document.anchors, [foreign]: { anchorId: foreign, stimulusId: readingV2Ids.stimulusId('other'), kind: 'paragraph' as const } } };
    expect(updateReadingV2PassageText(withForeign, 1, [first!, second!, { anchorId: foreign, text: 'Pasted' }])).toBeNull();
  });

  it('blocks Publish in Studio on Tier 2 grading-blocker (source-unavailable) while allowing Save Draft, and allows Publish on Tier 3 advisory', async () => {
    const document = createReadingV2CanonicalFixture('sentence-completion');
    const sectionId = document.sectionIds[0]!;
    const stimulusId = document.sections[sectionId]!.stimulusIds[0]!;
    const groupId = document.sections[sectionId]!.taskGroupIds[0]!;
    const interactionId = document.taskGroups[groupId]!.interactionIds[0]!;
    const onSaveDraft = vi.fn().mockResolvedValue({ revision: 2 });
    const onPublish = vi.fn().mockResolvedValue({ snapshotVersionId: 'snap-3tier' });

    const { unmount } = render(
      <ReadingV2StudioShell
        mode="create-from-import"
        document={document}
        metadata={{ title: 'Tier 2 Studio Gate', materialKind: 'task-group-material' }}
        authoringContext={{
          origin: { kind: 'import', sourceId: 'missing-source-studio' },
          scope: { kind: 'supplied', requirementIds: ['req-key'] },
          requirements: [{ requirementId: 'req-key', kind: 'answer-key', sourceId: 'missing-source-studio', lineIds: ['l1'], sourceQuestionNumber: 1, target: { interactionId } }],
          interpretations: [],
          unboundTargets: [],
        }}
        resolvedSourceEvidence={[]}
        onSaveDraft={onSaveDraft}
        onPublish={onPublish}
      />,
    );

    expect(screen.getByRole('button', { name: /^Publish$/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Review 1 issue/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Save Draft/i }));
    await waitFor(() => expect(onSaveDraft).toHaveBeenCalledTimes(1));
    expect(onPublish).not.toHaveBeenCalled();
    unmount();

    const sourceRecord = {
      kind: 'reading-v2-import-source' as const,
      schemaVersion: 1 as const,
      sourceId: 'src-studio-advisory',
      ownerId: 'teacher-1',
      createdAt: '2026-06-01T00:00:00.000Z',
      sourceKind: 'paste' as const,
      rawText: 'Omitted passage text',
      lineIndex: [{ lineId: 'l1', lineNumber: 1, rawText: 'Omitted passage text', normalizedText: 'omitted passage text' }],
    };

    render(
      <ReadingV2StudioShell
        mode="create-from-import"
        document={document}
        metadata={{ title: 'Tier 3 Studio Gate', materialKind: 'task-group-material' }}
        authoringContext={{
          origin: { kind: 'import', sourceId: sourceRecord.sourceId },
          scope: { kind: 'supplied', requirementIds: ['req-passage-inc'] },
          requirements: [{ requirementId: 'req-passage-inc', kind: 'passage', sourceId: sourceRecord.sourceId, lineIds: ['l1'], sourceText: 'Omitted passage text', passageNeedsComparison: true, target: { stimulusId, sectionId } }],
          interpretations: [],
          unboundTargets: [{ interactionId, taskGroupId: groupId, sectionId }],
        }}
        resolvedSourceEvidence={[sourceRecord]}
        onPublish={onPublish}
      />,
    );

    const advisoryPublishButton = screen.getByRole('button', { name: /^Publish$/i });
    expect(advisoryPublishButton).not.toBeDisabled();
    fireEvent.click(advisoryPublishButton);
    await waitFor(() => expect(onPublish).toHaveBeenCalledTimes(1));
  });

  it('jumps via J shortcut directly to exact later option input for option-text-required:<optionId>', async () => {
    const baseDoc = createReadingV2CanonicalFixture('multiple-choice');
    const group = Object.values(baseDoc.taskGroups)[0]!;
    const optionSetId = group.optionSetRefs[0]!;
    const optionSet = baseDoc.optionSets[optionSetId]!;
    const targetOption = optionSet.options[2]!;
    const docWithBlankLaterOption: ReadingV2Document = {
      ...baseDoc,
      optionSets: {
        ...baseDoc.optionSets,
        [optionSetId]: {
          ...optionSet,
          options: optionSet.options.map((opt, idx) => (idx === 2 ? { ...opt, text: '' } : opt)),
        },
      },
    };

    render(
      <ReadingV2StudioShell
        mode="resume-draft"
        document={docWithBlankLaterOption}
        metadata={{ title: 'Option Focus Test' }}
      />,
    );

    fireEvent.keyDown(window, { key: 'j' });

    await waitFor(() => {
      const exactOptionInput = document.querySelector<HTMLInputElement>(`[data-option-id="${targetOption.optionId}"]`);
      expect(exactOptionInput).toBeTruthy();
      expect(exactOptionInput).toHaveFocus();
    });
  });

  it('resolves source-passage-incomplete with 1-click Keep current passage text and renders no raw line-ID multi-select', async () => {
    const baseDoc = createReadingV2CanonicalFixture('sentence-completion');
    const sectionId = baseDoc.sectionIds[0]!;
    const stimulusId = baseDoc.sections[sectionId]!.stimulusIds[0]!;
    const onSaveDraft = vi.fn().mockResolvedValue({ revision: 3 });
    const sourceRecord: ReadingV2AuthoringSourceRecord = {
      kind: 'reading-v2-import-source',
      schemaVersion: 1,
      sourceId: 'src-keep-passage',
      ownerId: 'teacher-1',
      createdAt: '2026-06-01T00:00:00.000Z',
      sourceKind: 'pasted-text',
      rawText: 'Longer original passage text that differs.',
      lineIndex: [{ lineId: 'l1', lineNumber: 1, rawText: 'Longer original passage text that differs.', normalizedText: 'longer original passage text that differs' }],
    };

    render(
      <ReadingV2StudioShell
        mode="create-from-import"
        document={baseDoc}
        metadata={{ title: 'Keep Passage Text Test', materialKind: 'task-group-material' }}
        actorId="teacher-1"
        authoringContext={{
          origin: { kind: 'import', sourceId: sourceRecord.sourceId },
          scope: { kind: 'supplied', requirementIds: ['req-p1'] },
          requirements: [{
            requirementId: 'req-p1',
            kind: 'passage',
            sourceId: sourceRecord.sourceId,
            lineIds: ['l1'],
            sourceText: sourceRecord.rawText,
            passageNeedsComparison: true,
            target: { stimulusId, sectionId },
          }],
          interpretations: [],
          unboundTargets: [],
        }}
        resolvedSourceEvidence={[sourceRecord]}
        onSaveDraft={onSaveDraft}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Review 1 issue/i }));
    const dialog = screen.getByRole('dialog', { name: 'Review issues' });
    expect(dialog.querySelector('select[multiple]')).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep current passage text' }));
    await waitFor(() => expect(onSaveDraft).toHaveBeenCalledOnce());
    expect(within(dialog).getByText('All issues resolved.')).toBeInTheDocument();
  });
});
