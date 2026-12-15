import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import MaterialListRow from './MaterialListRow';

function makeRow(overrides = {}) {
  return {
    id: 'row-1',
    title: 'Very Long Material Title',
    titleTooltip: 'Very Long Material Title',
    iconKind: 'test',
    accentKind: 'lavender',
    badges: [
      { key: 'count', label: '40 questions', tone: 'neutral' },
      { key: 'type', label: 'IELTS - Reading', tone: 'purple' },
      { key: 'duration', label: '60 min', tone: 'green' },
    ],
    itemLabel: '40 questions',
    durationLabel: '60 min',
    updatedLabel: 'May 12, 2026',
    actions: [],
    ...overrides,
  };
}

describe('MaterialListRow', () => {
  it('renders compact metadata and title tooltip', () => {
    render(<MaterialListRow row={makeRow()} />);

    expect(screen.getByText('Very Long Material Title')).toHaveAttribute('title', 'Very Long Material Title');
    expect(screen.getAllByText('40 questions')).toHaveLength(2);
    expect(screen.getByText('IELTS - Reading')).toBeInTheDocument();
    expect(screen.getByText('60 min')).toBeInTheDocument();
    expect(screen.getByText('May 12, 2026')).toBeInTheDocument();
  });

  it('runs enabled actions and blocks disabled actions', async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    const onStart = vi.fn();
    render(
      <MaterialListRow
        row={makeRow({
          actions: [
            { key: 'edit', label: 'Edit', variant: 'secondary', iconKind: 'edit', slot: 1, onSelect: onEdit },
            { key: 'start', label: 'Start Test', variant: 'primary', iconKind: 'play', slot: 3, onSelect: onStart, disabled: true, disabledReason: 'Complete first' },
          ],
        })}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Edit' }));
    expect(onEdit).toHaveBeenCalledTimes(1);

    expect(screen.getByRole('button', { name: 'Start Test' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Start Test' }));
    expect(onStart).not.toHaveBeenCalled();
  });

  it('keeps row actions in slot order without fixed placement', async () => {
    const user = userEvent.setup();
    const onAssign = vi.fn();
    render(
      <MaterialListRow
        row={makeRow({
          actions: [
            { key: 'edit', label: 'Edit', variant: 'secondary', iconKind: 'edit', slot: 1, onSelect: vi.fn() },
            { key: 'assign-homework', label: 'Assign HW', variant: 'outline', iconKind: 'clone', slot: 4, onSelect: onAssign, priority: 'secondary' },
          ],
        })}
      />
    );

    expect(screen.getAllByRole('button', { name: /Edit|Assign HW/ }).map((button) => button.getAttribute('aria-label'))).toEqual([
      'Edit',
      'Assign HW',
    ]);
    expect(screen.getByRole('button', { name: 'Edit' })).not.toHaveStyle({ gridColumn: '1' });
    expect(screen.getByRole('button', { name: 'Assign HW' })).not.toHaveStyle({ gridColumn: '4' });

    await user.click(screen.getByRole('button', { name: 'Assign HW' }));

    expect(onAssign).toHaveBeenCalledTimes(1);
  });

  it('renders actions in slot order so the rail stays on one line', () => {
    render(
      <MaterialListRow
        row={makeRow({
          actions: [
            { key: 'edit', label: 'Edit', variant: 'secondary', iconKind: 'edit', slot: 1, onSelect: vi.fn() },
            { key: 'assign-homework', label: 'Assign homework', variant: 'primary', iconKind: 'clone', slot: 4, onSelect: vi.fn() },
            { key: 'archive', label: 'Remove from library', variant: 'danger', iconKind: 'archive', slot: 3, onSelect: vi.fn() },
          ],
        })}
      />
    );

    expect(screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual([
      'Edit',
      'Remove from library',
      'Assign homework',
    ]);
    expect(screen.getByRole('button', { name: 'Remove from library' })).not.toHaveStyle({ gridColumn: '3' });
    expect(screen.getByRole('button', { name: 'Assign homework' })).not.toHaveStyle({ gridColumn: '4' });
  });

  it('keeps the fixed action rail visible in ledger rows', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onClone = vi.fn();
    const onAssign = vi.fn();
    render(<MaterialListRow actionLayout="ledger" row={makeRow({
      selection: { checked: false, label: 'Select Very Long Material Title', onChange: onSelect },
      actions: [
        { key: 'use-as-is', label: 'Use as-is', iconKind: 'use-as-is' },
        { key: 'edit', label: 'Edit', iconKind: 'edit' },
        { key: 'assign-homework', label: 'Assign HW', onSelect: onAssign },
        { key: 'clone', label: 'Clone to My Library', onSelect: onClone },
        { key: 'archive', label: 'Archive', disabled: true, disabledReason: 'Owner only' },
      ],
    })} />);

    expect(screen.getByRole('button', { name: 'Use as-is' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Clone to My Library' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Archive' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Archive' })).toHaveAttribute('title', 'Owner only');
    expect(document.querySelectorAll('.material-list-row__action-placeholder')).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Clone to My Library' }));
    expect(onClone).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Assign HW' }));
    expect(onAssign).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('preserves the engine label as the emphasized family when a broad type label also exists', () => {
    render(<MaterialListRow actionLayout="ledger" row={makeRow({
      badges: [
        { key: 'type', label: 'IELTS - Reading' },
        { key: 'engine', label: 'Reading V2' },
      ],
    })} />);

    expect(screen.getByText('Reading V2')).toHaveAttribute('data-material-family');
    expect(screen.getByText('IELTS - Reading')).not.toHaveAttribute('data-material-family');
  });

  it('exposes one checkbox-free selection stop with the full title and both states', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    function SelectableRow() {
      const [checked, setChecked] = React.useState(false);
      return <MaterialListRow actionLayout="ledger" row={makeRow({
        title: 'Passage A',
        titleTooltip: 'Reading Passage A with its complete title',
        selection: { checked, onChange: () => setChecked((value) => !value) },
        actions: [{ key: 'open', label: 'Open', iconKind: 'view', onSelect: onOpen }],
      })} />;
    }
    render(<SelectableRow />);

    const row = screen.getByTestId('material-list-row-row-1');
    const name = 'Select Reading Passage A with its complete title';
    const unselected = screen.getByRole('button', { name, pressed: false });
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(row).not.toHaveAttribute('aria-selected');

    await user.tab();
    expect(unselected).toHaveFocus();
    await user.keyboard(' ');
    expect(screen.getByRole('button', { name, pressed: true })).toHaveFocus();
    expect(row).toHaveClass('is-selected');

    await user.keyboard('{Enter}');
    expect(unselected).toHaveAttribute('aria-pressed', 'false');
    await user.tab();
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledOnce();
    expect(unselected).toHaveAttribute('aria-pressed', 'false');

    await user.click(row);
    expect(unselected).toHaveAttribute('aria-pressed', 'true');
    await user.click(unselected);
    expect(unselected).toHaveAttribute('aria-pressed', 'false');
  });

  it('does not toggle row selection when clicking row actions', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onOpen = vi.fn();

    render(
      <MaterialListRow
        row={makeRow({
          title: 'Passage A',
          titleTooltip: 'Passage A',
          selection: {
            checked: true,
            label: 'Select Passage A',
            onChange,
          },
          actions: [
            { key: 'open', label: 'Open', iconKind: 'view', onSelect: onOpen },
          ],
        })}
      />
    );

    const row = screen.getByTestId('material-list-row-row-1');
    expect(row).toHaveClass('is-selected');
    expect(screen.getByRole('button', { name: 'Select Passage A', pressed: true })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Open' }));

    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('routes rejected async row actions to the action error handler', async () => {
    const user = userEvent.setup();
    const onError = vi.fn();
    const failure = new Error('delete failed');

    render(
      <MaterialListRow
        row={makeRow({
          actions: [
            {
              key: 'delete',
              label: 'Delete',
              variant: 'danger',
              iconKind: 'delete',
              onSelect: () => Promise.reject(failure),
              onError,
            },
          ],
        })}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(onError).toHaveBeenCalledWith(failure, expect.objectContaining({ key: 'delete' }));
    });
  });

  it('shows a book cover hover preview tooltip with image fallback and Escape dismissal', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(
      <MaterialListRow
        actionLayout="ledger"
        row={makeRow({
          id: 'book-1',
          title: 'Collins English for Life',
          titleTooltip: 'Collins English for Life',
          iconKind: 'book',
          accentKind: 'peach',
          statusKind: 'book',
          coverPreview: {
            coverUrl: 'https://cdn.example.com/books/collins.jpg',
            title: 'Collins English for Life',
            modeLabel: 'PDF Book',
            authorLine: 'Ian Badger',
            testTypeLabel: 'IELTS',
            visibilityLabel: 'Private',
            accentKind: 'peach',
          },
          selection: { checked: false, label: 'Select Collins English for Life', onChange: vi.fn() },
          actions: [{ key: 'edit', label: 'Edit', iconKind: 'edit', onSelect: onOpen }],
        })}
      />
    );

    const row = screen.getByTestId('material-list-row-book-1');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    fireEvent.mouseEnter(row);
    const tooltip = screen.getByTestId('book-cover-preview-book-1');
    expect(tooltip).toHaveAttribute('role', 'tooltip');
    expect(tooltip.parentElement).toBe(document.body);
    const coverImg = screen.getByAltText('Collins English for Life cover');
    expect(coverImg).toHaveAttribute('src', 'https://cdn.example.com/books/collins.jpg');
    expect(tooltip).toHaveTextContent('PDF Book · IELTS · Private');

    // Image load error degrades cleanly to the styled hardcover fallback
    fireEvent.error(coverImg);
    expect(screen.getByTestId('book-cover-fallback-book-1')).toBeInTheDocument();
    expect(screen.getByTestId('book-cover-fallback-book-1')).toHaveTextContent('Ian Badger');

    // Escape dismisses tooltip cleanly (WCAG 1.4.13)
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('book-cover-preview-book-1')).not.toBeInTheDocument();

    // Keyboard focus re-opens tooltip and blur outside closes it
    const titleButton = screen.getByRole('button', { name: 'Select Collins English for Life' });
    fireEvent.focus(titleButton);
    expect(screen.getByTestId('book-cover-preview-book-1')).toBeInTheDocument();
    fireEvent.blur(row, { relatedTarget: document.body });
    expect(screen.queryByTestId('book-cover-preview-book-1')).not.toBeInTheDocument();

    // Hovering does not block row actions
    fireEvent.mouseEnter(row);
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    expect(onOpen).toHaveBeenCalledTimes(1);

    fireEvent.mouseLeave(row);
    expect(screen.queryByTestId('book-cover-preview-book-1')).not.toBeInTheDocument();
  });

  it('renders styled book cover fallback immediately when a book has no coverUrl', () => {
    render(
      <MaterialListRow
        actionLayout="ledger"
        row={makeRow({
          id: 'book-no-cover',
          title: 'Cambridge Practice 18',
          iconKind: 'book',
          accentKind: 'indigo',
          statusKind: 'book',
          coverPreview: {
            title: 'Cambridge Practice 18',
            modeLabel: 'Materials Book',
            visibilityLabel: 'Public',
            accentKind: 'indigo',
          },
        })}
      />
    );

    fireEvent.mouseEnter(screen.getByTestId('material-list-row-book-no-cover'));
    expect(screen.getByTestId('book-cover-fallback-book-no-cover')).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('does not render a cover tooltip on non-book rows', () => {
    render(<MaterialListRow actionLayout="ledger" row={makeRow({ id: 'test-1' })} />);
    fireEvent.mouseEnter(screen.getByTestId('material-list-row-test-1'));
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });
});
