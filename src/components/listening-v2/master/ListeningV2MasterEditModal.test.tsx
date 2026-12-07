import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type {
  ListeningV2MasterCompositionRecord,
  ListeningV2MasterPartRef,
  SelectableListeningV2Part,
} from '../../../services/listening-v2/listeningV2MasterComposition.service';
import { ListeningV2MasterEditModal } from './ListeningV2MasterEditModal';

vi.mock('../../../services/firebase', () => ({ database: {} }));

function makeMaster(overrides: Partial<ListeningV2MasterCompositionRecord> = {}): ListeningV2MasterCompositionRecord {
  const parts: ListeningV2MasterPartRef[] = overrides.parts ?? [
    {
      slot: 1,
      partMaterialId: 'part_1',
      versionId: 'part_1_v1',
      versionNumber: 1,
      title: 'Airport Check-in',
      ownerId: 'teacher_1',
      visibility: 'private',
      state: 'published',
      ieltsPartType: 1,
      questionCount: 10,
      hasAudio: true,
      latestVersionId: 'part_1_v2',
      latestVersionNumber: 2,
      diagnostic: {
        slot: 1,
        partMaterialId: 'part_1',
        pinnedVersionId: 'part_1_v1',
        state: 'stale-draft-pin',
        title: 'Airport Check-in',
        isOwned: true,
        playable: true,
        latestVersionId: 'part_1_v2',
        latestVersionNumber: 2,
        message: 'Newer version available (v2).',
      },
    },
    {
      slot: 2,
      partMaterialId: 'part_2',
      versionId: 'part_2_v1',
      versionNumber: 1,
      title: 'Public Campus Tour',
      ownerId: 'teacher_other',
      visibility: 'public',
      state: 'published',
      ieltsPartType: 2,
      questionCount: 10,
      hasAudio: false,
      latestVersionId: 'part_2_v1',
      latestVersionNumber: 1,
      diagnostic: null,
    },
  ];
  return {
    masterId: 'master_1',
    mode: 'published',
    ownerId: 'teacher_1',
    title: 'Cambridge 18 Test 1',
    durationMinutes: 30,
    visibility: 'private',
    publishedVersionId: 'master_1_v1',
    publishedVersionNumber: 1,
    draftRevision: 2,
    baseDocument: null,
    parts,
    compositionLoadState: 'ready',
    ...overrides,
  };
}

const SELECTABLE_PARTS: SelectableListeningV2Part[] = [
  {
    partMaterialId: 'part_1',
    versionId: 'part_1_v2',
    versionNumber: 2,
    title: 'Airport Check-in',
    ownerId: 'teacher_1',
    visibility: 'private',
    ieltsPartType: 1,
    questionCount: 10,
  },
  {
    partMaterialId: 'part_3',
    versionId: 'part_3_v1',
    versionNumber: 1,
    title: 'Research Seminar Discussion',
    ownerId: 'teacher_1',
    visibility: 'private',
    ieltsPartType: 3,
    questionCount: 10,
  },
  {
    partMaterialId: 'part_4',
    versionId: 'part_4_v1',
    versionNumber: 1,
    title: 'Marine Biology Lecture',
    ownerId: 'teacher_other',
    visibility: 'public',
    ieltsPartType: 4,
    questionCount: 10,
  },
];

