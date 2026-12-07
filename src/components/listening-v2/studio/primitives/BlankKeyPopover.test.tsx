import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ListeningV2FormCompletionGroup } from '../../../../types/listeningV2.types';
import {
  createBlankListeningV2Document,
  createTaskGroupInDocument,
} from '../listeningV2StudioFactories';
import { BlankKeyPopover, splitSynonymInput } from './BlankKeyPopover';

describe('BlankKeyPopover', () => {
  it('splits synonyms on | only so commas in dates, names, and numbers stay intact', () => {
    expect(splitSynonymInput('1,500 | 1500 | 2,000,000')).toEqual([
      '1,500',
      '1500',
      '2,000,000',
    ]);
    expect(splitSynonymInput('10 September, 2024')).toEqual(['10 September, 2024']);
    expect(splitSynonymInput('Smith, J. | J. Smith')).toEqual(['Smith, J.', 'J. Smith']);
  });

  it('adds comma-bearing synonyms intact, exposes Also accepted + Test an answer, and tucks Strictness inside a closed details disclosure', () => {
    const onChange = vi.fn();

    render(
      <BlankKeyPopover
        open
        questionLabel="6"
        interactionId="i6"
        scoringRule={{
          acceptedAnswers: ['10 September'],
          caseSensitive: false,
          allowThousandsNormalization: true,
        }}
        onChange={onChange}
        onClose={vi.fn()}
      />,
    );

    // Detected Date badge and auto-variant chips appear under "Also accepted"
    expect(screen.getByText(/Detected:\s*Date/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Exclude auto variant 10th September/i)).toBeInTheDocument();

    // Live "Test an answer" sandbox powered by explainListeningAnswerMatch
    const testInput = screen.getByLabelText(/Test an answer/i);
    fireEvent.change(testInput, { target: { value: 'September 10th' } });
    expect(screen.getByRole('status')).toHaveTextContent(/Accepted · Date format/i);

    fireEvent.change(testInput, { target: { value: '10/9' } });
    expect(screen.getByRole('status')).toHaveTextContent(/Not accepted/i);

    // Excluding an auto-variant writes excludedAutoVariants
    fireEvent.click(screen.getByLabelText(/Exclude auto variant 10th September/i));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ excludedAutoVariants: ['10th September'] }),
    );

    // Comma in synonym stays intact; | splits into multiple chips
    const synonymInput = screen.getByLabelText(/Accepted synonyms/i);
    fireEvent.change(synonymInput, { target: { value: '10 September, 2024 | Sept 10' } });
    fireEvent.keyDown(synonymInput, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        acceptedAnswers: ['10 September', '10 September, 2024', 'Sept 10'],
      }),
    );

    // Strictness disclosure starts closed; opening it reveals Case sensitive & Allow thousands
    const summary = screen.getByText('Strictness');
    const detailsEl = summary.closest('details');
    expect(detailsEl).not.toBeNull();
    expect(detailsEl).not.toHaveAttribute('open');
    fireEvent.click(summary);
    fireEvent.click(screen.getByLabelText(/Case sensitive/i));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ caseSensitive: true }),
    );
  });

  it('shows word-limit warning with 1-click Trim and Raise limit buttons powered by listeningV2WordLimitRepair', () => {
    const base = createBlankListeningV2Document('Word Limit Test');
    const created = createTaskGroupInDocument(base, 1, 'form-completion');
    const groupId = created.taskGroupId;
    const group = created.doc.taskGroups[groupId] as ListeningV2FormCompletionGroup;
    const interactionId = group.interactionIds[0]!;

    const violatingDoc = {
      ...created.doc,
      taskGroups: {
        ...created.doc.taskGroups,
        [groupId]: {
          ...group,
          instructions: 'Write ONE WORD ONLY for each answer.',
          wordLimitRule: 'one-word-only' as const,
        },
      },
      interactions: {
        ...created.doc.interactions,
        [interactionId]: {
          ...created.doc.interactions[interactionId]!,
          scoringRule: {
            acceptedAnswers: ['the central library'],
            caseSensitive: false,
            allowThousandsNormalization: true,
          },
        },
      },
    };

    const onChange = vi.fn();
    const onRaiseGroupLimit = vi.fn();
    const onFindInTranscript = vi.fn();
    const onRemoveBlank = vi.fn();

    render(
      <BlankKeyPopover
        open
        questionLabel="1"
        interactionId={interactionId}
        scoringRule={violatingDoc.interactions[interactionId]!.scoringRule}
        wordLimitRule="one-word-only"
        doc={violatingDoc}
        taskGroupId={groupId}
        onChange={onChange}
        onRaiseGroupLimit={onRaiseGroupLimit}
        onFindInTranscript={onFindInTranscript}
        onRemoveBlank={onRemoveBlank}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole('status')).toHaveTextContent(/ONE WORD ONLY/i);

    const trimBtn = screen.getByRole('button', { name: /Trim to “central”/i });
    fireEvent.click(trimBtn);
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ acceptedAnswers: ['central'] }),
    );

    const raiseBtn = screen.getByRole('button', {
      name: /Raise limit to Write NO MORE THAN THREE WORDS/i,
    });
    fireEvent.click(raiseBtn);
    expect(onRaiseGroupLimit).toHaveBeenCalledWith(
      'three-words-only',
      'Write NO MORE THAN THREE WORDS for each answer.',
    );

    fireEvent.click(screen.getByRole('button', { name: /Find in transcript/i }));
    expect(onFindInTranscript).toHaveBeenCalledWith('the central library');

    fireEvent.click(screen.getByRole('button', { name: /Remove blank/i }));
    expect(onRemoveBlank).toHaveBeenCalledWith(interactionId);
  });

  it('resets unsaved synonym draft when switching to another interactionId', () => {
    const { rerender } = render(
      <BlankKeyPopover
        open
        questionLabel="1"
        interactionId="i1"
        scoringRule={{ acceptedAnswers: ['alpha'] }}
        onChange={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const input1 = screen.getByLabelText(/Accepted synonyms/i) as HTMLInputElement;
    fireEvent.change(input1, { target: { value: 'unsaved' } });
    expect(input1.value).toBe('unsaved');

    rerender(
      <BlankKeyPopover
        open
        questionLabel="2"
        interactionId="i2"
        scoringRule={{ acceptedAnswers: ['beta'] }}
        onChange={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const input2 = screen.getByLabelText(/Accepted synonyms/i) as HTMLInputElement;
    expect(input2.value).toBe('');
  });

  it('promotes the first non-empty synonym on blur when primary answer is cleared, and restores focus on conditional unmount', () => {
    const onChange = vi.fn();
    const trigger = document.createElement('button');
    trigger.textContent = 'Trigger';
    document.body.appendChild(trigger);
    trigger.focus();

    const { unmount } = render(
      <BlankKeyPopover
        open
        questionLabel="1"
        interactionId="i1"
        scoringRule={{ acceptedAnswers: ['', 'New York'] }}
        onChange={onChange}
        onClose={vi.fn()}
        restoreFocusTo={trigger}
      />,
    );

    const primaryInput = screen.getByLabelText(/Primary accepted answer/i);
    fireEvent.blur(primaryInput);
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ acceptedAnswers: ['New York'] }),
    );

    // Conditional unmount restores focus to trigger
    unmount();
    expect(document.activeElement).toBe(trigger);
    document.body.removeChild(trigger);
  });

  it('promotes the first non-empty synonym when dismissed via Escape without blurring primary input', () => {
    const onChange = vi.fn();
    const onClose = vi.fn();

    render(
      <BlankKeyPopover
        open
        questionLabel="1"
        interactionId="i1"
        scoringRule={{ acceptedAnswers: ['', 'beta'] }}
        onChange={onChange}
        onClose={onClose}
      />,
    );

    const primaryInput = screen.getByLabelText(/Primary accepted answer/i);
    primaryInput.focus();
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ acceptedAnswers: ['beta'] }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('prunes stale excludedAutoVariants on blur when the primary answer changes to a different key', () => {
    const onChange = vi.fn();

    render(
      <BlankKeyPopover
        open
        questionLabel="4"
        interactionId="i4"
        scoringRule={{
          acceptedAnswers: ['£20.00'],
          excludedAutoVariants: ['15.5'],
        }}
        onChange={onChange}
        onClose={vi.fn()}
      />,
    );

    fireEvent.blur(screen.getByLabelText(/Primary accepted answer/i));
    expect(onChange).toHaveBeenCalledWith({ acceptedAnswers: ['£20.00'] });
  });

  it('keeps an exclusion when the group word limit temporarily hides the variant', () => {
    const onChange = vi.fn();

    render(
      <BlankKeyPopover
        open
        questionLabel="4"
        interactionId="i4"
        wordLimitRule="one-word-and-or-number"
        scoringRule={{
          acceptedAnswers: ['10 September'],
          excludedAutoVariants: ['10th of September'],
        }}
        onChange={onChange}
        onClose={vi.fn()}
      />,
    );

    fireEvent.blur(screen.getByLabelText(/Primary accepted answer/i));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('normalizes the outgoing blank on a direct pill switch without changing the incoming key', () => {
    const base = createBlankListeningV2Document('Switch Test');
    const created = createTaskGroupInDocument(base, 1, 'form-completion');
    const groupId = created.taskGroupId;
    const group = created.doc.taskGroups[groupId] as ListeningV2FormCompletionGroup;
    const i1 = group.interactionIds[0]!;
    const i2 = 'int_second';
    const initialDoc = {
      ...created.doc,
      taskGroups: {
        ...created.doc.taskGroups,
        [groupId]: { ...group, interactionIds: [i1, i2] },
      },
      interactions: {
        ...created.doc.interactions,
        [i2]: {
          ...created.doc.interactions[i1]!,
          interactionId: i2,
          scoringRule: { acceptedAnswers: ['museum'] },
        },
      },
    };

    const q1FocusSpy = vi.fn();
    const onChange = vi.fn();

    const Harness: React.FC = () => {
      const [doc, setDoc] = React.useState(initialDoc);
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
              data-interaction-id={i1}
              onFocus={q1FocusSpy}
              onClick={(e) => setActive({ id: i1, label: '1', el: e.currentTarget })}
            >
              Q1 pill
            </button>
            <button
              type="button"
              className="lisv2-blank-pill"
              data-interaction-id={i2}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => setActive({ id: i2, label: '2', el: e.currentTarget })}
            >
              Q2 pill
            </button>
            <button
              type="button"
              className="lisv2-blank-pill"
              data-interaction-id="int_other_group"
            >
              Other group pill
            </button>
            {active && (
              <BlankKeyPopover
                open
                anchorEl={active.el}
                restoreFocusTo={active.el}
                questionLabel={active.label}
                interactionId={active.id}
                scoringRule={doc.interactions[active.id]!.scoringRule}
                doc={doc}
                taskGroupId={groupId}
                onChange={(scoringRule) => {
                  onChange(active.id, scoringRule);
                  setDoc((current) => ({
                    ...current,
                    interactions: {
                      ...current.interactions,
                      [active.id]: { ...current.interactions[active.id]!, scoringRule },
                    },
                  }));
                }}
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
    const otherGroupPill = screen.getByRole('button', { name: 'Other group pill' });

    fireEvent.click(q1);
    const dialog1 = screen.getByRole('dialog', { name: /Q1 answer key/i });
    expect(screen.getByTestId('comp-editor').contains(dialog1)).toBe(false);
    expect(screen.getByTestId('studio-root').contains(dialog1)).toBe(true);
    expect(dialog1).toHaveAttribute('data-positioned', 'anchored');

    q1FocusSpy.mockClear();
    const q1Answer = screen.getByRole('textbox', { name: 'Primary accepted answer' });
    act(() => q1Answer.focus());
    fireEvent.change(q1Answer, { target: { value: '  library  ' } });
    onChange.mockClear();

    fireEvent.pointerDown(q2);
    expect(fireEvent.mouseDown(q2)).toBe(false);
    expect(q1Answer).toHaveFocus();
    fireEvent.click(q2);
    expect(screen.getByRole('dialog', { name: /Q2 answer key/i })).toBe(dialog1);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(i1, expect.objectContaining({ acceptedAnswers: ['library'] }));
    expect(screen.getByRole('textbox', { name: 'Primary accepted answer' })).toHaveValue('museum');
    expect(screen.getByRole('button', { name: 'Close answer key popover' })).toHaveFocus();
    expect(q1FocusSpy).not.toHaveBeenCalled();

    // Clicking a pill from a different group closes this group's popover cleanly
    fireEvent.pointerDown(otherGroupPill);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
