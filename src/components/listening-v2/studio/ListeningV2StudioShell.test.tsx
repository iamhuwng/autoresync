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

function clickSaveDraftFromOverflow() {
  fireEvent.click(screen.getByTestId('lisv2-studio-overflow-btn'));
  fireEvent.click(screen.getByRole('button', { name: /Save Draft|Save failed · Retry/i }));
}

function openAddGroupModal() {
  const bottomBtn = screen.queryByTestId('lisv2-studio-add-group-btn');
  if (bottomBtn) {
    fireEvent.click(bottomBtn);
    return;
  }
  fireEvent.click(screen.getByTestId('lisv2-empty-start-manual-btn'));
}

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
    const header = container.querySelector('header.lisv2-amb-header') as HTMLElement;
    expect(header).not.toBeNull();
    // Single canonical Back button lives directly in header.lisv2-amb-header even when sidebar is expanded
    const backButtonsExpanded = screen.getAllByRole('button', { name: /Back to Materials/i });
    expect(backButtonsExpanded).toHaveLength(1);
    expect(within(header).getByTestId('lisv2-studio-back-btn')).toBe(backButtonsExpanded[0]);
    expect(backButtonsExpanded[0]).toHaveAttribute('title', 'Back to Teacher Lobby');
    expect(container.querySelector('.teacher-header')).toBeNull();

    const visibleText = container.textContent ?? '';
    for (const pattern of FORBIDDEN_JARGON) {
      expect(visibleText).not.toMatch(pattern);
    }
  });

  it('switches Parts 1-4 tabs, defaults to light theme with toggle, and collapses/expands the 2-column Audio & Transcript sidebar', () => {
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

    // Light theme is default, and quiet toggle switches to dark on demand
    const shell = screen.getByTestId('lisv2-studio-shell');
    expect(shell).toHaveAttribute('data-studio-theme', 'light');
    const themeToggle = screen.getByTestId('lisv2-studio-theme-toggle');
    expect(themeToggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(themeToggle);
    expect(shell).toHaveAttribute('data-studio-theme', 'dark');
    expect(themeToggle).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(themeToggle);
    expect(shell).toHaveAttribute('data-studio-theme', 'light');

    const part3Tab = screen.getByRole('tab', { name: /Part 3/i });
    fireEvent.click(part3Tab);
    expect(part3Tab).toHaveAttribute('aria-selected', 'true');

    // Left floating glass sidebar holds persistent Part Audio + live side-by-side Transcript
    expect(screen.getByTestId('lisv2-part-audio-ribbon')).toBeInTheDocument();
    expect(screen.getByTestId('lisv2-transcript-drawer')).toBeInTheDocument();
    expect(screen.queryByTestId('lisv2-transcript-drawer-backdrop')).not.toBeInTheDocument();

    // Collapse sidebar -> reveals compact Mini Audio Strip for wide tables/maps, and keeps single Back button in header
    fireEvent.click(screen.getByTestId('lisv2-toggle-sidebar-btn'));
    expect(screen.getByTestId('lisv2-mini-audio-strip')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Back to Materials/i })).toHaveLength(1);
    expect(screen.getByTestId('lisv2-studio-back-btn').closest('header.lisv2-amb-header')).not.toBeNull();

    // Expand sidebar back via Mini Audio Strip
    fireEvent.click(screen.getByTestId('lisv2-show-sidebar-btn'));
    expect(screen.queryByTestId('lisv2-mini-audio-strip')).not.toBeInTheDocument();
    expect(screen.getByTestId('lisv2-transcript-drawer')).toBeInTheDocument();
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
    openAddGroupModal();
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Search question types/i), {
      target: { value: 'Table' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: /Table Completion/i }));
    expect(screen.getByRole('button', { name: /^\+ Row$/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^\+ Row$/i }));

    // 2. Add Short-Answer (List TWO items -> acceptedAnswerGroups)
    openAddGroupModal();
    const dialog2 = screen.getByRole('dialog');
    fireEvent.click(within(dialog2).getByRole('button', { name: /Short-Answer Questions/i }));
    const answerModeSelect = screen.getByLabelText(/Answer slots/i);
    fireEvent.change(answerModeSelect, { target: { value: '2' } });
    expect(screen.getByText(/Item 1 accepted synonyms/i)).toBeInTheDocument();
    expect(screen.getByText(/Item 2 accepted synonyms/i)).toBeInTheDocument();

    // 3. Add Visual Labelling & place a % hotspot on image stage
    openAddGroupModal();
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
    clickSaveDraftFromOverflow();
    const conflictDialog = await screen.findByRole('dialog', { name: /Draft Revision Conflict/i });

    // Test Reload latest
    fireEvent.click(within(conflictDialog).getByRole('button', { name: /Reload latest/i }));
    await waitFor(() => {
      expect(screen.getByDisplayValue('Remote Updated Title')).toBeInTheDocument();
    });

    // Trigger conflict again and test Keep as copy
    onSaveDraft.mockRejectedValueOnce(new ListeningV2RevisionConflictError(3, 4, remoteDraft));
    clickSaveDraftFromOverflow();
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
    const onPublishSuccess = vi.fn();

    render(
      <ListeningV2StudioShell
        testId={draft.testId}
        initialDraft={draft}
        onBackToMaterials={vi.fn()}
        onSaveDraft={onSaveDraft}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={onPublishDraft}
        onPublishSuccess={onPublishSuccess}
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
      expect(onPublishSuccess).toHaveBeenCalledTimes(1);
      expect(onPublishSuccess).toHaveBeenCalledWith(publishResult);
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

    openAddGroupModal();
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
    clickSaveDraftFromOverflow();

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

  it('supports Table row/col remove, merge/split, header toggle, and Remove blank pruning', async () => {
    const draft = makeDraft();
    const onSaveDraft = vi.fn().mockImplementation(async (nextDoc, rev) => ({
      ...draft,
      revision: rev + 1,
      document: nextDoc,
    }));

    const { container } = render(
      <ListeningV2StudioShell
        testId={draft.testId}
        initialDraft={draft}
        onBackToMaterials={vi.fn()}
        onSaveDraft={onSaveDraft}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
      />,
    );

    openAddGroupModal();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Table Completion/i }));

    const table = container.querySelector('.lisv2-studio-table-grid')!;
    // Select bottom-right cell first so + Row and + Col append at the end
    fireEvent.click(table.querySelectorAll('tr')[1]!.children[1]!);
    fireEvent.click(screen.getByRole('button', { name: /^\+ Row$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^\+ Col$/i }));

    const rows = table.querySelectorAll('tr');
    expect(rows).toHaveLength(3);

    // Select row 1 col 1 -> Shift+Click row 2 col 2 -> Merge (2x2 span preserving Q1)
    const r1c1 = rows[0]!.children[0]!;
    const r2c2 = rows[1]!.children[1]!;
    fireEvent.click(r1c1);
    fireEvent.click(r2c2, { shiftKey: true });
    fireEvent.click(screen.getByRole('button', { name: /^Merge$/i }));

    // Select row 3 col 1 (empty bottom row), toggle Header role, insert a blank, then remove row 3 -> blank pruned
    const updatedRows = table.querySelectorAll('tr');
    fireEvent.click(updatedRows[2]!.children[0]!);
    fireEvent.click(screen.getByRole('button', { name: /^Header$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^\+ Blank$/i }));
    expect(screen.getByTestId('lisv2-studio-question-count')).toHaveTextContent('2 of 40 questions');

    fireEvent.click(screen.getByRole('button', { name: /^Remove Row$/i }));
    expect(screen.getByTestId('lisv2-studio-question-count')).toHaveTextContent('1 of 40 questions');

    // Select row 1 col 3 (unmerged rightmost col) and remove column
    const rowsBeforeColRemove = table.querySelectorAll('tr');
    fireEvent.click(rowsBeforeColRemove[0]!.children[1]!);
    fireEvent.click(screen.getByRole('button', { name: /^Remove Col$/i }));
    clickSaveDraftFromOverflow();

    await waitFor(() => expect(onSaveDraft).toHaveBeenCalledTimes(1));
    const savedDoc = onSaveDraft.mock.calls[0][0];
    const tableGroup = savedDoc.taskGroups[savedDoc.parts[0].taskGroupIds[0]];
    expect(tableGroup.rows).toHaveLength(2);
    expect(tableGroup.rows[0]).toHaveLength(1);
    expect(tableGroup.rows[0][0].rowSpan).toBe(2);
    expect(tableGroup.rows[0][0].colSpan).toBe(2);
    expect(tableGroup.rows[0][0].role).toBe('header');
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

    openAddGroupModal();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Labelling/i }));

    // Switch to text-entry -> optionSetId cleared on group & interactions
    fireEvent.change(screen.getByLabelText(/Visual presentation/i), {
      target: { value: 'text-entry' },
    });
    clickSaveDraftFromOverflow();
    await waitFor(() => expect(onSaveDraft).toHaveBeenCalledTimes(1));
    const textEntryDoc = onSaveDraft.mock.calls[0][0];
    const vlGroupId = textEntryDoc.parts[0].taskGroupIds[0];
    expect(textEntryDoc.taskGroups[vlGroupId].optionSetId).toBeUndefined();
    expect(textEntryDoc.interactions[textEntryDoc.taskGroups[vlGroupId].interactionIds[0]].optionSetId).toBeUndefined();

    // Switch back to split-matrix -> optionSetId attached to group & interactions with valid letter answer
    fireEvent.change(screen.getByLabelText(/Visual presentation/i), {
      target: { value: 'split-matrix' },
    });
    clickSaveDraftFromOverflow();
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

  it('supports top-bar Undo button, Ctrl+Z/Ctrl+Shift+Z shortcuts, and enforces history barriers on audio attach/remove and conflict reload', async () => {
    const doc = createBlankListeningV2Document('Undo Initial Title');
    const draft = makeDraft(doc);
    const remoteDraft: ListeningV2DraftRecord = {
      ...draft,
      revision: 3,
      document: { ...doc, title: 'Remote Reloaded Title' },
    };
    const onSaveDraft = vi
      .fn()
      .mockRejectedValueOnce(new ListeningV2RevisionConflictError(1, 3, remoteDraft));

    render(
      <ListeningV2StudioShell
        testId={draft.testId}
        initialDraft={draft}
        onBackToMaterials={vi.fn()}
        onSaveDraft={onSaveDraft}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
        renderExternalAudioChooser={({ onChange }) => (
          <button
            type="button"
            onClick={() =>
              onChange({
                audioUrl: '',
                assetId: 'b2_audio_1',
                externalAudio: { assetId: 'b2_audio_1', provider: 'b2' },
              })
            }
          >
            Attach Mock Audio
          </button>
        )}
      />,
    );

    const undoBtn = screen.getByTestId('lisv2-studio-undo-btn');
    expect(undoBtn).toBeDisabled();

    // Edit title -> Undo button becomes enabled with label in aria-label/title
    fireEvent.change(screen.getByLabelText(/Test title/i), {
      target: { value: 'Edited Title V1' },
    });
    expect(undoBtn).not.toBeDisabled();
    expect(undoBtn).toHaveAttribute('aria-label', 'Undo: Edited title');

    // Click top-bar Undo -> restores initial title
    fireEvent.click(undoBtn);
    expect(screen.getByDisplayValue('Undo Initial Title')).toBeInTheDocument();
    expect(undoBtn).toBeDisabled();

    // Ctrl+Shift+Z (Redo) when focus is on non-input element -> restores Edited Title V1
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true, shiftKey: true });
    expect(screen.getByDisplayValue('Edited Title V1')).toBeInTheDocument();

    // Ctrl+Z inside text input yields to native input undo (does NOT trigger app undo)
    const titleInput = screen.getByLabelText(/Test title/i);
    fireEvent.keyDown(titleInput, { key: 'z', ctrlKey: true });
    expect(screen.getByDisplayValue('Edited Title V1')).toBeInTheDocument();

    // Ctrl+Z outside text input triggers app undo
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    expect(screen.getByDisplayValue('Undo Initial Title')).toBeInTheDocument();

    // Edit again, then attach audio -> history barrier clears undo stack
    fireEvent.change(titleInput, { target: { value: 'Before Audio Attach' } });
    expect(undoBtn).not.toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Attach Mock Audio' }));
    expect(undoBtn).toBeDisabled();

    // Edit after audio attach, then trigger conflict reload -> history barrier clears undo stack
    fireEvent.change(titleInput, { target: { value: 'After Audio Attach' } });
    expect(undoBtn).not.toBeDisabled();
    clickSaveDraftFromOverflow();
    const conflictDialog = await screen.findByRole('dialog', { name: /Draft Revision Conflict/i });
    fireEvent.click(within(conflictDialog).getByRole('button', { name: /Reload latest/i }));
    await waitFor(() => {
      expect(screen.getByDisplayValue('Remote Reloaded Title')).toBeInTheDocument();
    });
    expect(undoBtn).toBeDisabled();
  });

  it('locks editing while Publish is in flight, uses flushPendingSave revision, and pushes a history barrier on Publish', async () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const draft = makeDraft(doc);

    let resolvePublish!: (value: PublishListeningV2Result) => void;
    const publishPromise = new Promise<PublishListeningV2Result>((res) => {
      resolvePublish = res;
    });

    const onSaveDraft = vi.fn().mockImplementation(async (nextDoc, rev) => ({
      ...draft,
      revision: rev + 1,
      document: nextDoc,
    }));
    const onPublishDraft = vi.fn().mockReturnValue(publishPromise);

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

    // Make an unsaved edit before publishing
    const titleInput = screen.getByLabelText(/Test title/i);
    fireEvent.change(titleInput, { target: { value: 'Updated Before Publish' } });
    expect(screen.getByTestId('lisv2-studio-undo-btn')).not.toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /^Publish$/i }));
    const publishDialog = screen.getByRole('dialog', { name: /Publish Listening Test/i });
    fireEvent.click(within(publishDialog).getByRole('button', { name: /Confirm Publish/i }));

    // While publish is in flight: title input is disabled and editing is locked
    await waitFor(() => {
      expect(onPublishDraft).toHaveBeenCalledWith('private', 2, {
        publishDerivedPartsPublic: false,
      });
    });
    expect(titleInput).toBeDisabled();

    // Even a synthetic change event while publishing must be ignored
    fireEvent.change(titleInput, { target: { value: 'Mid-Flight Keystroke' } });
    expect(screen.getByDisplayValue('Updated Before Publish')).toBeInTheDocument();

    const updatedDoc = { ...doc, title: 'Updated Before Publish' };
    const projection = buildListeningV2StudentProjection(updatedDoc, {
      testId: draft.testId,
      versionId: 'lisv2_test_1_v1',
      includeTranscript: false,
    });
    resolvePublish({
      version: {
        versionId: 'lisv2_test_1_v1',
        versionNumber: 1,
        testId: draft.testId,
        ownerId: draft.ownerId,
        publishedAt: 1_700_000_000_001,
        document: updatedDoc,
      },
      projection,
      metadata: {
        engine: 'listening-v2',
        testId: draft.testId,
        ownerId: draft.ownerId,
        title: updatedDoc.title,
        description: updatedDoc.description,
        difficulty: updatedDoc.difficulty,
        tags: updatedDoc.tags,
        visibility: 'private',
        state: 'published',
        latestVersionId: 'lisv2_test_1_v1',
        latestVersionNumber: 1,
        totalQuestions: projection.totalQuestions,
        durationMinutes: updatedDoc.durationMinutes,
        updatedAt: 1_700_000_000_001,
      },
    });

    await waitFor(() => {
      expect(screen.getByTestId('lisv2-studio-lifecycle-badge')).toHaveTextContent(
        'Published v1 · Up to date',
      );
    });
    expect(titleInput).not.toBeDisabled();
    // History barrier enforced on Publish
    expect(screen.getByTestId('lisv2-studio-undo-btn')).toBeDisabled();
  });

  it('respects initialDirtySincePublish on load for lifecycle badge', () => {
    const draft: ListeningV2DraftRecord = {
      ...makeDraft(),
      publishedVersionId: 'lisv2_test_1_v1',
      publishedVersionNumber: 1,
    };

    render(
      <ListeningV2StudioShell
        testId={draft.testId}
        initialDraft={draft}
        initialDirtySincePublish={true}
        onBackToMaterials={vi.fn()}
        onSaveDraft={vi.fn()}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
      />,
    );

    expect(screen.getByTestId('lisv2-studio-lifecycle-badge')).toHaveTextContent(
      'Published v1 · Editing draft',
    );
  });

  it('keeps Import commit undoable and does not leak a failed Import commit into latestDocRef', async () => {
    const draft = makeDraft(createBlankListeningV2Document('Before Transcript Import'));
    const onSaveDraft = vi
      .fn()
      .mockRejectedValueOnce(new Error('Simulated import save failure'))
      .mockImplementationOnce(async (nextDoc, rev) => ({
        ...draft,
        revision: rev + 1,
        document: nextDoc,
      }))
      .mockImplementationOnce(async (nextDoc, rev) => ({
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

    // Open Transcript Import modal directly from live sidebar -> paste valid JSON -> first Apply fails
    fireEvent.click(screen.getByTestId('lisv2-open-transcript-import-btn'));
    fireEvent.change(screen.getByTestId('lisv2-transcript-import-input'), {
      target: {
        value: JSON.stringify({
          schema: 'lisv2-transcript-v1',
          segments: [{ startSeconds: 0, speaker: 'Host', text: 'Welcome everyone.' }],
        }),
      },
    });
    const applyBtn = screen.getByTestId('lisv2-transcript-apply-btn');
    fireEvent.click(applyBtn);

    await waitFor(() => expect(onSaveDraft).toHaveBeenCalledTimes(1));
    // Failed import must NOT have updated transcript count or leaked into latestDocRef
    expect(screen.getByTestId('lisv2-transcript-count')).toHaveTextContent('(0)');

    // Retry Apply -> succeeds -> transcript count updates to (1) AND Undo is enabled!
    fireEvent.click(applyBtn);
    await waitFor(() => {
      expect(screen.getByTestId('lisv2-transcript-count')).toHaveTextContent('(1)');
    });
    const undoBtn = screen.getByTestId('lisv2-studio-undo-btn');
    expect(undoBtn).not.toBeDisabled();
    expect(undoBtn).toHaveAttribute('aria-label', 'Undo: Imported content');

    // Undo restores pre-import state (0 transcript segments)
    fireEvent.click(undoBtn);
    expect(screen.getByTestId('lisv2-transcript-count')).toHaveTextContent('(0)');
  });

  it('prompts before leaving when the last save failed (saveStatus === error)', async () => {
    const draft = makeDraft();
    const onBackToMaterials = vi.fn();
    const onSaveDraft = vi.fn().mockRejectedValueOnce(new Error('Network offline'));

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

    const titleInput = screen.getByLabelText(/Test Title/i);
    fireEvent.change(titleInput, { target: { value: 'Unsaved Failing Edit' } });
    clickSaveDraftFromOverflow();

    await waitFor(() => {
      expect(screen.getByTestId('lisv2-studio-save-status')).toHaveTextContent('Save failed');
    });

    fireEvent.click(screen.getByRole('button', { name: /Back to Materials/i }));
    expect(onBackToMaterials).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: /Unsaved Changes/i })).toBeInTheDocument();
  });

  it('displays an inline error banner inside PublishConfirmModal when publish rejects and clears it on close', async () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const draft = makeDraft(doc);
    const onPublishDraft = vi.fn().mockRejectedValueOnce(new Error('Publish service temporarily unavailable (503).'));
    const onPublishSuccess = vi.fn();

    render(
      <ListeningV2StudioShell
        testId={draft.testId}
        initialDraft={draft}
        onBackToMaterials={vi.fn()}
        onSaveDraft={vi.fn().mockResolvedValue(draft)}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={onPublishDraft}
        onPublishSuccess={onPublishSuccess}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /^Publish$/i }));
    const publishDialog = screen.getByRole('dialog', { name: /Publish Listening Test/i });
    fireEvent.click(within(publishDialog).getByRole('button', { name: /Confirm Publish/i }));

    await waitFor(() => {
      const banner = within(publishDialog).getByTestId('lisv2-publish-error-banner');
      expect(banner).toHaveAttribute('role', 'alert');
      expect(banner).toHaveTextContent('Publish service temporarily unavailable (503).');
    });
    expect(onPublishSuccess).not.toHaveBeenCalled();

    // Closing and reopening the modal clears stale error state
    fireEvent.click(within(publishDialog).getByRole('button', { name: /^Cancel$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Publish$/i }));
    const reopenedDialog = screen.getByRole('dialog', { name: /Publish Listening Test/i });
    expect(within(reopenedDialog).queryByTestId('lisv2-publish-error-banner')).not.toBeInTheDocument();
  });

  it('closes PublishConfirmModal when pre-publish save hits a revision conflict so dialogs never overlap', async () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const draft = makeDraft(doc);
    const remoteDraft: ListeningV2DraftRecord = {
      ...draft,
      revision: 3,
      document: { ...draft.document, title: 'Remote Updated Title' },
    };
    const onSaveDraft = vi
      .fn()
      .mockRejectedValueOnce(new ListeningV2RevisionConflictError(1, 3, remoteDraft));
    const onPublishSuccess = vi.fn();

    render(
      <ListeningV2StudioShell
        testId={draft.testId}
        initialDraft={draft}
        onBackToMaterials={vi.fn()}
        onSaveDraft={onSaveDraft}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
        onPublishSuccess={onPublishSuccess}
      />,
    );

    // Edit title so pre-publish save runs when Confirm Publish is clicked
    fireEvent.change(screen.getByLabelText(/Test Title/i), { target: { value: 'Edited Title Before Publish' } });
    fireEvent.click(screen.getByRole('button', { name: /^Publish$/i }));
    const publishDialog = screen.getByRole('dialog', { name: /Publish Listening Test/i });
    fireEvent.click(within(publishDialog).getByRole('button', { name: /Confirm Publish/i }));

    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: /Draft Revision Conflict/i })).toBeInTheDocument();
      expect(screen.queryByRole('dialog', { name: /Publish Listening Test/i })).not.toBeInTheDocument();
    });
    expect(onPublishSuccess).not.toHaveBeenCalled();
  });
});
