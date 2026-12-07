import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ListeningV2OptionSet } from '../../../../types/listeningV2.types';
import { OptionBankPanel } from './OptionBankPanel';
import { REUSE_INSTRUCTION_SENTENCE } from './OptionPickerPopover';

const OPTION_SET: ListeningV2OptionSet = {
  optionSetId: 'opt_bank',
  title: 'Categories',
  items: [
    { label: 'A', text: 'First' },
    { label: 'B', text: 'Second' },
    { label: 'C', text: 'Third' },
  ],
};

describe('OptionBankPanel', () => {
  it('adds, reorders, and removes options with accurate labelRemap and renders custom option actions', () => {
    const onChange = vi.fn();
    const onToggleAllowReuse = vi.fn();

    render(
      <OptionBankPanel
        optionSet={OPTION_SET}
        allowReuse={false}
        groupInstructions="Choose the correct letter."
        onChange={onChange}
        onToggleAllowReuse={onToggleAllowReuse}
        renderOptionAction={(item) => <button type="button">Img {item.label}</button>}
      />,
    );

    // Custom action slot renders for M3 option images
    expect(screen.getByRole('button', { name: 'Img A' })).toBeInTheDocument();

    // Add option
    fireEvent.click(screen.getByRole('button', { name: '+ Add option' }));
    expect(onChange).toHaveBeenLastCalledWith(
      {
        ...OPTION_SET,
        items: [...OPTION_SET.items, { label: 'D', text: 'Option D' }],
      },
      undefined,
      { kind: 'add', label: 'D' },
    );

    // Move B up -> B becomes A, A becomes B
    fireEvent.click(screen.getByRole('button', { name: 'Move option B up' }));
    expect(onChange).toHaveBeenLastCalledWith(
      {
        ...OPTION_SET,
        items: [
          { label: 'A', text: 'Second' },
          { label: 'B', text: 'First' },
          { label: 'C', text: 'Third' },
        ],
      },
      { B: 'A', A: 'B', C: 'C' },
      { kind: 'reorder', label: 'B' },
    );

    // Remove B -> C shifts to B, B maps to null
    fireEvent.click(screen.getByRole('button', { name: 'Remove option B' }));
    expect(onChange).toHaveBeenLastCalledWith(
      {
        ...OPTION_SET,
        items: [
          { label: 'A', text: 'First' },
          { label: 'B', text: 'Third' },
        ],
      },
      { A: 'A', B: null, C: 'B' },
      { kind: 'remove', label: 'B' },
    );

    // Toggle Allow reuse on -> appends instruction; off -> removes generated sentence
    fireEvent.click(screen.getByLabelText('Allow reuse'));
    expect(onToggleAllowReuse).toHaveBeenCalledWith(
      true,
      `Choose the correct letter. ${REUSE_INSTRUCTION_SENTENCE}`,
    );
  });

  it('removes the generated reuse sentence when disabling Allow reuse while keeping teacher text', () => {
    const onToggleAllowReuse = vi.fn();
    render(
      <OptionBankPanel
        optionSet={OPTION_SET}
        allowReuse
        groupInstructions={`Match each speaker. ${REUSE_INSTRUCTION_SENTENCE}`}
        onChange={vi.fn()}
        onToggleAllowReuse={onToggleAllowReuse}
      />,
    );

    fireEvent.click(screen.getByLabelText('Allow reuse'));
    expect(onToggleAllowReuse).toHaveBeenCalledWith(false, 'Match each speaker.');
  });

  it('picks the next unused letter when existing labels have gaps (e.g. A, C -> adds B)', () => {
    const onChange = vi.fn();
    render(
      <OptionBankPanel
        optionSet={{
          optionSetId: 'opt_gap',
          items: [
            { label: 'A', text: 'Alpha' },
            { label: 'C', text: 'Gamma' },
          ],
        }}
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '+ Add option' }));
    expect(onChange).toHaveBeenCalledWith(
      {
        optionSetId: 'opt_gap',
        items: [
          { label: 'A', text: 'Alpha' },
          { label: 'C', text: 'Gamma' },
          { label: 'B', text: 'Option B' },
        ],
      },
      undefined,
      { kind: 'add', label: 'B' },
    );
  });
});
