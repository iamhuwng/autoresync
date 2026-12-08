import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import DraftCard from './DraftCard';

describe('DraftCard', () => {
  it('renders IELTS writing draft badges and resumes with the draft object', async () => {
    const onResume = vi.fn();
    const user = userEvent.setup();
    const draft = {
      id: 'writing-draft-1',
      draftKind: 'writing',
      metadata: {
        title: 'Writing Draft',
        duration: 45,
        format: 'task2-only',
      },
      tasks: [{ taskNumber: 2 }],
      status: 'editing',
      updatedAt: new Date('2026-03-29T10:00:00Z'),
    };

    const { container } = render(
      <DraftCard
        draft={draft}
        index={0}
        onResume={onResume}
        onDelete={vi.fn()}
      />
    );

    expect(container.querySelector('.draft-card--writing')).toBeInTheDocument();
    expect(screen.getByText('Writing Draft')).toBeInTheDocument();
    expect(screen.getByText('1 task')).toBeInTheDocument();
    expect(screen.getByText('IELTS Writing')).toBeInTheDocument();
    expect(screen.getByText('45 min')).toBeInTheDocument();
    expect(screen.getByText('Ready to publish')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /delete/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /resume editing/i }));
    expect(onResume).toHaveBeenCalledWith(draft);
  });

  it('renders IELTS Listening readiness badges, semantic accent, and Discard action', async () => {
    const onResume = vi.fn();
    const onDelete = vi.fn();
    const user = userEvent.setup();
    const draft = {
      id: 'draft-ed850cad2ea2b1654693ba73cd56cd28',
      draftKind: 'listening',
      testType: 'IELTS',
      skill: 'Listening',
      conflictToken: 5,
      questionCount: 40,
      answeredCount: 40,
      sectionCount: 4,
      audioReadyCount: 4,
      isPublic: true,
      displayMode: 'image',
      metadata: {
        title: 'IELTS Cambridge 14: Test 1 - Listening',
        duration: 40,
      },
      status: 'editing',
      updatedAt: new Date('2026-12-02T17:55:37.632Z'),
    };

    const { container } = render(
      <DraftCard
        draft={draft}
        index={3}
        onResume={onResume}
        onDelete={onDelete}
      />
    );

    // Semantic class depends on draftKind, not positional index
    expect(container.querySelector('.draft-card--listening')).toBeInTheDocument();
    expect(container.querySelector('.card-rose')).not.toBeInTheDocument();
    expect(screen.getByText('IELTS Listening')).toBeInTheDocument();
    expect(screen.getByText('Ready to publish')).toBeInTheDocument();
    expect(screen.getByText('40/40 Q answered')).toBeInTheDocument();
    expect(screen.getByText('4/4 audio')).toBeInTheDocument();
    expect(screen.getByText('Public')).toBeInTheDocument();
    expect(screen.getByText('Image mode')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /discard/i }));
    expect(onDelete).toHaveBeenCalledWith(draft);
  });

  it('marks incomplete Listening drafts as In progress', () => {
    const draft = {
      id: 'draft-listening-incomplete',
      draftKind: 'listening',
      questionCount: 40,
      answeredCount: 12,
      sectionCount: 4,
      audioReadyCount: 2,
      isPublic: false,
      displayMode: 'text',
      metadata: { title: 'Partial Listening Draft' },
      status: 'editing',
      updatedAt: new Date('2026-12-02T17:55:37.632Z'),
    };

    render(<DraftCard draft={draft} index={0} onResume={vi.fn()} onDelete={vi.fn()} />);

    expect(screen.getByText('In progress')).toBeInTheDocument();
    expect(screen.getByText('12/40 Q answered')).toBeInTheDocument();
    expect(screen.getByText('2/4 audio')).toBeInTheDocument();
    expect(screen.getByText('Private')).toBeInTheDocument();
  });

  it('renders and toggles selection state inline in the card header without overlapping status', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const draft = {
      id: 'draft-select',
      draftKind: 'thcs',
      questionCount: 10,
      metadata: { title: 'Selectable Draft', gradeLevel: '10' },
      status: 'editing',
    };

    render(
      <DraftCard
        draft={draft}
        index={0}
        onResume={vi.fn()}
        onDelete={vi.fn()}
        selection={{
          checked: true,
          label: 'Select Selectable Draft',
          onChange,
        }}
      />
    );

    const checkbox = screen.getByRole('checkbox', { name: 'Select Selectable Draft' });
    expect(checkbox).toBeChecked();

    await user.click(checkbox);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('renders reading-v2-composition drafts with IELTS Reading badge, passage/question chips, and Delete button', async () => {
    const user = userEvent.setup();
    const onResume = vi.fn();
    const onDelete = vi.fn();
    const draft = {
      id: 'comp-draft-1',
      draftKind: 'reading-v2-composition',
      passageCount: 2,
      questionCount: 27,
      visibility: 'public',
      metadata: { title: 'Cambridge Reading Draft' },
      status: 'editing',
      updatedAt: new Date('2026-12-02T17:55:37.632Z'),
    };

    render(<DraftCard draft={draft} index={0} onResume={onResume} onDelete={onDelete} />);

    expect(screen.getByText('IELTS Reading')).toBeInTheDocument();
    expect(screen.getByText('Ready to publish')).toBeInTheDocument();
    expect(screen.getByText('2 passages')).toBeInTheDocument();
    expect(screen.getByText('27 questions')).toBeInTheDocument();
    expect(screen.getByText('Public')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /resume editing/i }));
    expect(onResume).toHaveBeenCalledWith(draft);

    await user.click(screen.getByRole('button', { name: /delete/i }));
    expect(onDelete).toHaveBeenCalledWith(draft);
  });
});
