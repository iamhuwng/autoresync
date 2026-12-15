import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import SearchFilterBar from './SearchFilterBar';

const defaultProps = {
  searchTerm: '',
  onSearchChange: vi.fn(),
  contentFilter: 'my',
  testTypeFilter: 'all',
  onTestTypeFilterChange: vi.fn(),
  thcsGradeFilter: 'all',
  onThcsGradeFilterChange: vi.fn(),
  thcsExamTypeFilter: 'all',
  onThcsExamTypeFilterChange: vi.fn(),
  onCreateNew: vi.fn(),
};

describe('SearchFilterBar', () => {
  it('renders create action and hides view toggle unless explicitly provided', async () => {
    const user = userEvent.setup();
    const onCreateNew = vi.fn();

    render(
      <SearchFilterBar
        {...defaultProps}
        onCreateNew={onCreateNew}
      />
    );

    expect(screen.queryByRole('button', { name: 'List view' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /create new test/i }));
    expect(onCreateNew).toHaveBeenCalledTimes(1);
  });

  it('supports Book-specific create label and Reading Passage no-create mode', () => {
    const { rerender } = render(
      <SearchFilterBar
        {...defaultProps}
        createLabel="Create New Book"
      />
    );

    expect(screen.getByRole('button', { name: /create new book/i })).toBeInTheDocument();

    rerender(
      <SearchFilterBar
        {...defaultProps}
        showCreateButton={false}
      />
    );

    expect(screen.queryByRole('button', { name: /create new/i })).not.toBeInTheDocument();
  });

  it('keeps public THCS filters backed by existing values with readable labels', () => {
    render(
      <SearchFilterBar
        {...defaultProps}
        contentFilter="public"
        activeTestTypeId="thcs"
      />
    );

    expect(screen.getByRole('option', { name: 'Giữa Kì' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Cuối Kì' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Kiểm Tra' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '15 Phút' })).toBeInTheDocument();
  });
  it('renders visibility scope buttons inside the search row', async () => {
    const user = userEvent.setup();
    const onVisibilityScopeChange = vi.fn();

    render(
      <SearchFilterBar
        {...defaultProps}
        visibilityScope="private"
        onVisibilityScopeChange={onVisibilityScopeChange}
        visibilityLabel="Book visibility"
      />,
    );

    expect(screen.getByRole('group', { name: 'Book visibility' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Private' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Private' })).toHaveTextContent('');

    await user.click(screen.getByRole('button', { name: 'Public' }));

    expect(onVisibilityScopeChange).toHaveBeenCalledWith('public');
  });

  it('supports a Reading Passage Archive scope option without changing default scopes', async () => {
    const user = userEvent.setup();
    const onVisibilityScopeChange = vi.fn();

    render(
      <SearchFilterBar
        {...defaultProps}
        visibilityScope="archived"
        onVisibilityScopeChange={onVisibilityScopeChange}
        visibilityLabel="Reading Passage visibility"
        visibilityScopeOptions={[
          { value: 'private', label: 'Private' },
          { value: 'public', label: 'Public' },
          { value: 'archived', label: 'Archive' },
        ]}
      />,
    );

    expect(screen.getByRole('group', { name: 'Reading Passage visibility' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Archive' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: 'Private' }));

    expect(onVisibilityScopeChange).toHaveBeenCalledWith('private');
  });

  it('renders icon-based Skill and Visibility filter controls on My Content without native selects', async () => {
    const user = userEvent.setup();
    const onSkillFilterChange = vi.fn();
    const onVisibilityFilterChange = vi.fn();

    render(
      <SearchFilterBar
        {...defaultProps}
        contentFilter="my"
        skillFilter="all"
        onSkillFilterChange={onSkillFilterChange}
        visibilityFilter="all"
        onVisibilityFilterChange={onVisibilityFilterChange}
      />,
    );

    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();

    const skillGroup = screen.getByRole('group', { name: 'Skill' });
    expect(within(skillGroup).getByRole('button', { name: 'All Skills' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(skillGroup).getByRole('button', { name: 'Reading' })).toHaveTextContent('');
    expect(within(skillGroup).getByRole('button', { name: 'Listening' })).toHaveTextContent('');
    expect(within(skillGroup).getByRole('button', { name: 'Writing' })).toHaveTextContent('');
    expect(within(skillGroup).getByRole('button', { name: 'Speaking' })).toHaveTextContent('');

    await user.click(within(skillGroup).getByRole('button', { name: 'Listening' }));
    expect(onSkillFilterChange).toHaveBeenCalledWith('listening');

    const visibilityGroup = screen.getByRole('group', { name: 'Visibility' });
    expect(within(visibilityGroup).getByRole('button', { name: 'All Visibility' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(visibilityGroup).getByRole('button', { name: 'Public' }));
    expect(onVisibilityFilterChange).toHaveBeenCalledWith('public');
  });

  it('renders icon-based Skill filter on Public Library and Draft Type icon filter on Drafts', async () => {
    const user = userEvent.setup();
    const onSkillFilterChange = vi.fn();
    const onDraftKindFilterChange = vi.fn();

    const { rerender } = render(
      <SearchFilterBar
        {...defaultProps}
        contentFilter="public"
        skillFilter="reading"
        onSkillFilterChange={onSkillFilterChange}
        onVisibilityFilterChange={vi.fn()}
      />,
    );

    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Visibility' })).not.toBeInTheDocument();
    const publicSkillGroup = screen.getByRole('group', { name: 'Skill' });
    expect(within(publicSkillGroup).getByRole('button', { name: 'Reading' })).toHaveAttribute('aria-pressed', 'true');

    rerender(
      <SearchFilterBar
        {...defaultProps}
        contentFilter="drafts"
        draftKindFilter="all"
        onDraftKindFilterChange={onDraftKindFilterChange}
      />,
    );

    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    const draftGroup = screen.getByRole('group', { name: 'Draft Type' });
    expect(within(draftGroup).getByRole('button', { name: 'All Drafts' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(draftGroup).getByRole('button', { name: 'IELTS Reading' })).toHaveTextContent('');
    expect(within(draftGroup).getByRole('button', { name: 'IELTS Listening' })).toHaveTextContent('');
    expect(within(draftGroup).getByRole('button', { name: 'IELTS Writing' })).toHaveTextContent('');
    expect(within(draftGroup).getByRole('button', { name: 'THCS-THPT' })).toHaveTextContent('');

    await user.click(within(draftGroup).getByRole('button', { name: 'THCS-THPT' }));
    expect(onDraftKindFilterChange).toHaveBeenCalledWith('thcs');
  });
});