describe('ListeningV2MasterEditModal', () => {
  it('supports metadata edits, Save Draft, and Publish Master when unchanged numbering', () => {
    const onSaveDraft = vi.fn();
    const onPublish = vi.fn();
    render(
      <ListeningV2MasterEditModal
        open
        currentTeacherId="teacher_1"
        master={makeMaster()}
        selectableParts={SELECTABLE_PARTS}
        onClose={vi.fn()}
        onSaveDraft={onSaveDraft}
        onPublish={onPublish}
      />,
    );

    expect(screen.getByText(/Published Master Test · v1/i)).toBeInTheDocument();
    expect(screen.getByText('20 questions · 2/4 parts')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Master title'), { target: { value: 'Cambridge 18 Test 1 Revised' } });
    fireEvent.change(screen.getByLabelText('Duration (min)'), { target: { value: '35' } });
    fireEvent.change(screen.getByLabelText('Visibility'), { target: { value: 'public' } });
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save Draft' }));
    expect(onSaveDraft).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Cambridge 18 Test 1 Revised',
      durationMinutes: 35,
      visibility: 'public',
    }));

    fireEvent.click(screen.getByRole('button', { name: 'Publish Master' }));
    expect(onPublish).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Cambridge 18 Test 1 Revised',
      durationMinutes: 35,
      visibility: 'public',
    }));
  });

  it('uses the upgraded pin question count and keeps the published numbering baseline after saving', async () => {
    const onPublish = vi.fn();
    const initialMaster = makeMaster();
    const onReadPart = vi.fn(async ({ partRef }) => ({ ...partRef, questionCount: 12, diagnostic: null }));
    const onSaveDraft = vi.fn();
    const modal = (master: ListeningV2MasterCompositionRecord) => (
      <ListeningV2MasterEditModal
        open
        currentTeacherId="teacher_1"
        master={master}
        selectableParts={SELECTABLE_PARTS}
        onClose={vi.fn()}
        onPublish={onPublish}
        onReadPart={onReadPart}
        onSaveDraft={onSaveDraft}
      />
    );
    const { rerender } = render(modal(initialMaster));

    const row1 = screen.getByTestId('listening-master-part-row-part_1');
    expect(within(row1).getByText(/Update available: v1 → v2/i)).toBeInTheDocument();

    // Upgrade Part 1 to v2
    fireEvent.click(within(row1).getByRole('button', { name: 'Update to v2' }));
    await screen.findByText('22 questions · 2/4 parts');

    // Move Part 1 down
    fireEvent.click(within(row1).getByRole('button', { name: 'Move down' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Draft' }));
    rerender(modal({ ...initialMaster, parts: onSaveDraft.mock.calls[0]![0].parts, draftRevision: 3 }));

    // Numbering review should now block Publish until confirmed
    expect(screen.getByLabelText('Numbering review')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Publish Master' }));
    expect(onPublish).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/Confirm the updated part order/i);

    fireEvent.click(screen.getByLabelText('I reviewed the part order and question numbering.'));
    fireEvent.click(screen.getByRole('button', { name: 'Publish Master' }));
    expect(onPublish).toHaveBeenCalledTimes(1);
    const payload = onPublish.mock.calls[0]![0];
    expect(payload.parts.map((p: ListeningV2MasterPartRef) => `${p.partMaterialId}@${p.versionId}`)).toEqual([
      'part_2@part_2_v1',
      'part_1@part_1_v2',
    ]);
  });

  it('adds from Library picker with duplicate guard, swaps a Part, and blocks Publish when < 2 Parts remain', () => {
    render(
      <ListeningV2MasterEditModal
        open
        currentTeacherId="teacher_1"
        master={makeMaster()}
        selectableParts={SELECTABLE_PARTS}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '+ Add Part from Library' }));
    const picker = screen.getByTestId('listening-master-part-picker');
    const dupRow = within(picker).getByTestId('listening-master-picker-row-part_1');
    const dupBtn = within(dupRow).getByRole('button', { name: 'Already in master' });
    expect(dupBtn).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(dupBtn);
    expect(screen.getByText(/already in the Master/i)).toBeInTheDocument();

    // Filter to Part 3 and add it
    fireEvent.click(within(picker).getByRole('button', { name: 'Part 3' }));
    const p3Row = within(picker).getByTestId('listening-master-picker-row-part_3');
    fireEvent.click(within(p3Row).getByRole('button', { name: 'Add Part' }));
    expect(screen.getByTestId('listening-master-part-row-part_3')).toBeInTheDocument();

    // Swap Part 3 with Part 4
    fireEvent.click(within(screen.getByTestId('listening-master-part-row-part_3')).getByRole('button', { name: 'Swap Part' }));
    const swapPicker = screen.getByTestId('listening-master-part-picker');
    const p4Row = within(swapPicker).getByTestId('listening-master-picker-row-part_4');
    fireEvent.click(within(p4Row).getByRole('button', { name: 'Use as replacement' }));
    expect(screen.getByTestId('listening-master-part-row-part_4')).toBeInTheDocument();
    expect(screen.queryByTestId('listening-master-part-row-part_3')).not.toBeInTheDocument();

    // Remove down to 1 part -> blocks publish
    fireEvent.click(within(screen.getByTestId('listening-master-part-row-part_4')).getByRole('button', { name: 'Remove' }));
    fireEvent.click(within(screen.getByTestId('listening-master-part-row-part_2')).getByRole('button', { name: 'Remove' }));
    expect(screen.getByRole('button', { name: 'Publish Master' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save Draft' })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(/at least 2 Parts/i);
  });

  it('disables Edit Part in Studio for non-owned Parts and supports cloning a Public Part to library', async () => {
    const onOpenPartStudio = vi.fn();
    const onClonePart = vi.fn(async () => ({
      slot: 2 as const,
      partMaterialId: 'part_2_clone',
      versionId: 'part_2_clone_v1',
      versionNumber: 1,
      title: 'Public Campus Tour (Copy)',
      ownerId: 'teacher_1',
      visibility: 'private' as const,
      state: 'published',
      ieltsPartType: 2 as const,
      questionCount: 10,
      hasAudio: true,
    }));

    render(
      <ListeningV2MasterEditModal
        open
        currentTeacherId="teacher_1"
        master={makeMaster()}
        selectableParts={SELECTABLE_PARTS}
        onClose={vi.fn()}
        onOpenPartStudio={onOpenPartStudio}
        onClonePart={onClonePart}
      />,
    );

    const ownedRow = screen.getByTestId('listening-master-part-row-part_1');
    fireEvent.click(within(ownedRow).getByRole('button', { name: 'Edit Part in Studio' }));
    expect(onOpenPartStudio).toHaveBeenCalledWith({ intent: 'edit', partMaterialId: 'part_1' });

    const foreignRow = screen.getByTestId('listening-master-part-row-part_2');
    expect(within(foreignRow).getByRole('button', { name: 'Edit Part in Studio' })).toBeDisabled();

    fireEvent.click(within(foreignRow).getByRole('button', { name: 'Clone to my library' }));
    await waitFor(() => {
      expect(screen.getByTestId('listening-master-part-row-part_2_clone')).toBeInTheDocument();
    });
    const clonedRow = screen.getByTestId('listening-master-part-row-part_2_clone');
    expect(within(clonedRow).getByRole('button', { name: 'Edit Part in Studio' })).not.toBeDisabled();
  });

  it('renders Repair panel for blockers/warnings, blocks Publish on unplayable slots, and supports restore/replace/remake', async () => {
    const onRestorePart = vi.fn(async ({ partRef }) => ({ ...partRef, state: 'published', diagnostic: null }));
    const onOpenPartStudio = vi.fn();
    const brokenMaster = makeMaster({
      parts: [
        {
          slot: 1,
          partMaterialId: 'part_archived',
          versionId: 'part_archived_v1',
          versionNumber: 1,
          title: 'Archived Owned Part',
          ownerId: 'teacher_1',
          visibility: 'private',
          state: 'archived',
          ieltsPartType: 1,
          questionCount: 10,
          hasAudio: true,
          diagnostic: {
            slot: 1,
            partMaterialId: 'part_archived',
            pinnedVersionId: 'part_archived_v1',
            state: 'missing-projection',
            isArchived: true,
            title: 'Archived Owned Part',
            isOwned: true,
            playable: true,
            message: 'Pinned Part is archived in your library.',
          },
        },
        {
          slot: 2,
          partMaterialId: 'part_broken',
          versionId: 'part_broken_v1',
          versionNumber: 1,
          title: 'Broken Audio Part',
          ownerId: 'teacher_1',
          visibility: 'private',
          state: 'published',
          ieltsPartType: 2,
          questionCount: 10,
          hasAudio: true,
          diagnostic: {
            slot: 2,
            partMaterialId: 'part_broken',
            pinnedVersionId: 'part_broken_v1',
            state: 'audio-unavailable',
            title: 'Broken Audio Part',
            isOwned: true,
            playable: false,
            message: 'Audio asset for this pinned Part is unavailable.',
          },
        },
      ],
    });

    render(
      <ListeningV2MasterEditModal
        open
        currentTeacherId="teacher_1"
        master={brokenMaster}
        selectableParts={SELECTABLE_PARTS}
        onClose={vi.fn()}
        onRestorePart={onRestorePart}
        onOpenPartStudio={onOpenPartStudio}
      />,
    );

    expect(screen.getByTestId('listening-master-repair-panel')).toBeInTheDocument();
    // Unplayable blocker disables Publish
    expect(screen.getByRole('button', { name: 'Publish Master' })).toBeDisabled();

    // Restore archived owned Part
    const archivedRepairRow = screen.getByTestId('listening-master-repair-row-part_archived');
    fireEvent.click(within(archivedRepairRow).getByRole('button', { name: 'Restore source Part' }));
    await waitFor(() => expect(screen.queryByTestId('listening-master-repair-row-part_archived')).not.toBeInTheDocument());
    expect(onRestorePart).toHaveBeenCalledTimes(1);

    // Remake broken Part opens single-part Studio
    const brokenRepairRow = screen.getByTestId('listening-master-repair-row-part_broken');
    fireEvent.click(within(brokenRepairRow).getByRole('button', { name: 'Remake in single-part Studio' }));
    expect(onOpenPartStudio).toHaveBeenCalledWith({ intent: 'remake', partMaterialId: 'part_broken' });

    // Replace broken Part with Part 3 -> unblocks Publish!
    fireEvent.change(within(brokenRepairRow).getByLabelText('Replacement for Broken Audio Part'), {
      target: { value: 'part_3' },
    });
    fireEvent.click(within(brokenRepairRow).getByRole('button', { name: 'Replace with existing Part' }));
    expect(screen.queryByTestId('listening-master-repair-panel')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Publish Master' })).not.toBeDisabled();
  });

  it('preserves unsaved metadata and order on refresh, and confirms Escape before discarding', async () => {
    const onClose = vi.fn();
    const onRefreshVersionStatus = vi.fn(async (_master, parts: readonly ListeningV2MasterPartRef[]) => parts.map((part) => ({ ...part, diagnostic: null })));
    render(<ListeningV2MasterEditModal open currentTeacherId="teacher_1" master={makeMaster()}
      onClose={onClose} onRefreshVersionStatus={onRefreshVersionStatus} />);
    fireEvent.change(screen.getByLabelText('Master title'), { target: { value: 'Working title' } });
    fireEvent.click(within(screen.getByTestId('listening-master-part-row-part_1')).getByRole('button', { name: 'Move down' }));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh version status' }));
    await waitFor(() => expect(onRefreshVersionStatus.mock.calls[0]![1][0].partMaterialId).toBe('part_2'));
    await waitFor(() => expect(screen.queryByTestId('listening-master-repair-row-part_1')).not.toBeInTheDocument());
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Discard unsaved changes?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Master title')).toHaveValue('Working title');
    expect(screen.getAllByRole('listitem')[0]).toHaveAttribute('data-testid', 'listening-master-part-row-part_2');
    fireEvent.click(screen.getByRole('button', { name: 'Close master editor' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('shows field errors and preserves the invalid values on save', () => {
    const onSaveDraft = vi.fn();
    render(<ListeningV2MasterEditModal open currentTeacherId="teacher_1" master={makeMaster()} onClose={vi.fn()} onSaveDraft={onSaveDraft} />);
    const title = screen.getByLabelText('Master title');
    const duration = screen.getByLabelText('Duration (min)');
    fireEvent.change(title, { target: { value: ' ' } });
    fireEvent.change(duration, { target: { value: '181' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Draft' }));
    expect(title).toHaveAccessibleDescription('Enter a Master title.');
    expect(duration).toHaveAccessibleDescription('Enter a whole number from 5 to 180 minutes.');
    expect(duration).toHaveValue(181);
    expect(onSaveDraft).not.toHaveBeenCalled();
  });
});
