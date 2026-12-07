import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { GroupKeysAuditTable, type GroupKeyAuditRow } from './GroupKeysAuditTable';

describe('GroupKeysAuditTable', () => {
  it('keeps stable interactionId rows without jumping mid-keystroke and re-sorts only on commit', () => {
    const onCommit = vi.fn();

    const Harness: React.FC = () => {
      const [rows, setRows] = useState<GroupKeyAuditRow[]>([
        {
          interactionId: 'int_a',
          questionLabel: '1',
          sortOrder: 1,
          contextLabel: 'Name',
          answerText: 'Alice',
          status: 'ok',
        },
        {
          interactionId: 'int_b',
          questionLabel: '2',
          sortOrder: 2,
          contextLabel: 'City',
          answerText: 'Boston',
          status: 'missing-key',
        },
      ]);

      return (
        <>
          <button
            type="button"
            onClick={() =>
              setRows((prev) =>
                prev.map((r) =>
                  r.interactionId === 'int_a'
                    ? { ...r, sortOrder: 3, questionLabel: '3' }
                    : { ...r, sortOrder: 1, questionLabel: '1' },
                ),
              )
            }
          >
            Trigger external reorder
          </button>
          <GroupKeysAuditTable
            rows={rows}
            defaultOpen
            onCommitAnswer={(id, nextVal) => {
              onCommit(id, nextVal);
              setRows((prev) =>
                prev.map((r) =>
                  r.interactionId === id ? { ...r, answerText: nextVal, status: 'ok' } : r,
                ),
              );
            }}
          />
        </>
      );
    };

    const { container } = render(<Harness />);

    const getRowIds = () =>
      Array.from(container.querySelectorAll('tbody tr')).map((tr) =>
        tr.getAttribute('data-interaction-id'),
      );

    expect(getRowIds()).toEqual(['int_a', 'int_b']);

    // Focus and type in int_a
    const firstInput = screen.getByLabelText('Q1 answer key');
    fireEvent.focus(firstInput);
    fireEvent.change(firstInput, { target: { value: 'Alicia' } });

    // Even if sortOrder changes while editing, row order stays frozen until commit
    fireEvent.click(screen.getByRole('button', { name: 'Trigger external reorder' }));
    expect(getRowIds()).toEqual(['int_a', 'int_b']);
    expect(onCommit).not.toHaveBeenCalled();

    fireEvent.keyDown(firstInput, { key: 'Enter', isComposing: true });
    expect(onCommit).not.toHaveBeenCalled();
    expect(getRowIds()).toEqual(['int_a', 'int_b']);

    // Commit on Enter -> commits EXACTLY ONCE (not twice on blur) AND releases frozen order
    fireEvent.keyDown(firstInput, { key: 'Enter' });
    fireEvent.blur(firstInput);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('int_a', 'Alicia');
    expect(getRowIds()).toEqual(['int_b', 'int_a']);

    // Escape cancels without committing even when blur follows
    const secondInput = screen.getByLabelText('Q1 answer key');
    fireEvent.focus(secondInput);
    fireEvent.change(secondInput, { target: { value: 'ShouldNotSave' } });
    fireEvent.keyDown(secondInput, { key: 'Escape' });
    fireEvent.blur(secondInput);
    expect(onCommit).toHaveBeenCalledTimes(1);

    // Blurring an untouched cell never commits or overwrites an externally updated answer
    fireEvent.focus(secondInput);
    fireEvent.blur(secondInput);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it('passes the clicked Q# button as anchorEl to onSelectBlank', () => {
    const onSelectBlank = vi.fn();
    render(
      <GroupKeysAuditTable
        rows={[
          {
            interactionId: 'int_a',
            questionLabel: '1',
            sortOrder: 1,
            contextLabel: 'Name',
            answerText: 'Alice',
            status: 'ok',
          },
        ]}
        defaultOpen
        onCommitAnswer={vi.fn()}
        onSelectBlank={onSelectBlank}
      />,
    );

    const q1Btn = screen.getByRole('button', { name: 'Q1' });
    expect(q1Btn).toHaveAttribute('data-interaction-id', 'int_a');
    expect(q1Btn).toHaveAttribute('aria-haspopup', 'dialog');
    fireEvent.click(q1Btn);
    expect(onSelectBlank).toHaveBeenCalledTimes(1);
    expect(onSelectBlank).toHaveBeenCalledWith('int_a', q1Btn);
  });
});
