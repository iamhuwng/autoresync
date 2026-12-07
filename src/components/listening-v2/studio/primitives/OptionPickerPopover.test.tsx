import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ListeningV2OptionSet } from '../../../../types/listeningV2.types';
import {
  OptionPickerPopover,
  REUSE_INSTRUCTION_SENTENCE,
  appendReuseInstructionIfMissing,
  removeReuseInstruction,
} from './OptionPickerPopover';

const OPTION_SET: ListeningV2OptionSet = {
  optionSetId: 'opt_1',
  title: 'Word Bank',
  items: [
    { label: 'A', text: 'funding' },
    { label: 'B', text: 'equipment' },
    { label: 'C', text: 'transport' },
  ],
};

describe('OptionPickerPopover', () => {
  it('appends reuse instruction only when missing', () => {
    expect(appendReuseInstructionIfMissing('Choose the correct letter, A-C.')).toBe(
      `Choose the correct letter, A-C. ${REUSE_INSTRUCTION_SENTENCE}`,
    );
    expect(
      appendReuseInstructionIfMissing(
        'Choose the correct letter. You may use any letter more than once.',
      ),
    ).toBe('Choose the correct letter. You may use any letter more than once.');
    expect(
      appendReuseInstructionIfMissing(
        'Choose the correct letter. Do not use any letter more than once.',
      ),
    ).toBe(`Choose the correct letter. ${REUSE_INSTRUCTION_SENTENCE}`);
  });

  it('removes generated reuse instruction without collapsing unrelated blank lines', () => {
    expect(
      removeReuseInstruction(
        `Line 1.\n\nLine 2. ${REUSE_INSTRUCTION_SENTENCE}`,
      ),
    ).toBe('Line 1.\n\nLine 2.');
    expect(
      removeReuseInstruction(
        `Line 1.\n\n${REUSE_INSTRUCTION_SENTENCE}\n\nLine 2.`,
      ),
    ).toBe('Line 1.\n\nLine 2.');
    expect(
      removeReuseInstruction(
        `Line 1. ${REUSE_INSTRUCTION_SENTENCE} Line 2.`,
      ),
    ).toBe('Line 1. Line 2.');
  });

  it('shows reuse conflict banner when allowReuse is false and enables reuse with instruction helper', () => {
    const onChangeSelected = vi.fn();
    const onEnableReuse = vi.fn();

    render(
      <OptionPickerPopover
        open
        questionLabel="5"
        interactionId="i1"
        optionSet={OPTION_SET}
        selectedLabels={['A']}
        allowReuse={false}
        groupEntries={[
          { id: 'i1', acceptedLabels: ['A'] },
          { id: 'i2', acceptedLabels: ['A'] },
          { id: 'i3', acceptedLabels: ['B'] },
          { id: 'i4', acceptedLabels: ['B'] },
        ]}
        groupInstructions="Complete the summary using the list below."
        onChangeSelected={onChangeSelected}
        onEnableReuse={onEnableReuse}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole('status')).toHaveTextContent(/Option conflict: A/i);
    expect(screen.getByRole('status')).not.toHaveTextContent(/Option conflict: A, B/i);

    fireEvent.click(screen.getByRole('button', { name: 'Allow reuse' }));
    expect(onEnableReuse).toHaveBeenCalledWith(
      `Complete the summary using the list below. ${REUSE_INSTRUCTION_SENTENCE}`,
    );

    fireEvent.click(screen.getByRole('button', { name: /B\s*equipment/i }));
    expect(onChangeSelected).toHaveBeenCalledWith(['B']);
  });

  it('supports multi-alternative selection when multiAlternative is true', () => {
    const onChangeSelected = vi.fn();

    render(
      <OptionPickerPopover
        open
        questionLabel="6"
        interactionId="i6"
        optionSet={OPTION_SET}
        selectedLabels={['A']}
        allowReuse
        multiAlternative
        onChangeSelected={onChangeSelected}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /C\s*transport/i }));
    expect(onChangeSelected).toHaveBeenCalledWith(['A', 'C']);
  });

  it('portals as a floating anchored popover and switches cleanly between pills without restoring focus to the previous pill', () => {
    const q1FocusSpy = vi.fn();

    const Harness: React.FC = () => {
      const [active, setActive] = React.useState<{
        id: string;
        label: string;
        el: HTMLElement;
      } | null>(null);
      return (
        <div className="lisv2-studio-root" data-testid="studio-root">
          <div className="lisv2-comp-editor" data-testid="comp-editor">
            <button
              type="button"
              className="lisv2-blank-pill"
              data-interaction-id="i1"
              onFocus={q1FocusSpy}
              onClick={(e) => setActive({ id: 'i1', label: '1', el: e.currentTarget })}
            >
              Q1 pill
            </button>
            <button
              type="button"
              className="lisv2-blank-pill"
              data-interaction-id="i2"
              onClick={(e) => setActive({ id: 'i2', label: '2', el: e.currentTarget })}
            >
              Q2 pill
            </button>
            {active && (
              <OptionPickerPopover
                open
                anchorEl={active.el}
                restoreFocusTo={active.el}
                questionLabel={active.label}
                interactionId={active.id}
                optionSet={OPTION_SET}
                selectedLabels={active.id === 'i1' ? ['A'] : ['B']}
                allowReuse
                groupEntries={[
                  { id: 'i1', acceptedLabels: ['A'] },
                  { id: 'i2', acceptedLabels: ['B'] },
                ]}
                onChangeSelected={vi.fn()}
                onClose={() => setActive(null)}
              />
            )}
          </div>
        </div>
      );
    };

    render(<Harness />);
    const q1 = screen.getByRole('button', { name: 'Q1 pill' });
    const q2 = screen.getByRole('button', { name: 'Q2 pill' });

    fireEvent.click(q1);
    const dialog1 = screen.getByRole('dialog', { name: /Q1 option picker/i });
    expect(screen.getByTestId('comp-editor').contains(dialog1)).toBe(false);
    expect(screen.getByTestId('studio-root').contains(dialog1)).toBe(true);
    expect(dialog1).toHaveAttribute('data-positioned', 'anchored');

    q1FocusSpy.mockClear();

    fireEvent.pointerDown(q2);
    fireEvent.click(q2);
    expect(screen.getByRole('dialog', { name: /Q2 option picker/i })).toBeInTheDocument();
    expect(q1FocusSpy).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(q2);
  });
});
