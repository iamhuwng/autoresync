import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ListeningV2StudioShell } from './ListeningV2StudioShell';
import {
  createBlankListeningV2Document,
  createTaskGroupInDocument,
} from './listeningV2StudioFactories';
import type { ListeningV2DraftRecord } from '../../../services/listening-v2/listeningV2Repository.service';
import type { ListeningV2Document } from '../../../types/listeningV2.types';
import { createCanonical40QuestionListeningV2Document } from '../../../services/listening-v2/fixtures/listeningV2CanonicalFixtures';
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

function makeDraft(
  doc: ListeningV2Document = createBlankListeningV2Document('M1d-2 Studio Test'),
  overrides?: Partial<ListeningV2DraftRecord>,
): ListeningV2DraftRecord {
  return {
    testId: 'lisv2_m1d2_1',
    ownerId: 'teacher_1',
    revision: 1,
    document: doc,
    updatedAt: 1_700_000_000_000,
    ...overrides,
  };
}

describe('ListeningV2StudioShell (M1d-2 Slim Shell & Triage)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps one expanded group, collapses siblings, and never resets or pauses the persistent Part Audio Ribbon', () => {
    const base = createBlankListeningV2Document('Sibling Group Audio Persistence');
    const withAudio: ListeningV2Document = {
      ...base,
      parts: base.parts.map((p) =>
        p.partNumber === 1
          ? { ...p, audio: { audioUrl: 'https://cdn.example.com/part1.mp3' } }
          : p,
      ) as unknown as ListeningV2Document['parts'],
    };
    const step1 = createTaskGroupInDocument(withAudio, 1, 'form-completion');
    const step2 = createTaskGroupInDocument(step1.doc, 1, 'multiple-choice');

    const { container } = render(
      <ListeningV2StudioShell
        testId="lisv2_m1d2_1"
        initialDraft={makeDraft(step2.doc)}
        onBackToMaterials={vi.fn()}
        onSaveDraft={vi.fn()}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
      />,
    );

    const audioEl = container.querySelector('audio') as HTMLAudioElement;
    expect(audioEl).not.toBeNull();
    const pauseSpy = vi.spyOn(audioEl, 'pause').mockImplementation(() => {});

    // First group is expanded by default, second is collapsed
    const group1El = container.querySelector(`[data-task-group-id="${step1.taskGroupId}"]`);
    const group2El = container.querySelector(`[data-task-group-id="${step2.taskGroupId}"]`);
    expect(group1El).toHaveAttribute('data-expanded', 'true');
    expect(group2El).toHaveAttribute('data-expanded', 'false');

    // Expand group 2 -> group 1 collapses, SAME <audio> element persists, pause() NOT called!
    const collapsedSummaryBtn = within(
      screen.getByTestId(`lisv2-group-collapsed-${step2.taskGroupId}`),
    ).getByRole('button');
    fireEvent.click(collapsedSummaryBtn);

    expect(container.querySelector(`[data-task-group-id="${step1.taskGroupId}"]`)).toHaveAttribute(
      'data-expanded',
      'false',
    );
    expect(container.querySelector(`[data-task-group-id="${step2.taskGroupId}"]`)).toHaveAttribute(
      'data-expanded',
      'true',
    );
    expect(container.querySelector('audio')).toBe(audioEl);
    expect(pauseSpy).not.toHaveBeenCalled();
  });

  it('walks Blockers -> Suggestions -> Session Notes with Next ▸ J, ignores J inside text inputs, and supports per-item note dismiss', async () => {
    const base = createBlankListeningV2Document('Triage Walkthrough');
    const doc: ListeningV2Document = {
      ...base,
      parts: base.parts.map((p) =>
        p.partNumber === 1
          ? { ...p, audio: { audioUrl: 'https://cdn.example.com/p1.mp3' } }
          : p,
      ) as unknown as ListeningV2Document['parts'],
    };
    const onSaveDraft = vi.fn(async (nextDoc: ListeningV2Document, rev: number) => ({
      ...makeDraft(nextDoc),
      revision: rev + 1,
    }));

    const { container } = render(
      <ListeningV2StudioShell
        testId="lisv2_m1d2_1"
        initialDraft={makeDraft(doc)}
        onBackToMaterials={vi.fn()}
        onSaveDraft={onSaveDraft}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
      />,
    );

    // Import a Part 1 group with a missing key (blocker) + 2 AI notes
    fireEvent.click(screen.getByTestId('lisv2-studio-overflow-btn'));
    fireEvent.click(screen.getByTestId('lisv2-studio-import-btn'));
    fireEvent.change(screen.getByTestId('lisv2-import-json-input'), {
      target: {
        value: JSON.stringify({
          schema: 'lisv2-import-v1',
          parts: [
            {
              partNumber: 1,
              title: 'Part 1',
              groups: [
                {
                  taskType: 'form-completion',
                  instructions: 'Write ONE WORD ONLY.',
                  wordLimitRule: 'one-word-only',
                  formTitle: 'Form',
                  rows: [
                    { label: 'Name', template: '{{1}}' },
                    { label: 'City', template: '{{2}}' },
                  ],
                },
              ],
            },
          ],
          answerKey: { '1': { accepted: ['Taylor'] } },
          notes: ['Check speaker accent on Q1', 'Verify spelling of Q2'],
        }),
      },
    });
    fireEvent.click(screen.getByTestId('lisv2-import-apply-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('lisv2-import-modal')).not.toBeInTheDocument();
      expect(container.querySelector('.lisv2-editorial-sheet')).toHaveAttribute('aria-busy', 'false');
    });

    // Split Review control shows all 3 color-coded chips (2 AI notes + 1 missing-key session note = 3)
    expect(screen.getByTestId('lisv2-review-chip-blockers')).toHaveTextContent('1');
    expect(screen.getByTestId('lisv2-review-chip-suggestions')).toBeInTheDocument();
    expect(screen.getByTestId('lisv2-review-chip-notes')).toHaveTextContent('3');

    // J pressed inside a text input MUST NOT trigger issue jump
    const titleInput = screen.getByTestId('lisv2-studio-title-input');
    titleInput.focus();
    fireEvent.keyDown(titleInput, { key: 'j' });
    expect(container.querySelector('[data-highlighted="true"]')).toBeNull();

    // Pressing J outside inputs jumps to blocker 1 (missing-answer-key) and focuses the non-editable container
    // so pressing J a second time advances triage instead of typing "j" into an input.
    const nextIssueButton = screen.getByTestId('lisv2-studio-next-issue-btn');
    nextIssueButton.focus();
    expect(fireEvent.keyDown(nextIssueButton, { key: 'j' })).toBe(false);
    await waitFor(() => {
      expect(container.querySelector('[data-highlighted="true"]')).not.toBeNull();
      expect(document.activeElement?.tagName).not.toBe('INPUT');
      expect(document.activeElement?.tagName).not.toBe('TEXTAREA');
    });
    const activeTarget = document.activeElement ?? document.body;
    const secondJEvent = new KeyboardEvent('keydown', { key: 'j', bubbles: true, cancelable: true });
    fireEvent(activeTarget, secondJEvent);
    expect(secondJEvent.defaultPrevented).toBe(true);

    // Open Review panel -> dismiss 1 session note -> neutral chip decrements from 3 to 2
    fireEvent.click(screen.getByTestId('lisv2-studio-review-btn'));
    const panel = screen.getByTestId('lisv2-studio-review-panel');
    expect(within(panel).getByTestId('lisv2-studio-import-review-section')).toHaveTextContent(
      'Check speaker accent on Q1',
    );
    fireEvent.click(within(panel).getByTestId('lisv2-import-session-dismiss-0'));
    expect(screen.getByTestId('lisv2-review-chip-notes')).toHaveTextContent('2');

    // Dismiss all remaining notes -> section disappears and neutral chip disappears
    fireEvent.click(within(panel).getByTestId('lisv2-import-session-dismiss-all'));
    expect(screen.queryByTestId('lisv2-review-chip-notes')).not.toBeInTheDocument();
  });

  it('offers 1-click Trim and Raise word-limit repairs in Review panel and applies them with Undo + toast', () => {
    const base = createBlankListeningV2Document('Word Limit Repair Test');
    const created = createTaskGroupInDocument(base, 1, 'form-completion');
    const group = created.doc.taskGroups[created.taskGroupId]!;
    const interactionId = group.interactionIds[0]!;
    const violatingDoc: ListeningV2Document = {
      ...created.doc,
      taskGroups: {
        ...created.doc.taskGroups,
        [created.taskGroupId]: {
          ...group,
          instructions: 'Write ONE WORD ONLY for each answer.',
          wordLimitRule: 'one-word-only',
        },
      },
      interactions: {
        ...created.doc.interactions,
        [interactionId]: {
          ...created.doc.interactions[interactionId]!,
          scoringRule: {
            ...created.doc.interactions[interactionId]!.scoringRule,
            acceptedAnswers: ['the library'],
          },
        },
      },
    };

    render(
      <ListeningV2StudioShell
        testId="lisv2_m1d2_wl"
        initialDraft={makeDraft(violatingDoc)}
        onBackToMaterials={vi.fn()}
        onSaveDraft={vi.fn()}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('lisv2-studio-review-btn'));
    const panel = screen.getByTestId('lisv2-studio-review-panel');

    const trimBtn = within(panel).getByTestId(`lisv2-repair-trim-${interactionId}`);
    expect(trimBtn).toHaveTextContent('Trim to "library"');
    const raiseBtn = within(panel).getByTestId(`lisv2-repair-raise-${created.taskGroupId}`);
    expect(raiseBtn).toHaveTextContent(/Raise limit to.*NO MORE THAN TWO WORDS/i);

    // Apply Trim -> toast.success + Undo enabled + repair button disappears (issue resolved!)
    fireEvent.click(trimBtn);
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('Trimmed answer to "library"'));
    expect(within(panel).queryByTestId(`lisv2-repair-trim-${interactionId}`)).not.toBeInTheDocument();
    expect(screen.getByTestId('lisv2-studio-undo-btn')).not.toBeDisabled();

    // Undo restores the violation -> apply Raise limit instead
    fireEvent.click(screen.getByTestId('lisv2-studio-undo-btn'));
    const raiseBtnAgain = within(panel).getByTestId(`lisv2-repair-raise-${created.taskGroupId}`);
    fireEvent.click(raiseBtnAgain);
    expect(toast.success).toHaveBeenCalledWith(
      expect.stringMatching(/Raised group word limit to.*NO MORE THAN TWO WORDS/i),
    );
    expect(within(panel).queryByTestId(`lisv2-repair-raise-${created.taskGroupId}`)).not.toBeInTheDocument();
  });

  it('pauses Studio audio when opening Preview and restores focus to Preview button on close', () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const { container } = render(
      <ListeningV2StudioShell
        testId="lisv2_m1d2_prev"
        initialDraft={makeDraft(doc)}
        onBackToMaterials={vi.fn()}
        onSaveDraft={vi.fn()}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
      />,
    );

    const audioEl = container.querySelector('audio') as HTMLAudioElement;
    const pauseSpy = vi.spyOn(audioEl, 'pause').mockImplementation(() => {});

    const previewBtn = screen.getByTestId('lisv2-studio-preview-btn');
    fireEvent.click(previewBtn);

    expect(pauseSpy).toHaveBeenCalled();
    const previewDialog = screen.getByRole('dialog', { name: /Student Runtime Preview/i });
    fireEvent.click(within(previewDialog).getByRole('button', { name: /Close Preview/i }));

    expect(screen.queryByRole('dialog', { name: /Student Runtime Preview/i })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(previewBtn);
  });

  it('guards Build Full Test from vN with a confirmation modal and flushes pending edits before navigating', async () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const partDoc: ListeningV2Document = {
      ...doc,
      ieltsPartType: 1,
    };
    const onBuildFullTestFromPart = vi.fn();
    const onSaveDraft = vi.fn().mockImplementation(async (nextDoc: ListeningV2Document, rev: number) => ({
      ...makeDraft(nextDoc),
      revision: rev + 1,
    }));

    render(
      <ListeningV2StudioShell
        testId="lisv2_part_1"
        scopeMode="part"
        materialKind="listening-v2-part"
        initialDraft={makeDraft(partDoc, {
          publishedVersionId: 'lisv2_part_1_v2',
          publishedVersionNumber: 2,
        })}
        initialDirtySincePublish={true}
        onBackToMaterials={vi.fn()}
        onSaveDraft={onSaveDraft}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
        onBuildFullTestFromPart={onBuildFullTestFromPart}
      />,
    );

    // Make an unsaved edit before clicking Build Using v2 -> flushPendingSave must save first!
    fireEvent.change(screen.getByTestId('lisv2-studio-title-input'), {
      target: { value: 'Unsaved Part Title Edit' },
    });

    fireEvent.click(screen.getByTestId('lisv2-studio-overflow-btn'));
    fireEvent.click(screen.getByTestId('lisv2-build-full-test-btn'));

    // Must NOT call immediately — shows dirty-guard modal first
    expect(onBuildFullTestFromPart).not.toHaveBeenCalled();
    const dirtyModal = screen.getByTestId('lisv2-build-full-test-dirty-modal');
    expect(dirtyModal).toHaveTextContent(
      'Uses published v2 (you have unpublished edits) — Publish v3 first, or Build using v2?',
    );

    // Choose "Build Using v2" -> flushes pending save first, then proceeds
    fireEvent.click(within(dirtyModal).getByTestId('lisv2-build-using-published-btn'));
    await waitFor(() => {
      expect(onSaveDraft).toHaveBeenCalledTimes(1);
      expect(onBuildFullTestFromPart).toHaveBeenCalledTimes(1);
    });

    // Re-open and choose "Publish v3 First" -> opens Publish modal
    fireEvent.click(screen.getByTestId('lisv2-studio-overflow-btn'));
    fireEvent.click(screen.getByTestId('lisv2-build-full-test-btn'));
    fireEvent.click(screen.getByTestId('lisv2-publish-before-build-btn'));
    expect(screen.getByTestId('lisv2-studio-publish-modal')).toBeInTheDocument();
  });

  it('preserves 100% parity after removing AudioScriptDesk (Part subtitle, ieltsPartType in part scope only, audio settings, shell chooser token, transcript drawer)', () => {
    const doc: ListeningV2Document = {
      ...createBlankListeningV2Document('Standalone Part Parity'),
      ieltsPartType: 2,
    };
    const seenTokens: number[] = [];

    render(
      <ListeningV2StudioShell
        testId="lisv2_part_parity"
        scopeMode="part"
        initialDraft={makeDraft(doc)}
        onBackToMaterials={vi.fn()}
        onSaveDraft={vi.fn()}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
        renderExternalAudioChooser={({ openTriggerToken }) => {
          if (openTriggerToken !== undefined) seenTokens.push(openTriggerToken);
          return <div data-testid="mock-chooser-token">{openTriggerToken ?? 0}</div>;
        }}
      />,
    );

    // 1. Part Subtitle (optional) editable in Parts Bar
    const subtitleInput = screen.getByLabelText('Part Subtitle (optional)');
    fireEvent.change(subtitleInput, { target: { value: 'Campus Tour' } });
    expect(subtitleInput).toHaveValue('Campus Tour');

    // 2. Audio popover has IELTS Part Type in part scope + Lead-in delay + Max plays + Attach Recording
    fireEvent.click(screen.getByTestId('lisv2-audio-settings-btn'));
    const popover = screen.getByTestId('lisv2-audio-settings-popover');
    const partTypeSelect = within(popover).getByLabelText('IELTS Part Type');
    expect(partTypeSelect).toHaveValue('2');
    fireEvent.change(partTypeSelect, { target: { value: '4' } });
    expect(partTypeSelect).toHaveValue('4');

    // Clicking Attach Recording closes popover AND increments shell-mounted chooser openTriggerToken
    fireEvent.click(within(popover).getByRole('button', { name: /Attach Recording/i }));
    expect(screen.queryByTestId('lisv2-audio-settings-popover')).not.toBeInTheDocument();
    expect(screen.getByTestId('mock-chooser-token')).toHaveTextContent('1');
    expect(seenTokens).toContain(1);

    // 3. Live side-by-side Transcript pane has View|Edit + Add Segment + Import (no modal backdrop)
    const transcriptPane = screen.getByTestId('lisv2-transcript-drawer');
    expect(within(transcriptPane).getByTestId('lisv2-open-transcript-import-btn')).toBeInTheDocument();
    expect(screen.queryByTestId('lisv2-transcript-drawer-backdrop')).not.toBeInTheDocument();
    fireEvent.click(within(transcriptPane).getByRole('button', { name: 'Add Segment' }));
    expect(screen.getByTestId('lisv2-transcript-count')).toHaveTextContent('(1)');

    // 4. Collapsing sidebar keeps <audio> mounted without pausing & reveals Mini Audio Strip
    const audioEl = document.querySelector('audio') as HTMLAudioElement;
    const pauseSpy = vi.spyOn(audioEl, 'pause').mockImplementation(() => {});
    fireEvent.click(screen.getByTestId('lisv2-toggle-sidebar-btn'));
    expect(screen.getByTestId('lisv2-mini-audio-strip')).toBeInTheDocument();
    expect(document.querySelector('audio')).toBe(audioEl);
    expect(pauseSpy).not.toHaveBeenCalled();
  });

  it('re-expands a collapsed sidebar and highlights matching transcript evidence on Find in transcript without a modal backdrop', async () => {
    const base = createBlankListeningV2Document('Find In Transcript Sidebar Test');
    const created = createTaskGroupInDocument(base, 1, 'form-completion');
    const group = created.doc.taskGroups[created.taskGroupId]!;
    const interactionId = group.interactionIds[0]!;
    const docWithTranscript: ListeningV2Document = {
      ...created.doc,
      parts: created.doc.parts.map((p) =>
        p.partNumber === 1
          ? {
              ...p,
              audio: { audioUrl: 'https://cdn.example.com/p1.mp3' },
              transcript: [
                { segmentId: 'seg_1', startSeconds: 18, speaker: 'Officer', text: 'The bag was taken on 10 September near the station.' },
              ],
            }
          : p,
      ) as unknown as ListeningV2Document['parts'],
      interactions: {
        ...created.doc.interactions,
        [interactionId]: {
          ...created.doc.interactions[interactionId]!,
          scoringRule: {
            ...created.doc.interactions[interactionId]!.scoringRule,
            acceptedAnswers: ['10 September'],
          },
        },
      },
    };

    render(
      <ListeningV2StudioShell
        testId="lisv2_find_sidebar"
        initialDraft={makeDraft(docWithTranscript)}
        onBackToMaterials={vi.fn()}
        onSaveDraft={vi.fn()}
        onDuplicateAsCopy={vi.fn()}
        onPublishDraft={vi.fn()}
      />,
    );

    // Collapse the sidebar first
    fireEvent.click(screen.getByTestId('lisv2-toggle-sidebar-btn'));
    expect(screen.getByTestId('lisv2-mini-audio-strip')).toBeInTheDocument();

    // Click Q1 pill -> opens floating popover -> click Find in transcript
    const q1Pill = await screen.findByRole('button', { name: /Q1 blank, answer 10 September/i });
    fireEvent.click(q1Pill);
    const popover = screen.getByRole('dialog', { name: /Q1 answer key/i });
    fireEvent.click(within(popover).getByRole('button', { name: /Find in transcript/i }));

    // Sidebar expands automatically (mini strip gone), search populated, segment highlighted, NO modal backdrop!
    expect(screen.queryByTestId('lisv2-mini-audio-strip')).not.toBeInTheDocument();
    expect(screen.queryByTestId('lisv2-transcript-drawer-backdrop')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Search transcript')).toHaveValue('10 September');
    expect(screen.getByTestId('lisv2-transcript-seg-seg_1')).toHaveAttribute('data-match', 'true');
  });
});
