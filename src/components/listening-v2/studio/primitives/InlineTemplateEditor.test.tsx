import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Editor } from '@tiptap/react';
import { BlankPillProvider, type BlankPillInfo } from './BlankPillContext';
import { InlineTemplateEditor, type InlineTemplateEditorHandle } from './InlineTemplateEditor';
import { sanitizeCopiedSlice, serializeSliceToClipboardText } from './inlineTemplateSchema';

// jsdom has no layout: Tiptap's deferred `focus()` scrolls the selection into view on the next
// animation frame, which needs Range client rects.
beforeAll(() => {
  const emptyRect = { x: 0, y: 0, top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0, toJSON: () => ({}) };
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => emptyRect as DOMRect;
});

describe('InlineTemplateEditor', () => {
  it('renders interactive blank pills from context with zero raw {{id}} tokens visible', async () => {
    const onBlankClick = vi.fn();
    const pills: Record<string, BlankPillInfo> = {
      i1: {
        interactionId: 'i1',
        questionLabel: '7',
        answerPreview: 'Harrison',
        synonymCount: 2,
        caseSensitive: true,
        tone: 'ok',
      },
    };

    render(
      <BlankPillProvider value={{ pillsByInteractionId: pills, onBlankClick }}>
        <InlineTemplateEditor
          value="Arrive at {{i1}} promptly."
          onChange={vi.fn()}
          ariaLabel="Form row"
        />
      </BlankPillProvider>,
    );

    const pillBtn = await screen.findByRole('button', { name: /Q7 blank, answer Harrison/i });
    expect(pillBtn).toBeInTheDocument();
    expect(screen.getByText('Q7')).toBeInTheDocument();
    expect(screen.getByText('Harrison')).toBeInTheDocument();
    expect(screen.getByText('+2')).toBeInTheDocument();
    expect(screen.getByText('Aa')).toBeInTheDocument();
    expect(screen.queryByText(/\{\{i1\}\}/)).not.toBeInTheDocument();

    fireEvent.click(pillBtn);
    expect(onBlankClick).toHaveBeenCalledWith('i1', pillBtn);
  });

  it('updates pill display on context renumbering/key edit without calling setContent', async () => {
    let editorRef: Editor | null = null;
    const pillsV1: Record<string, BlankPillInfo> = {
      i1: { interactionId: 'i1', questionLabel: '1', answerPreview: 'alpha', tone: 'ok' },
    };
    const pillsV2: Record<string, BlankPillInfo> = {
      i1: { interactionId: 'i1', questionLabel: '4', answerPreview: 'beta', tone: 'word-limit' },
    };

    const { rerender } = render(
      <BlankPillProvider value={{ pillsByInteractionId: pillsV1 }}>
        <InlineTemplateEditor
          value="Value: {{i1}}"
          onChange={vi.fn()}
          onEditorReady={(ed) => {
            editorRef = ed;
          }}
        />
      </BlankPillProvider>,
    );

    await screen.findByText('Q1');
    expect(editorRef).not.toBeNull();
    const dispatchSpy = vi.spyOn(editorRef!.view, 'dispatch');

    rerender(
      <BlankPillProvider value={{ pillsByInteractionId: pillsV2 }}>
        <InlineTemplateEditor
          value="Value: {{i1}}"
          onChange={vi.fn()}
          onEditorReady={(ed) => {
            editorRef = ed;
          }}
        />
      </BlankPillProvider>,
    );

    expect(await screen.findByText('Q4')).toBeInTheDocument();
    expect(screen.getByText('beta')).toBeInTheDocument();
    expect(dispatchSpy).not.toHaveBeenCalled();
  });

  it('converts typed ___ via input rule into a blank node and emits create-blank metadata', async () => {
    let editorRef: Editor | null = null;
    const onChange = vi.fn();
    const onCreateBlank = vi.fn(() => ({ interactionId: 'int_new_1' }));

    render(
      <BlankPillProvider value={{ pillsByInteractionId: {} }}>
        <InlineTemplateEditor
          value="Code: "
          onChange={onChange}
          onCreateBlank={onCreateBlank}
          onEditorReady={(ed) => {
            editorRef = ed;
          }}
        />
      </BlankPillProvider>,
    );

    await waitFor(() => expect(editorRef).not.toBeNull());

    act(() => {
      const view = editorRef!.view;
      const endPos = view.state.doc.content.size - 1;
      // Insert '__' then fire handleTextInput for the 3rd '_' to trigger ProseMirror InputRule
      view.dispatch(view.state.tr.insertText('__', endPos, endPos));
      const nextEnd = view.state.doc.content.size - 1;
      view.someProp('handleTextInput', (fn) => fn(view, nextEnd, nextEnd, '_'));
    });

    expect(onCreateBlank).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith('Code: {{int_new_1}}', { reason: 'create-blank' });
  });

  it('supports highlight -> Make blank button and Ctrl+Shift+B seeding selected text', async () => {
    let editorRef: Editor | null = null;
    const onChange = vi.fn();
    const onCreateBlank = vi.fn((seed?: string) => ({
      interactionId: `int_${seed ?? 'empty'}`,
    }));

    render(
      <BlankPillProvider value={{ pillsByInteractionId: {} }}>
        <InlineTemplateEditor
          value="Meet at library tomorrow."
          onChange={onChange}
          onCreateBlank={onCreateBlank}
          onEditorReady={(ed) => {
            editorRef = ed;
          }}
        />
      </BlankPillProvider>,
    );

    await waitFor(() => expect(editorRef).not.toBeNull());

    // Select "library" (doc pos: 1='M', 'Meet at ' is 8 chars => 9..16)
    act(() => {
      editorRef!.view.dom.focus();
      editorRef!.commands.setTextSelection({ from: 9, to: 16 });
    });

    const makeBlankBtn = await screen.findByRole('button', { name: 'Make blank' });
    fireEvent.click(makeBlankBtn);

    expect(onCreateBlank).toHaveBeenCalledWith('library');
    expect(onChange).toHaveBeenLastCalledWith('Meet at {{int_library}} tomorrow.', {
      reason: 'create-blank',
    });
  });

  it('sanitizes pasted {{i1}} into plain text and serializes copied blank nodes as ___', async () => {
    let editorRef: Editor | null = null;
    const onChange = vi.fn();

    render(
      <BlankPillProvider
        value={{
          pillsByInteractionId: {
            i1: { interactionId: 'i1', questionLabel: '1', answerPreview: 'York', tone: 'ok' },
          },
        }}
      >
        <InlineTemplateEditor
          value="City: {{i1}} "
          onChange={onChange}
          onEditorReady={(ed) => {
            editorRef = ed;
          }}
        />
      </BlankPillProvider>,
    );

    await waitFor(() => expect(editorRef).not.toBeNull());

    // Verify both clipboardTextSerializer and sanitizeCopiedSlice strip blank IDs
    const fullSlice = editorRef!.state.doc.slice(0, editorRef!.state.doc.content.size);
    const copiedText = serializeSliceToClipboardText(fullSlice);
    expect(copiedText).toBe('City: ___ ');
    expect(copiedText).not.toContain('{{i1}}');

    const sanitizedSlice = sanitizeCopiedSlice(fullSlice, editorRef!.state.schema);
    let copiedBlankCount = 0;
    sanitizedSlice.content.descendants((node) => {
      if (node.type.name === 'blank') copiedBlankCount += 1;
    });
    expect(copiedBlankCount).toBe(0);
    expect(serializeSliceToClipboardText(sanitizedSlice)).toBe('City: ___ ');

    // Simulate pasting raw "{{i1}}" at the end
    act(() => {
      const endPos = editorRef!.state.doc.content.size - 1;
      editorRef!.commands.setTextSelection(endPos);
      const fakeClipboardEvent = {
        clipboardData: {
          getData: (type: string) => (type === 'text/plain' ? 'and {{i1}}' : '<span data-lisv2-blank="i1"></span>'),
        },
        preventDefault: vi.fn(),
      } as unknown as ClipboardEvent;
      editorRef!.view.someProp('handlePaste', (fn) =>
        fn(editorRef!.view, fakeClipboardEvent, fullSlice),
      );
    });

    // Only one blank node exists; pasted {{i1}} became literal "{i1}"
    let blankCount = 0;
    editorRef!.state.doc.descendants((node) => {
      if (node.type.name === 'blank') blankCount += 1;
    });
    expect(blankCount).toBe(1);
    expect(onChange).toHaveBeenLastCalledWith('City: {{i1}} and {i1}', { reason: 'edit' });
  });

  it('defers external value sync during IME composition until compositionend', async () => {
    let editorRef: Editor | null = null;
    const { rerender } = render(
      <BlankPillProvider value={{ pillsByInteractionId: {} }}>
        <InlineTemplateEditor
          value="Initial"
          onChange={vi.fn()}
          onEditorReady={(ed) => {
            editorRef = ed;
          }}
        />
      </BlankPillProvider>,
    );

    await waitFor(() => expect(editorRef).not.toBeNull());
    const dispatchSpy = vi.spyOn(editorRef!.view, 'dispatch');

    // Start IME composition
    act(() => {
      fireEvent.compositionStart(editorRef!.view.dom);
    });

    // External value arrives while composing — must NOT replace doc yet
    rerender(
      <BlankPillProvider value={{ pillsByInteractionId: {} }}>
        <InlineTemplateEditor
          value="External update"
          onChange={vi.fn()}
          onEditorReady={(ed) => {
            editorRef = ed;
          }}
        />
      </BlankPillProvider>,
    );

    expect(dispatchSpy).not.toHaveBeenCalled();
    expect(editorRef!.getText()).toBe('Initial');

    // End IME composition — deferred sync applies after microtask
    act(() => {
      fireEvent.compositionEnd(editorRef!.view.dom);
    });

    await waitFor(() => {
      expect(dispatchSpy).toHaveBeenCalled();
      expect(editorRef!.getText()).toBe('External update');
    });
  });

  it('does not emit onChange on mount or when toggling disabled, and disables pill buttons when disabled', async () => {
    const onChange = vi.fn();
    const pills: Record<string, BlankPillInfo> = {
      i1: { interactionId: 'i1', questionLabel: '1', answerPreview: 'York', tone: 'ok' },
    };
    const { rerender } = render(
      <BlankPillProvider value={{ pillsByInteractionId: pills }}>
        <InlineTemplateEditor value="City {{i1}}" onChange={onChange} disabled={false} />
      </BlankPillProvider>,
    );

    const pillBtn = await screen.findByRole('button', { name: /Q1 blank/i });
    expect(pillBtn).not.toBeDisabled();

    rerender(
      <BlankPillProvider value={{ pillsByInteractionId: pills }}>
        <InlineTemplateEditor value="City {{i1}}" onChange={onChange} disabled />
      </BlankPillProvider>,
    );

    expect(screen.getByRole('button', { name: /Q1 blank/i })).toBeDisabled();
    expect(onChange).not.toHaveBeenCalled();

    // Unlocking disabled -> false re-enables pill buttons reactively
    rerender(
      <BlankPillProvider value={{ pillsByInteractionId: pills }}>
        <InlineTemplateEditor value="City {{i1}}" onChange={onChange} disabled={false} />
      </BlankPillProvider>,
    );
    expect(screen.getByRole('button', { name: /Q1 blank/i })).not.toBeDisabled();
  });

  it('preserves pending Undo/Import during intermediate IME updates, ignores HTML-only paste, and handles multiline paste & drop safety', async () => {
    let editorRef: Editor | null = null;
    const onChange = vi.fn();

    const { rerender } = render(
      <BlankPillProvider
        value={{
          pillsByInteractionId: {
            i1: { interactionId: 'i1', questionLabel: '1', answerPreview: 'York', tone: 'ok' },
          },
        }}
      >
        <InlineTemplateEditor
          value="Start {{i1}}"
          singleLine={false}
          onChange={onChange}
          onEditorReady={(ed) => {
            editorRef = ed;
          }}
        />
      </BlankPillProvider>,
    );

    await waitFor(() => expect(editorRef).not.toBeNull());

    // 1. HTML-only paste (empty text/plain) does NOT delete active selection
    act(() => {
      editorRef!.commands.setTextSelection({ from: 1, to: 6 }); // "Start"
      const htmlOnlyPaste = {
        clipboardData: { getData: (type: string) => (type === 'text/plain' ? '' : '<b>bold</b>') },
        preventDefault: vi.fn(),
      } as unknown as ClipboardEvent;
      editorRef!.view.someProp('handlePaste', (fn) =>
        fn(editorRef!.view, htmlOnlyPaste, editorRef!.state.doc.slice(0, 0)),
      );
    });
    expect(editorRef!.getText()).toContain('Start');

    // 2. Multiline paste creates separate paragraph nodes
    act(() => {
      const endPos = editorRef!.state.doc.content.size - 1;
      editorRef!.commands.setTextSelection(endPos);
      const multiPaste = {
        clipboardData: { getData: (type: string) => (type === 'text/plain' ? 'Line A\nLine B' : '') },
        preventDefault: vi.fn(),
      } as unknown as ClipboardEvent;
      editorRef!.view.someProp('handlePaste', (fn) =>
        fn(editorRef!.view, multiPaste, editorRef!.state.doc.slice(0, 0)),
      );
    });
    expect(editorRef!.state.doc.childCount).toBe(2);

    // 3. External drop (moved=false) strips blank nodes to ___; internal move (moved=true) returns false
    const sliceWithBlank = editorRef!.state.doc.slice(0, editorRef!.state.doc.content.size);
    const fakeDropEvent = { clientX: 0, clientY: 0, preventDefault: vi.fn() } as unknown as DragEvent;
    let movedResult: unknown;
    act(() => {
      movedResult = editorRef!.view.someProp('handleDrop', (fn) =>
        fn(editorRef!.view, fakeDropEvent, sliceWithBlank, true),
      );
    });
    expect(movedResult).toBeFalsy();

    act(() => {
      editorRef!.view.someProp('handleDrop', (fn) =>
        fn(editorRef!.view, fakeDropEvent, sliceWithBlank, false),
      );
    });
    let blankCount = 0;
    editorRef!.state.doc.descendants((node) => {
      if (node.type.name === 'blank') blankCount += 1;
    });
    expect(blankCount).toBe(1);

    // 4. Intermediate IME update does NOT emit stale composition or discard pending Undo/Import
    onChange.mockClear();
    act(() => {
      fireEvent.compositionStart(editorRef!.view.dom);
    });
    rerender(
      <BlankPillProvider value={{ pillsByInteractionId: {} }}>
        <InlineTemplateEditor
          value="Undone value"
          singleLine={false}
          onChange={onChange}
          onEditorReady={(ed) => {
            editorRef = ed;
          }}
        />
      </BlankPillProvider>,
    );
    act(() => {
      // Simulate intermediate composition text update before compositionend
      editorRef!.view.dispatch(editorRef!.state.tr.insertText('か', 1, 1));
      fireEvent.compositionEnd(editorRef!.view.dom);
    });
    expect(onChange).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(editorRef!.getText()).toBe('Undone value');
    });

    // 5. Studio undo owner marker is present on editable element, and transformPasted is not set
    expect(editorRef!.view.dom.getAttribute('data-lisv2-studio-undo-owner')).toBe('true');
    expect(editorRef!.view.props.transformPasted).toBeUndefined();
  });

  it('preserves latest edited value when placeholder prop changes', async () => {
    let editorRef: Editor | null = null;
    const ControlledHarness: React.FC<{ placeholder: string }> = ({ placeholder }) => {
      const [val, setVal] = React.useState('Initial');
      return (
        <BlankPillProvider value={{ pillsByInteractionId: {} }}>
          <InlineTemplateEditor
            value={val}
            placeholder={placeholder}
            onChange={(next) => setVal(next)}
            onEditorReady={(ed) => {
              editorRef = ed;
            }}
          />
        </BlankPillProvider>
      );
    };

    const { rerender } = render(<ControlledHarness placeholder="Placeholder A" />);
    await waitFor(() => expect(editorRef).not.toBeNull());

    act(() => {
      editorRef!.commands.setContent('<p>Edited text</p>', { emitUpdate: true });
    });
    expect(editorRef!.getText()).toBe('Edited text');

    rerender(<ControlledHarness placeholder="Placeholder B" />);
    await waitFor(() => expect(editorRef?.getText()).toBe('Edited text'));
  });

  it('prevents newline insertion on Enter in singleLine mode and invokes onEnter', async () => {
    let editorRef: Editor | null = null;
    const onEnter = vi.fn();

    render(
      <BlankPillProvider value={{ pillsByInteractionId: {} }}>
        <InlineTemplateEditor
          value="Row one"
          singleLine
          onChange={vi.fn()}
          onEnter={onEnter}
          onEditorReady={(ed) => {
            editorRef = ed;
          }}
        />
      </BlankPillProvider>,
    );

    await waitFor(() => expect(editorRef).not.toBeNull());

    act(() => {
      fireEvent.keyDown(editorRef!.view.dom, { key: 'Enter', code: 'Enter' });
    });

    expect(onEnter).toHaveBeenCalledTimes(1);
    expect(editorRef!.state.doc.childCount).toBe(1);
  });

  it('blocks deleting a guarded blank via canDeleteBlank and neutralizes live typed {{ }} delimiters', async () => {
    let editorRef: Editor | null = null;
    const onChange = vi.fn();
    const onDeleteBlocked = vi.fn();

    render(
      <BlankPillProvider
        value={{
          pillsByInteractionId: {
            i1: { interactionId: 'i1', questionLabel: '1', answerPreview: 'solar', tone: 'ok' },
          },
        }}
      >
        <InlineTemplateEditor
          value="Use {{i1}}."
          onChange={onChange}
          canDeleteBlank={() => false}
          onDeleteBlocked={onDeleteBlocked}
          onEditorReady={(ed) => {
            editorRef = ed;
          }}
        />
      </BlankPillProvider>,
    );

    await waitFor(() => expect(editorRef).not.toBeNull());

    // Attempt to delete the entire paragraph content (which removes blank i1)
    act(() => {
      editorRef!.view.dispatch(
        editorRef!.state.tr.delete(1, editorRef!.state.doc.content.size - 1),
      );
    });
    expect(onDeleteBlocked).toHaveBeenCalledWith('i1');
    expect(onChange).not.toHaveBeenCalled();
    let remainingBlanks = 0;
    editorRef!.state.doc.descendants((node) => {
      if (node.type.name === 'blank') remainingBlanks += 1;
    });
    expect(remainingBlanks).toBe(1);

    // Manually typing "{{" triggers InputRule neutralizing it immediately in the live ProseMirror doc
    act(() => {
      const view = editorRef!.view;
      const endPos = view.state.doc.content.size - 1;
      view.dispatch(view.state.tr.insertText('{', endPos, endPos));
      const afterFirst = view.state.doc.content.size - 1;
      view.someProp('handleTextInput', (fn) => fn(view, afterFirst, afterFirst, '{'));
    });
    expect(editorRef!.getText()).not.toContain('{{');
  });

  describe('cursor-aware blank insertion handle', () => {
    interface HandleHarness {
      readonly getEditor: () => Editor;
      readonly getHandle: () => InlineTemplateEditorHandle;
      readonly onChange: ReturnType<typeof vi.fn>;
      readonly onCreateBlank: ReturnType<typeof vi.fn>;
      readonly onFocus: ReturnType<typeof vi.fn>;
    }

    async function renderWithHandle(
      value: string,
      props: Partial<React.ComponentProps<typeof InlineTemplateEditor>> = {},
    ): Promise<HandleHarness> {
      let editorRef: Editor | null = null;
      let handleRef: InlineTemplateEditorHandle | null = null;
      const onChange = vi.fn();
      const onFocus = vi.fn();
      let unseededCount = 0;
      const onCreateBlank = vi.fn((seed?: string) => {
        if (seed) return { interactionId: `int_${seed}` };
        unseededCount += 1;
        return { interactionId: unseededCount === 1 ? 'int_new' : `int_new_${unseededCount}` };
      });

      render(
        <BlankPillProvider value={{ pillsByInteractionId: {} }}>
          <InlineTemplateEditor
            value={value}
            onChange={onChange}
            onCreateBlank={onCreateBlank}
            onFocus={onFocus}
            onEditorReady={(ed) => {
              editorRef = ed;
            }}
            onHandleReady={(handle) => {
              handleRef = handle;
            }}
            {...props}
          />
        </BlankPillProvider>,
      );

      await waitFor(() => {
        expect(editorRef).not.toBeNull();
        expect(handleRef).not.toBeNull();
      });
      return {
        getEditor: () => editorRef!,
        getHandle: () => handleRef!,
        onChange,
        onCreateBlank,
        onFocus,
      };
    }

    function insertViaHandle(harness: HandleHarness): boolean {
      let inserted = false;
      act(() => {
        inserted = harness.getHandle().insertBlankAtCursor();
      });
      return inserted;
    }

    it('inserts an unseeded blank mid-text at the collapsed cursor and leaves the cursor after it', async () => {
      const harness = await renderWithHandle('Meet at library tomorrow.');

      // Collapsed cursor between "Meet at " and "library" (doc pos 9)
      act(() => {
        harness.getEditor().commands.setTextSelection(9);
      });

      expect(insertViaHandle(harness)).toBe(true);
      expect(harness.onCreateBlank).toHaveBeenCalledTimes(1);
      expect(harness.onCreateBlank).toHaveBeenCalledWith();
      expect(harness.onChange).toHaveBeenCalledTimes(1);
      expect(harness.onChange).toHaveBeenLastCalledWith('Meet at {{int_new}}library tomorrow.', {
        reason: 'create-blank',
      });

      // Cursor sits immediately after the new blank node, so typing continues from there
      const { from, empty } = harness.getEditor().state.selection;
      expect(empty).toBe(true);
      expect(from).toBe(10);
    });

    it('inserts at the very start and very end of the text depending on the cursor', async () => {
      const harness = await renderWithHandle('Code');

      act(() => {
        harness.getEditor().commands.setTextSelection(1);
      });
      expect(insertViaHandle(harness)).toBe(true);
      expect(harness.onChange).toHaveBeenLastCalledWith('{{int_new}}Code', { reason: 'create-blank' });

      act(() => {
        const editor = harness.getEditor();
        editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      });
      expect(insertViaHandle(harness)).toBe(true);
      expect(harness.onChange).toHaveBeenLastCalledWith('{{int_new}}Code{{int_new_2}}', {
        reason: 'create-blank',
      });
    });

    it('replaces a non-blank text selection with a blank seeded by the selected text', async () => {
      const harness = await renderWithHandle('Meet at library tomorrow.');

      // Select "library" (doc pos 9..16)
      act(() => {
        harness.getEditor().commands.setTextSelection({ from: 9, to: 16 });
      });

      expect(insertViaHandle(harness)).toBe(true);
      expect(harness.onCreateBlank).toHaveBeenCalledTimes(1);
      expect(harness.onCreateBlank).toHaveBeenCalledWith('library');
      expect(harness.onChange).toHaveBeenLastCalledWith('Meet at {{int_library}} tomorrow.', {
        reason: 'create-blank',
      });
    });

    it('never replaces a selection that already contains a blank or is whitespace-only', async () => {
      const harness = await renderWithHandle('Mr {{i1}} Smith');

      // Select everything: "Mr ", the existing blank, and " Smith"
      act(() => {
        const editor = harness.getEditor();
        editor.commands.setTextSelection({ from: 1, to: editor.state.doc.content.size - 1 });
      });
      expect(insertViaHandle(harness)).toBe(true);
      expect(harness.onCreateBlank).toHaveBeenLastCalledWith();
      expect(harness.onChange).toHaveBeenLastCalledWith('Mr {{i1}} Smith{{int_new}}', {
        reason: 'create-blank',
      });

      // Select only the single space after "Mr" (doc pos 3..4): nothing to seed, nothing deleted
      act(() => {
        harness.getEditor().commands.setTextSelection({ from: 3, to: 4 });
      });
      expect(insertViaHandle(harness)).toBe(true);
      expect(harness.onCreateBlank).toHaveBeenLastCalledWith();
      expect(harness.onChange).toHaveBeenLastCalledWith('Mr {{int_new_2}}{{i1}} Smith{{int_new}}', {
        reason: 'create-blank',
      });
    });

    it('returns false without mutating when disabled, when onCreateBlank is missing, or when it declines', async () => {
      const disabled = await renderWithHandle('Locked text', { disabled: true });
      expect(insertViaHandle(disabled)).toBe(false);
      expect(disabled.onCreateBlank).not.toHaveBeenCalled();
      expect(disabled.onChange).not.toHaveBeenCalled();

      const noCreator = await renderWithHandle('Plain text', { onCreateBlank: undefined });
      expect(insertViaHandle(noCreator)).toBe(false);
      expect(noCreator.onChange).not.toHaveBeenCalled();

      const declining = vi.fn(() => null);
      const declined = await renderWithHandle('Quota full', { onCreateBlank: declining });
      expect(insertViaHandle(declined)).toBe(false);
      expect(declining).toHaveBeenCalledTimes(1);
      expect(declined.onChange).not.toHaveBeenCalled();
      expect(declined.getEditor().getText()).toBe('Quota full');
    });

    it('tracks hasActiveCursor only while focused or handing focus directly to a matching blank trigger, clearing on unrelated blur', async () => {
      const harness = await renderWithHandle('Meet at library tomorrow.', {
        blankTriggerScope: 'row:r1',
      });
      expect(harness.getHandle().hasActiveCursor()).toBe(false);
      expect(harness.onFocus).not.toHaveBeenCalled();

      const dom = harness.getEditor().view.dom as HTMLElement;
      act(() => {
        dom.focus();
      });
      expect(harness.getHandle().hasActiveCursor()).toBe(true);
      expect(harness.onFocus).toHaveBeenCalledTimes(1);

      // Direct blur onto matching blank trigger preserves cursor/selection
      const triggerBtn = document.createElement('button');
      triggerBtn.setAttribute('data-lisv2-blank-trigger', 'row:r1');
      document.body.appendChild(triggerBtn);
      const unrelatedBtn = document.createElement('button');
      document.body.appendChild(unrelatedBtn);

      try {
        act(() => {
          harness.getEditor().commands.setTextSelection(9);
        });
        act(() => {
          fireEvent.blur(dom, { relatedTarget: triggerBtn });
          triggerBtn.focus();
        });
        expect(harness.getHandle().hasActiveCursor()).toBe(true);
        expect(insertViaHandle(harness)).toBe(true);
        expect(harness.onChange).toHaveBeenLastCalledWith('Meet at {{int_new}}library tomorrow.', {
          reason: 'create-blank',
        });

        // Clicking away / blurring to an unrelated element clears active cursor
        act(() => {
          dom.focus();
          harness.getEditor().commands.setTextSelection({ from: 1, to: 5 });
        });
        expect(harness.getHandle().hasActiveCursor()).toBe(true);
        // Even if focus hops through the floating "Make blank" button first, leaving that button
        // to an unrelated control clears the active cursor and hides the floating bar
        const makeBlankBtn = screen.getByRole('button', { name: 'Make blank' });
        act(() => {
          fireEvent.blur(dom, { relatedTarget: makeBlankBtn });
          makeBlankBtn.focus();
        });
        expect(harness.getHandle().hasActiveCursor()).toBe(true);
        act(() => {
          fireEvent.blur(makeBlankBtn, { relatedTarget: unrelatedBtn });
          unrelatedBtn.focus();
        });
        expect(harness.getHandle().hasActiveCursor()).toBe(false);
        expect(screen.queryByRole('button', { name: 'Make blank' })).toBeNull();
      } finally {
        triggerBtn.remove();
        unrelatedBtn.remove();
      }
    });

    it('dismisses Make blank when focus leaves a chain of matching blank triggers', async () => {
      const harness = await renderWithHandle('Baker', { blankTriggerScope: 'row:r1' });
      const editor = harness.getEditor();
      const toolbarBlank = document.createElement('button');
      toolbarBlank.setAttribute('data-lisv2-blank-trigger', 'row:r1');
      const unrelatedButton = document.createElement('button');
      document.body.append(toolbarBlank, unrelatedButton);

      try {
        act(() => {
          editor.view.dom.focus();
          editor.commands.setTextSelection({ from: 1, to: 6 });
        });
        const makeBlank = screen.getByRole('button', { name: 'Make blank' });

        act(() => makeBlank.focus());
        expect(harness.getHandle().hasActiveCursor()).toBe(true);
        act(() => toolbarBlank.focus());
        expect(harness.getHandle().hasActiveCursor()).toBe(true);
        act(() => unrelatedButton.focus());

        expect(harness.getHandle().hasActiveCursor()).toBe(false);
        expect(screen.queryByRole('button', { name: 'Make blank' })).toBeNull();
        expect(editor.getText()).toBe('Baker');
      } finally {
        toolbarBlank.remove();
        unrelatedButton.remove();
      }
    });

    it('offers Make blank again when the same text is explicitly reselected after blur', async () => {
      const harness = await renderWithHandle('Baker', { blankTriggerScope: 'row:r1' });
      const editor = harness.getEditor();
      const { dom } = editor.view;

      act(() => dom.focus());
      fireEvent.keyDown(dom, { key: 'a', ctrlKey: true });
      expect(screen.getByRole('button', { name: 'Make blank' })).toBeInTheDocument();

      act(() => dom.blur());
      expect(screen.queryByRole('button', { name: 'Make blank' })).toBeNull();

      act(() => dom.focus());
      fireEvent.keyDown(dom, { key: 'a', ctrlKey: true });
      expect(screen.getByRole('button', { name: 'Make blank' })).toBeInTheDocument();

      const browserSelection = dom.ownerDocument.getSelection()!;
      act(() => {
        browserSelection.collapse(dom.querySelector('p')!.firstChild, 0);
        editor.commands.selectAll();
      });
      expect(browserSelection.toString()).toBe('Baker');
    });

    it('commits native Home and ArrowRight caret moves before the next keystroke', async () => {
      const harness = await renderWithHandle('Baker', { blankTriggerScope: 'row:r1' });
      const editor = harness.getEditor();
      const { dom } = editor.view;
      const selection = dom.ownerDocument.getSelection()!;
      const moveSelection = vi.fn((_change, _direction, granularity) => {
        selection.collapse(dom.querySelector('p')!.firstChild, granularity === 'lineboundary' ? 0 : 1);
      });
      Object.defineProperty(selection, 'modify', { configurable: true, value: moveSelection });

      try {
        act(() => {
          dom.focus();
          editor.commands.setTextSelection(4);
        });
        fireEvent.keyDown(dom, { key: 'Home', keyCode: 36 });

        expect(moveSelection).toHaveBeenLastCalledWith('move', 'backward', 'lineboundary');
        expect(editor.state.selection.from).toBe(1);

        fireEvent.keyDown(dom, { key: 'ArrowRight', keyCode: 39 });
        expect(moveSelection).toHaveBeenLastCalledWith('move', 'right', 'character');
        expect(editor.state.selection.from).toBe(2);
      } finally {
        Reflect.deleteProperty(selection, 'modify');
      }
    });

    it('inserts at a collapsed cursor on Mod-Shift-B keyboard shortcut (not only on non-empty selections)', async () => {
      const harness = await renderWithHandle('Meet at library tomorrow.');
      act(() => {
        harness.getEditor().commands.focus();
        harness.getEditor().commands.setTextSelection(9);
      });
      act(() => {
        fireEvent.keyDown(harness.getEditor().view.dom, {
          key: 'B',
          ctrlKey: true,
          shiftKey: true,
        });
      });
      expect(harness.onChange).toHaveBeenLastCalledWith('Meet at {{int_new}}library tomorrow.', {
        reason: 'create-blank',
      });
    });

    it('keeps one stable handle across re-renders with fresh inline callbacks and clears it on unmount', async () => {
      const handleSpy = vi.fn();
      const { rerender, unmount } = render(
        <BlankPillProvider value={{ pillsByInteractionId: {} }}>
          <InlineTemplateEditor value="Row" onChange={vi.fn()} onHandleReady={(h) => handleSpy(h)} />
        </BlankPillProvider>,
      );
      await waitFor(() => expect(handleSpy).toHaveBeenCalled());
      const publishedCalls = handleSpy.mock.calls.length;
      const firstHandle = handleSpy.mock.calls[publishedCalls - 1]![0] as InlineTemplateEditorHandle;
      expect(firstHandle).not.toBeNull();

      rerender(
        <BlankPillProvider value={{ pillsByInteractionId: {} }}>
          <InlineTemplateEditor value="Row" onChange={vi.fn()} onHandleReady={(h) => handleSpy(h)} />
        </BlankPillProvider>,
      );
      expect(handleSpy).toHaveBeenCalledTimes(publishedCalls);

      unmount();
      expect(handleSpy).toHaveBeenLastCalledWith(null);
    });
  });

  it('keeps the textbox accessible name in sync when ariaLabel changes without emitting onChange', async () => {
    let editorRef: Editor | null = null;
    const onChange = vi.fn();
    const renderEditor = (ariaLabel: string) => (
      <BlankPillProvider value={{ pillsByInteractionId: {} }}>
        <InlineTemplateEditor
          value="Street Address"
          onChange={onChange}
          ariaLabel={ariaLabel}
          onEditorReady={(ed) => {
            editorRef = ed;
          }}
        />
      </BlankPillProvider>
    );

    const { rerender } = render(renderEditor('Row 2 label'));
    await waitFor(() => expect(editorRef).not.toBeNull());
    const textbox = screen.getByRole('textbox', { name: 'Row 2 label' });
    const dispatchSpy = vi.spyOn(editorRef!.view, 'dispatch');

    // A row inserted above renumbers this row without recreating its editor
    rerender(renderEditor('Row 3 label'));

    expect(screen.getByRole('textbox', { name: 'Row 3 label' })).toBe(textbox);
    expect(screen.queryByRole('textbox', { name: 'Row 2 label' })).toBeNull();
    expect(dispatchSpy).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    expect(editorRef!.getText()).toBe('Street Address');
  });

  it('shows a floating formatting toolbar on text selection with bold, italic, underline, strike, font size, alignment, clear, and Escape dismiss', async () => {
    let editorRef: Editor | null = null;
    const onChange = vi.fn();
    render(
      <BlankPillProvider value={{ pillsByInteractionId: {} }}>
        <InlineTemplateEditor
          value="Ocean energy waves"
          onChange={onChange}
          ariaLabel="Format test editor"
          onEditorReady={(ed) => {
            editorRef = ed;
          }}
        />
      </BlankPillProvider>,
    );

    await waitFor(() => expect(editorRef).not.toBeNull());
    const textbox = screen.getByRole('textbox', { name: 'Format test editor' });
    expect(screen.queryByRole('toolbar', { name: 'Text formatting' })).toBeNull();

    act(() => {
      textbox.focus();
      editorRef!.commands.setTextSelection({ from: 1, to: 13 }); // "Ocean energy"
    });

    const toolbar = await screen.findByRole('toolbar', { name: 'Text formatting' });
    const boldBtn = screen.getByRole('button', { name: 'Bold' });
    const italicBtn = screen.getByRole('button', { name: 'Italic' });
    const underlineBtn = screen.getByRole('button', { name: 'Underline' });
    const strikeBtn = screen.getByRole('button', { name: 'Strikethrough' });
    const largeBtn = screen.getByRole('button', { name: 'Large text' });
    const centerBtn = screen.getByRole('button', { name: 'Align center' });
    const clearBtn = screen.getByRole('button', { name: 'Clear formatting' });

    expect(boldBtn).toHaveAttribute('aria-pressed', 'false');
    expect(clearBtn).toHaveAttribute('aria-disabled', 'true');

    fireEvent.click(boldBtn);
    fireEvent.click(italicBtn);
    fireEvent.click(underlineBtn);
    fireEvent.click(strikeBtn);
    fireEvent.click(largeBtn);
    fireEvent.click(centerBtn);

    expect(boldBtn).toHaveAttribute('aria-pressed', 'true');
    expect(italicBtn).toHaveAttribute('aria-pressed', 'true');
    expect(underlineBtn).toHaveAttribute('aria-pressed', 'true');
    expect(strikeBtn).toHaveAttribute('aria-pressed', 'true');
    expect(largeBtn).toHaveAttribute('aria-pressed', 'true');
    expect(centerBtn).toHaveAttribute('aria-pressed', 'true');
    expect(clearBtn).not.toHaveAttribute('aria-disabled', 'true');

    const latestTemplate = onChange.mock.calls.at(-1)![0] as string;
    expect(latestTemplate).toBe(
      '<p data-align="center"><span data-fs="lg"><strong><em><u><s>Ocean energy</s></u></em></strong></span> waves</p>',
    );

    // ArrowRight roving tabindex moves focus across toolbar controls
    boldBtn.focus();
    fireEvent.keyDown(toolbar, { key: 'ArrowRight' });
    expect(italicBtn).toHaveFocus();
    fireEvent.keyDown(toolbar, { key: 'End' });
    expect(clearBtn).toHaveFocus();
    fireEvent.keyDown(toolbar, { key: 'Home' });
    expect(boldBtn).toHaveFocus();

    // Clear formatting strips all marks and resets alignment to plain text
    fireEvent.click(clearBtn);
    expect(onChange.mock.calls.at(-1)![0]).toBe('Ocean energy waves');
    expect(boldBtn).toHaveFocus();

    // Escape dismisses the floating toolbar and restores focus to editor
    fireEvent.keyDown(toolbar, { key: 'Escape' });
    expect(screen.queryByRole('toolbar', { name: 'Text formatting' })).toBeNull();
  });

  it('clears mixed marks from a selection spanning multiple aligned paragraphs', async () => {
    let editor: Editor | null = null;
    const onChange = vi.fn();
    render(
      <InlineTemplateEditor
        value={'<p>plain <strong>bold</strong></p>\n<p data-align="right">second</p>'}
        singleLine={false}
        onChange={onChange}
        onEditorReady={(instance) => { editor = instance; }}
      />,
    );
    await waitFor(() => expect(editor).not.toBeNull());
    const textbox = screen.getByRole('textbox');
    act(() => {
      textbox.focus();
      editor!.commands.setTextSelection({ from: 1, to: 11 });
    });
    const clear = screen.getByRole('button', { name: 'Clear formatting' });
    expect(clear).not.toHaveAttribute('aria-disabled');
    fireEvent.click(clear);
    expect(onChange).toHaveBeenLastCalledWith('<p>plain bold</p>\n<p data-align="right">second</p>', { reason: 'edit' });

    act(() => { editor!.commands.selectAll(); });
    fireEvent.click(screen.getByRole('button', { name: 'Align center' }));
    expect(onChange).toHaveBeenLastCalledWith(
      '<p data-align="center">plain bold</p>\n<p data-align="center">second</p>', { reason: 'edit' },
    );
  });

  it('keeps paragraph alignment when Make blank replaces the opening text of an aligned line', async () => {
    let editor: Editor | null = null;
    const onChange = vi.fn();
    const onCreateBlank = vi.fn(() => ({ interactionId: 'i-new' }));
    render(
      <InlineTemplateEditor
        value={'<p>First</p>\n<p data-align="right"><em>Selected</em> text</p>'}
        singleLine={false}
        onChange={onChange}
        onCreateBlank={onCreateBlank}
        onEditorReady={(instance) => { editor = instance; }}
      />,
    );
    await waitFor(() => expect(editor).not.toBeNull());
    const textbox = screen.getByRole('textbox');
    act(() => {
      textbox.focus();
      editor!.commands.selectAll();
    });
    expect(screen.queryByRole('button', { name: 'Make blank' })).not.toBeInTheDocument();
    act(() => { editor!.commands.setTextSelection({ from: 8, to: 16 }); });
    const toolbar = screen.getByRole('toolbar', { name: 'Text formatting' });
    fireEvent.keyDown(textbox, { key: 'Tab' });
    expect(toolbar).toContainElement(document.activeElement as HTMLElement);
    fireEvent.keyDown(toolbar, { key: 'Tab', shiftKey: true });
    expect(textbox).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Make blank' }));
    expect(onCreateBlank).toHaveBeenCalledWith('Selected');
    expect(onChange).toHaveBeenLastCalledWith(
      '<p>First</p>\n<p data-align="right">{{i-new}} text</p>', { reason: 'create-blank' },
    );
  });
});
