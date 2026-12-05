import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { ListeningV2StudioShell } from './ListeningV2StudioShell';
import {
  createBlankListeningV2Document,
  createTaskGroupInDocument,
} from './listeningV2StudioFactories';
import {
  ListeningV2RevisionConflictError,
  type ListeningV2DraftRecord,
  type PublishListeningV2Result,
} from '../../../services/listening-v2/listeningV2Repository.service';
import { createCanonical40QuestionListeningV2Document } from '../../../services/listening-v2/fixtures/listeningV2CanonicalFixtures';
import { buildListeningV2StudentProjection } from '../../../services/listening-v2/listeningV2Projection.service';
import { toast } from '../../modern';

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

const FORBIDDEN_JARGON = [
  /\bstimulus\b/i,
  /\bcanonical\b/i,
  /\banchor\b/i,
  /Stable ID/i,
  /\binteractionId\b/,
  /\boptionSetId\b/,
  /\btaskGroupId\b/,
  /\bprojection\b/i,
];

function makeDraft(doc = createBlankListeningV2Document('Cambridge Practice 1')): ListeningV2DraftRecord {
  return {
    testId: 'lisv2_test_1',
    ownerId: 'teacher_1',
    revision: 1,
    document: doc,
    updatedAt: 1_700_000_000_000,
  };
}

