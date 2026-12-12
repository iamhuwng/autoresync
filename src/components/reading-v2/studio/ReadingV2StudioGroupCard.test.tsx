import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createReadingV2CanonicalFixture } from '../../../services/reading-v2/fixtures/readingV2CanonicalFixtures';
import { ReadingV2StudioGroupCard } from './ReadingV2StudioGroupCard';

describe('ReadingV2StudioGroupCard', () => {
  const doc = createReadingV2CanonicalFixture('sentence-completion');
  const taskGroup = Object.values(doc.taskGroups)[0]!;
  const interactions = taskGroup.interactionIds.map((id) => doc.interactions[id]!);
  const numberByInteractionId = new Map(interactions.map((item, idx) => [item.interactionId, idx + 1]));
  const authoringNumbers = interactions.map((item, idx) => ({
    interactionId: item.interactionId,
    displayNumber: idx + 1,
    label: `Q${idx + 1}`,
  }));

  const baseProps = {
    document: doc,
    taskGroup,
    groupIndex: 0,
    totalGroupsInPassage: 2,
    interactions,
    optionSets: doc.optionSets,
    visibleRange: `Questions 1-${interactions.length}`,
    numberByInteractionId,
    authoringNumbers,
    reviewIssues: [],
    onToggleExpand: vi.fn(),
    onMoveGroup: vi.fn(),
    onTaskGroupChange: vi.fn(),
    onInteractionChange: vi.fn(),
    onInteractionRemove: vi.fn(),
    onOptionSetChange: vi.fn(),
    onDocumentChange: vi.fn(),
    onReviewIssueActivate: vi.fn(),
    onAddQuestion: vi.fn(),
    onDuplicateQuestionGroup: vi.fn(),
    onDeleteQuestionGroup: vi.fn(),
  };

  it('renders 1-line collapsed summary with range, task type, and key completeness badge', () => {
    const onToggleExpand = vi.fn();
    render(<ReadingV2StudioGroupCard {...baseProps} expanded={false} onToggleExpand={onToggleExpand} />);

    const collapsed = screen.getByTestId(`rv2-group-collapsed-${taskGroup.taskGroupId}`);
    expect(collapsed).toHaveTextContent(`Questions 1-${interactions.length}`);
    expect(collapsed).toHaveTextContent('Sentence Completion');
    expect(collapsed).toHaveTextContent(`${interactions.length}/${interactions.length} keys`);

    fireEvent.click(screen.getByRole('button', { expanded: false }));
    expect(onToggleExpand).toHaveBeenCalledOnce();
  });

  it('toggles collapsible Keys table, on-demand Links popover, Move/Duplicate, and inline Delete confirmation', () => {
    const onDelete = vi.fn();
    const onMove = vi.fn();
    render(<ReadingV2StudioGroupCard {...baseProps} expanded onDeleteQuestionGroup={onDelete} onMoveGroup={onMove} />);

    expect(screen.queryByTestId(`rv2-group-keys-table-${taskGroup.taskGroupId}`)).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId(`rv2-group-keys-toggle-${taskGroup.taskGroupId}`));
    expect(screen.getByTestId(`rv2-group-keys-table-${taskGroup.taskGroupId}`)).toBeInTheDocument();

    expect(screen.queryByTestId(`rv2-group-links-popover-${taskGroup.taskGroupId}`)).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId(`rv2-group-links-toggle-${taskGroup.taskGroupId}`));
    expect(screen.getByTestId(`rv2-group-links-popover-${taskGroup.taskGroupId}`)).toBeInTheDocument();

    expect(screen.getByRole('button', { name: 'Move Up' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Move Down' }));
    expect(onMove).toHaveBeenCalledWith('down');

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete group' }));
    expect(onDelete).toHaveBeenCalledWith(taskGroup);
  });
});