describe('ListeningV2StudioShell', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders full-screen Studio top bar without TeacherHeader and with zero schema jargon', () => {
    const draft = makeDraft();
    const { container } = render(
      <ListeningV2StudioShell
        testId={draft.testId}
        initialDraft={draft}
        onBackToMaterials={vi.fn()}
        onSaveDraft={vi.fn()}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
      />,
    );

    expect(screen.getByTestId('lisv2-studio-shell')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Cambridge Practice 1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Back to Materials/i })).toBeInTheDocument();
    expect(container.querySelector('.teacher-header')).toBeNull();

    const visibleText = container.textContent ?? '';
    for (const pattern of FORBIDDEN_JARGON) {
      expect(visibleText).not.toMatch(pattern);
    }
  });

  it('switches Parts 1-4 tabs and toggles the collapsible Audio & Script desk', () => {
    const draft = makeDraft();
    render(
      <ListeningV2StudioShell
        testId={draft.testId}
        initialDraft={draft}
        onBackToMaterials={vi.fn()}
        onSaveDraft={vi.fn()}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
      />,
    );

    const part3Tab = screen.getByRole('tab', { name: /Part 3/i });
    fireEvent.click(part3Tab);
    expect(part3Tab).toHaveAttribute('aria-selected', 'true');

    // Collapse desk
    fireEvent.click(screen.getByRole('button', { name: /Collapse audio and script desk/i }));
    expect(screen.getByRole('button', { name: /Expand audio and script desk/i })).toBeInTheDocument();

    // Expand desk
    fireEvent.click(screen.getByRole('button', { name: /Expand audio and script desk/i }));
    expect(screen.getByText(/Audio & Script/i)).toBeInTheDocument();
  });

  it('adds question groups via Add Question Group modal including table, visual-labelling hotspot, and multi-slot short-answer', () => {
    const draft = makeDraft();
    render(
      <ListeningV2StudioShell
        testId={draft.testId}
        initialDraft={draft}
        onBackToMaterials={vi.fn()}
        onSaveDraft={vi.fn()}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
      />,
    );

    // 1. Add Table Completion
    fireEvent.click(screen.getAllByRole('button', { name: /\+ Add Question Group/i })[0]);
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Search question types/i), {
      target: { value: 'Table' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: /Table Completion/i }));
    expect(screen.getByRole('button', { name: /\+ Add Row/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /\+ Add Row/i }));

    // 2. Add Short-Answer (List TWO items -> acceptedAnswerGroups)
    fireEvent.click(screen.getAllByRole('button', { name: /\+ Add Question Group/i })[0]);
    const dialog2 = screen.getByRole('dialog');
    fireEvent.click(within(dialog2).getByRole('button', { name: /Short-Answer Questions/i }));
    const answerModeSelect = screen.getByLabelText(/Answer slots/i);
    fireEvent.change(answerModeSelect, { target: { value: '2' } });
    expect(screen.getByText(/Item 1 accepted synonyms/i)).toBeInTheDocument();
    expect(screen.getByText(/Item 2 accepted synonyms/i)).toBeInTheDocument();

    // 3. Add Visual Labelling & place a % hotspot on image stage
    fireEvent.click(screen.getAllByRole('button', { name: /\+ Add Question Group/i })[0]);
    const dialog3 = screen.getByRole('dialog');
    fireEvent.click(within(dialog3).getByRole('button', { name: /Labelling/i }));
    fireEvent.change(screen.getByLabelText(/Visual image URL/i), {
      target: { value: 'https://cdn.example.com/campus-map.png' },
    });
    const stage = screen.getByTestId(/^lisv2-studio-hotspot-stage-/);
    Object.defineProperty(stage, 'getBoundingClientRect', {
      value: () => ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200 }),
    });
    fireEvent.click(stage, { clientX: 100, clientY: 100 });
    expect(screen.getByText(/25%.*50%/i)).toBeInTheDocument();
  });

  it('shows live Review Issues blockers vs suggestions and jumps to the target part/group', () => {
    const blank = createBlankListeningV2Document('Issue Jump Test');
    const { doc } = createTaskGroupInDocument(blank, 2, 'multiple-choice');
    const draft = makeDraft(doc);

    render(
      <ListeningV2StudioShell
        testId={draft.testId}
        initialDraft={draft}
        onBackToMaterials={vi.fn()}
        onSaveDraft={vi.fn()}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Review Issues/i }));
    const panel = screen.getByRole('dialog', { name: /Review Issues/i });
    expect(within(panel).getByText(/Publish Blockers/i)).toBeInTheDocument();

    const jumpButtons = within(panel).getAllByRole('button', { name: /Jump/i });
    expect(jumpButtons.length).toBeGreaterThan(0);
    fireEvent.click(jumpButtons[0]);
  });

  it('opens Preview overlay with Desktop/Mobile 390px and Inspera Strict/Practice toggles', () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const draft = makeDraft(doc);

    render(
      <ListeningV2StudioShell
        testId={draft.testId}
        initialDraft={draft}
        onBackToMaterials={vi.fn()}
        onSaveDraft={vi.fn()}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Preview/i }));
    const previewDialog = screen.getByRole('dialog', { name: /Student Runtime Preview/i });
    expect(previewDialog).toBeInTheDocument();

    const mobileBtn = within(previewDialog).getByRole('button', { name: /Mobile \(390px\)/i });
    fireEvent.click(mobileBtn);
    expect(mobileBtn).toHaveAttribute('aria-pressed', 'true');

    const practiceBtn = within(previewDialog).getByRole('button', { name: /Practice Controls/i });
    fireEvent.click(practiceBtn);
    expect(practiceBtn).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(within(previewDialog).getByRole('button', { name: /Close Preview/i }));
    expect(screen.queryByRole('dialog', { name: /Student Runtime Preview/i })).not.toBeInTheDocument();
  });

  it('handles revision conflict modal with Keep as copy and Reload latest', async () => {
    const draft = makeDraft();
    const remoteDraft: ListeningV2DraftRecord = {
      ...draft,
      revision: 3,
      document: { ...draft.document, title: 'Remote Updated Title' },
    };

    const onSaveDraft = vi
      .fn()
      .mockRejectedValueOnce(new ListeningV2RevisionConflictError(1, 3, remoteDraft));
    const onDuplicateAsCopy = vi.fn().mockResolvedValue({
      ...draft,
      testId: 'lisv2_copy_2',
      revision: 1,
      document: { ...draft.document, title: 'Cambridge Practice 1 (Copy)' },
    });

    render(
      <ListeningV2StudioShell
        testId={draft.testId}
        initialDraft={draft}
        onBackToMaterials={vi.fn()}
        onSaveDraft={onSaveDraft}
        onDuplicateAsCopy={onDuplicateAsCopy}
        onPublishDraft={vi.fn()}
      />,
    );

    // Trigger conflict
    fireEvent.click(screen.getByRole('button', { name: /Save Draft/i }));
    const conflictDialog = await screen.findByRole('dialog', { name: /Draft Revision Conflict/i });

    // Test Reload latest
    fireEvent.click(within(conflictDialog).getByRole('button', { name: /Reload latest/i }));
    await waitFor(() => {
      expect(screen.getByDisplayValue('Remote Updated Title')).toBeInTheDocument();
    });

    // Trigger conflict again and test Keep as copy
    onSaveDraft.mockRejectedValueOnce(new ListeningV2RevisionConflictError(3, 4, remoteDraft));
    fireEvent.click(screen.getByRole('button', { name: /Save Draft/i }));
    const conflictDialog2 = await screen.findByRole('dialog', { name: /Draft Revision Conflict/i });
    fireEvent.click(within(conflictDialog2).getByRole('button', { name: /Keep as copy/i }));

    await waitFor(() => {
      expect(onDuplicateAsCopy).toHaveBeenCalledTimes(1);
      expect(toast.success).toHaveBeenCalled();
    });
  });

  it('publishes a valid test with visibility selection, updates Published v1 badge, and calls toast.success', async () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const draft = makeDraft(doc);

    const onSaveDraft = vi.fn().mockResolvedValue({ ...draft, revision: 2 });
    const projection = buildListeningV2StudentProjection(doc, {
      testId: draft.testId,
      versionId: 'lisv2_test_1_v1_1700000000001',
      includeTranscript: false,
    });
    const publishResult: PublishListeningV2Result = {
      version: {
        versionId: 'lisv2_test_1_v1_1700000000001',
        versionNumber: 1,
        testId: draft.testId,
        ownerId: draft.ownerId,
        publishedAt: 1_700_000_000_001,
        document: doc,
      },
      projection,
      metadata: {
        engine: 'listening-v2',
        testId: draft.testId,
        ownerId: draft.ownerId,
        title: doc.title,
        description: doc.description,
        difficulty: doc.difficulty,
        tags: doc.tags,
        visibility: 'public',
        state: 'published',
        latestVersionId: 'lisv2_test_1_v1_1700000000001',
        latestVersionNumber: 1,
        totalQuestions: projection.totalQuestions,
        durationMinutes: doc.durationMinutes,
        updatedAt: 1_700_000_000_001,
      },
      catalogBridge: {
        id: draft.testId,
        engine: 'listening-v2',
        skill: 'Listening',
        type: 'ielts',
        testType: 'IELTS',
        title: doc.title,
        description: doc.description,
        difficulty: doc.difficulty,
        tags: doc.tags,
        duration: doc.durationMinutes,
        totalQuestions: projection.totalQuestions,
        listeningV2VersionId: 'lisv2_test_1_v1_1700000000001',
        listeningV2VersionNumber: 1,
        ownerId: draft.ownerId,
        createdBy: draft.ownerId,
        visibility: 'public',
        isPublic: true,
        isPublished: true,
        updatedAt: 1_700_000_000_001,
      },
    };
    const onPublishDraft = vi.fn().mockResolvedValue(publishResult);

    render(
      <ListeningV2StudioShell
        testId={draft.testId}
        initialDraft={draft}
        onBackToMaterials={vi.fn()}
        onSaveDraft={onSaveDraft}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={onPublishDraft}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /^Publish$/i }));
    const publishDialog = screen.getByRole('dialog', { name: /Publish Listening Test/i });
    fireEvent.click(within(publishDialog).getByLabelText(/Public/i));
    fireEvent.click(within(publishDialog).getByRole('button', { name: /Confirm Publish/i }));

    await waitFor(() => {
      expect(onPublishDraft).toHaveBeenCalledWith('public', draft.revision, {
        publishDerivedPartsPublic: false,
      });
      expect(screen.getByText(/Published v1/i)).toBeInTheDocument();
      expect(toast.success).toHaveBeenCalled();
    });
  });

  it('preserves 1,500 in ShortAnswer multi-slot synonyms, syncs group.mode, and uses allowThousandsNormalization', async () => {
    const draft = makeDraft();
    const onSaveDraft = vi.fn().mockImplementation(async (nextDoc, rev) => ({
      ...draft,
      revision: rev + 1,
      document: nextDoc,
    }));

    render(
      <ListeningV2StudioShell
        testId={draft.testId}
        initialDraft={draft}
        onBackToMaterials={vi.fn()}
        onSaveDraft={onSaveDraft}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
      />,
    );

    fireEvent.click(screen.getAllByRole('button', { name: /\+ Add Question Group/i })[0]);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Short-Answer Questions/i }));

    // Singular heading when slotCount === 1
    expect(screen.getByText(/^Question 1$/i)).toBeInTheDocument();

    // Switch to 2 slots -> plural heading + mode synced to 'multi-slot'
    fireEvent.change(screen.getByLabelText(/Answer slots/i), { target: { value: '2' } });
    expect(screen.getAllByText(/^Questions 1–2$/i).length).toBeGreaterThanOrEqual(1);

    // Enter 1,500 / fifteen hundred -> comma must NOT split 1,500!
    fireEvent.change(screen.getByLabelText(/Item 1 synonyms/i), {
      target: { value: '1,500 / fifteen hundred' },
    });

    // Add a second short-answer question to verify allowThousandsNormalization on newly added item
    fireEvent.click(screen.getByRole('button', { name: /^\+ Add question$/i }));
    fireEvent.click(screen.getByRole('button', { name: /Save Draft/i }));

    await waitFor(() => expect(onSaveDraft).toHaveBeenCalledTimes(1));
    const savedDoc = onSaveDraft.mock.calls[0][0];
    const groupId = savedDoc.parts[0].taskGroupIds[0];
    const saGroup = savedDoc.taskGroups[groupId];
    expect(saGroup.mode).toBe('multi-slot');
    const firstInt = savedDoc.interactions[saGroup.interactionIds[0]];
    expect(firstInt.scoringRule.acceptedAnswerGroups[0]).toEqual(['1,500', 'fifteen hundred']);
    const secondInt = savedDoc.interactions[saGroup.interactionIds[1]];
    expect(secondInt.scoringRule.allowThousandsNormalization).toBe(true);
    expect('normalizeThousands' in secondInt.scoringRule).toBe(false);
  });

  it('supports Table row/col remove, rowSpan/colSpan, header toggle, and Remove blank pruning', async () => {
    const draft = makeDraft();
    const onSaveDraft = vi.fn().mockImplementation(async (nextDoc, rev) => ({
      ...draft,
      revision: rev + 1,
      document: nextDoc,
    }));

    render(
      <ListeningV2StudioShell
        testId={draft.testId}
        initialDraft={draft}
        onBackToMaterials={vi.fn()}
        onSaveDraft={onSaveDraft}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
      />,
    );

    fireEvent.click(screen.getAllByRole('button', { name: /\+ Add Question Group/i })[0]);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Table Completion/i }));

    // Add a row & column, set rowSpan=2 and colSpan=2 on row 1 col 1, toggle role
    fireEvent.click(screen.getByRole('button', { name: /\+ Add Row/i }));
    fireEvent.click(screen.getByRole('button', { name: /\+ Add Column/i }));
    fireEvent.change(screen.getByLabelText(/Row span row 1 col 1/i), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText(/Col span row 1 col 1/i), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: /Toggle header role row 2 col 1/i }));

    // Insert a blank in row 3 col 1 then remove row 3 -> blank should be pruned cleanly
    const blankButtons = screen.getAllByRole('button', { name: /\+ Blank/i });
    fireEvent.click(blankButtons[blankButtons.length - 1]);
    expect(screen.getByTestId('lisv2-studio-question-count')).toHaveTextContent('2 / 40');

    fireEvent.click(screen.getByRole('button', { name: /^Remove Row$/i }));
    expect(screen.getByTestId('lisv2-studio-question-count')).toHaveTextContent('1 / 40');

    fireEvent.click(screen.getByRole('button', { name: /^Remove Column$/i }));
    fireEvent.click(screen.getByRole('button', { name: /Save Draft/i }));

    await waitFor(() => expect(onSaveDraft).toHaveBeenCalledTimes(1));
    const savedDoc = onSaveDraft.mock.calls[0][0];
    const tableGroup = savedDoc.taskGroups[savedDoc.parts[0].taskGroupIds[0]];
    expect(tableGroup.rows).toHaveLength(2);
    expect(tableGroup.rows[0]).toHaveLength(2);
    expect(tableGroup.rows[0][0].rowSpan).toBe(2);
    expect(tableGroup.rows[0][0].colSpan).toBe(2);
    expect(tableGroup.rows[1][0].role).toBe('header');
  });

  it('syncs VisualLabelling interaction optionSetId when switching hotspot-drag <-> text-entry', async () => {
    const draft = makeDraft();
    const onSaveDraft = vi.fn().mockImplementation(async (nextDoc, rev) => ({
      ...draft,
      revision: rev + 1,
      document: nextDoc,
    }));

    render(
      <ListeningV2StudioShell
        testId={draft.testId}
        initialDraft={draft}
        onBackToMaterials={vi.fn()}
        onSaveDraft={onSaveDraft}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
      />,
    );

    fireEvent.click(screen.getAllByRole('button', { name: /\+ Add Question Group/i })[0]);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Labelling/i }));

    // Switch to text-entry -> optionSetId cleared on group & interactions
    fireEvent.change(screen.getByLabelText(/Visual presentation/i), {
      target: { value: 'text-entry' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save Draft/i }));
    await waitFor(() => expect(onSaveDraft).toHaveBeenCalledTimes(1));
    const textEntryDoc = onSaveDraft.mock.calls[0][0];
    const vlGroupId = textEntryDoc.parts[0].taskGroupIds[0];
    expect(textEntryDoc.taskGroups[vlGroupId].optionSetId).toBeUndefined();
    expect(textEntryDoc.interactions[textEntryDoc.taskGroups[vlGroupId].interactionIds[0]].optionSetId).toBeUndefined();

    // Switch back to split-matrix -> optionSetId attached to group & interactions with valid letter answer
    fireEvent.change(screen.getByLabelText(/Visual presentation/i), {
      target: { value: 'split-matrix' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save Draft/i }));
    await waitFor(() => expect(onSaveDraft).toHaveBeenCalledTimes(2));
    const matrixDoc = onSaveDraft.mock.calls[1][0];
    const newOptSetId = matrixDoc.taskGroups[vlGroupId].optionSetId;
    expect(newOptSetId).toBeTruthy();
    expect(matrixDoc.interactions[matrixDoc.taskGroups[vlGroupId].interactionIds[0]].optionSetId).toBe(newOptSetId);
  });

  it('guards Back to Materials with Unsaved Changes dialog and shows Part audio dot for externalAudio', async () => {
    const doc = createBlankListeningV2Document('External Audio Test');
    const docWithExternalAudio = {
      ...doc,
      parts: doc.parts.map((p) =>
        p.partNumber === 1
          ? {
              ...p,
              audio: {
                audioUrl: '',
                externalAudio: {
                  assetId: 'b2_asset_123',
                  provider: 'b2' as const,
                },
              },
            }
          : p,
      ),
    };
    const draft = makeDraft(docWithExternalAudio);
    const onBackToMaterials = vi.fn();
    const onSaveDraft = vi.fn().mockResolvedValue({ ...draft, revision: 2 });

    render(
      <ListeningV2StudioShell
        testId={draft.testId}
        initialDraft={draft}
        onBackToMaterials={onBackToMaterials}
        onSaveDraft={onSaveDraft}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
      />,
    );

    // Part 1 tab renders the audio indicator dot for externalAudio.assetId
    const part1Tab = screen.getByTestId('lisv2-studio-part-tab-1');
    expect(part1Tab.querySelector('.lisv2-studio-audio-dot')).not.toBeNull();

    // Make an unsaved edit
    fireEvent.change(screen.getByLabelText(/Test title/i), {
      target: { value: 'Unsaved Modified Title' },
    });

    // Click Back to Materials -> must open Unsaved Changes dialog and NOT navigate yet
    fireEvent.click(screen.getByRole('button', { name: /Back to Materials/i }));
    expect(onBackToMaterials).not.toHaveBeenCalled();
    const unsavedDialog = screen.getByRole('dialog', { name: /Unsaved Changes/i });
    expect(unsavedDialog).toBeInTheDocument();

    // Stay & Save triggers save and keeps user in Studio
    fireEvent.click(within(unsavedDialog).getByRole('button', { name: /Stay & Save/i }));
    await waitFor(() => expect(onSaveDraft).toHaveBeenCalledTimes(1));
    expect(onBackToMaterials).not.toHaveBeenCalled();

    // Make another edit and choose Discard & Leave -> calls onBackToMaterials
    fireEvent.change(screen.getByLabelText(/Test title/i), {
      target: { value: 'Second Unsaved Edit' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Back to Materials/i }));
    const unsavedDialog2 = screen.getByRole('dialog', { name: /Unsaved Changes/i });
    fireEvent.click(within(unsavedDialog2).getByRole('button', { name: /Discard & Leave/i }));
    expect(onBackToMaterials).toHaveBeenCalledTimes(1);
  });
});
