import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AllSelection, TextSelection } from '@tiptap/pm/state';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import { BlankPillProvider, useBlankPillContext } from './BlankPillContext';
import { FloatingFormatToolbar } from './FloatingFormatToolbar';
import {
  buildMultilinePasteSlice,
  createInlineTemplateExtensions,
  escapePlainTextToClipboardHtml,
  parseTemplateToJsonContent,
  sanitizeCopiedSlice,
  serializePmDocToTemplate,
  serializeSliceToClipboardText,
} from './inlineTemplateSchema';
import { sanitizeTemplatePlainText } from './reconcileTemplateEdit';
import './primitives.css';

export interface InlineTemplateChangeMeta {
  readonly reason: 'edit' | 'create-blank';
}

/**
 * Imperative handle for cursor-aware blank insertion from outside the editor
 * (e.g. a toolbar or per-row "+ Blank" button that must not steal focus/selection).
 */
export interface InlineTemplateEditorHandle {
  readonly focus: () => void;
  /**
   * Inserts a blank at the current selection: replaces a non-blank text
   * selection (seeding the answer key) or inserts at the collapsed cursor.
   * Returns `false` when disabled, destroyed, or `onCreateBlank` is missing/returns null.
   */
  readonly insertBlankAtCursor: () => boolean;
  /**
   * Returns true while focus is in this editor or has stayed on its matching blank triggers.
   */
  readonly hasActiveCursor: () => boolean;
}

export interface InlineTemplateEditorProps {
  readonly value: string;
  readonly onChange: (nextTemplate: string, meta?: InlineTemplateChangeMeta) => void;
  readonly onCreateBlank?: (seedAnswer?: string) => { readonly interactionId: string } | null;
  readonly onEnter?: () => void;
  /** Optional guard returning false to block deleting a specific blank node before Tiptap mutates. */
  readonly canDeleteBlank?: (interactionId: string) => boolean;
  /** Invoked when `canDeleteBlank` blocks a destructive edit. */
  readonly onDeleteBlocked?: (interactionId: string) => void;
  readonly singleLine?: boolean;
  readonly placeholder?: string;
  readonly ariaLabel?: string;
  readonly disabled?: boolean;
  readonly knownInteractionIds?: ReadonlySet<string>;
  readonly className?: string;
  /** Optional hook for tests or parent focus management. */
  readonly onEditorReady?: (editor: Editor | null) => void;
  /** Invoked whenever this editor gains real DOM focus. */
  readonly onFocus?: () => void;
  /** Optional hook exposing an imperative cursor-aware blank-insertion handle. */
  readonly onHandleReady?: (handle: InlineTemplateEditorHandle | null) => void;
  /**
   * Scope token matched against `data-lisv2-blank-trigger` on blur's `relatedTarget`
   * so direct focus moves to the owning "+ Blank" button keep the live cursor/selection.
   */
  readonly blankTriggerScope?: string;
}

/**
 * Returns the trimmed text of a selection that can seed a new blank, or `''`
 * when the range is whitespace-only or already contains a blank node.
 */
function readSeedableSelectionText(doc: Editor['state']['doc'], from: number, to: number): string {
  // AllSelection starts and ends at document boundaries. A single-paragraph
  // selection can still seed a blank once resolved inside that paragraph.
  from = Math.max(1, from);
  to = Math.min(doc.content.size - 1, to);
  const start = doc.resolve(from);
  if (!start.parent.isTextblock || !start.sameParent(doc.resolve(to))) return '';
  let containsBlank = false;
  doc.nodesBetween(from, to, (node) => {
    if (node.type.name === 'blank') containsBlank = true;
  });
  return containsBlank ? '' : doc.textBetween(from, to, ' ').trim();
}

function insertInlineBlank(editor: Editor, from: number, to: number, interactionId: string): void {
  editor.chain().focus().command(({ tr }) => {
    const blank = editor.schema.nodes.blank!.create({ interactionId });
    // Replace the exact inline range. insertContentAt can expand a range at the
    // start of a paragraph and rebuild that paragraph with default alignment.
    tr.replaceWith(from, to, blank);
    tr.setSelection(TextSelection.create(tr.doc, from + blank.nodeSize));
    return true;
  }).run();
}

/**
 * Reads the instantaneous DOM selection when the editor has focus so fast keyboard
 * shortcuts (`Home` -> `Right` -> `Ctrl+Shift+B`) never lag behind ProseMirror's 20ms
 * DOMObserver selection flush timer.
 */
function readLiveEditorSelection(view: Editor['view']): { readonly from: number; readonly to: number; readonly empty: boolean } {
  const maxInlinePos = Math.max(1, view.state.doc.content.size - 1);
  const clamp = (pos: number) => Math.max(1, Math.min(pos, maxInlinePos));
  const fallbackFrom = clamp(view.state.selection.from);
  const fallbackTo = clamp(view.state.selection.to);
  const fallback = { from: fallbackFrom, to: fallbackTo, empty: fallbackFrom === fallbackTo };
  if (!view.hasFocus()) {
    return fallback;
  }
  const domSel = view.dom.ownerDocument.getSelection?.();
  if (
    !domSel
    || domSel.rangeCount === 0
    || !domSel.anchorNode
    || !domSel.focusNode
    || !view.dom.contains(domSel.anchorNode)
    || !view.dom.contains(domSel.focusNode)
    || (
      domSel.anchorNode === view.dom
      && domSel.focusNode === view.dom
      && domSel.anchorOffset === 0
      && domSel.focusOffset === 0
      && fallback.from > 1
    )
  ) {
    return fallback;
  }
  try {
    const anchorPos = view.posAtDOM(domSel.anchorNode, domSel.anchorOffset);
    const focusPos = view.posAtDOM(domSel.focusNode, domSel.focusOffset);
    const from = clamp(Math.min(anchorPos, focusPos));
    const to = clamp(Math.max(anchorPos, focusPos));
    return { from, to, empty: from === to };
  } catch {
    return fallback;
  }
}

export const InlineTemplateEditor: React.FC<InlineTemplateEditorProps> = ({
  value,
  onChange,
  onCreateBlank,
  onEnter,
  canDeleteBlank,
  onDeleteBlocked,
  singleLine = true,
  placeholder = 'Type text or ___ to insert a blank',
  ariaLabel = 'Template editor',
  disabled = false,
  knownInteractionIds,
  className,
  onEditorReady,
  onFocus,
  onHandleReady,
  blankTriggerScope,
}) => {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const onCreateBlankRef = useRef(onCreateBlank);
  onCreateBlankRef.current = onCreateBlank;

  const onEnterRef = useRef(onEnter);
  onEnterRef.current = onEnter;

  const onFocusRef = useRef(onFocus);
  onFocusRef.current = onFocus;

  const onHandleReadyRef = useRef(onHandleReady);
  onHandleReadyRef.current = onHandleReady;
  const hasHandleListener = Boolean(onHandleReady);

  const blankTriggerScopeRef = useRef(blankTriggerScope);
  blankTriggerScopeRef.current = blankTriggerScope;

  const blankTriggerBlurRef = useRef<AbortController | null>(null);

  const canDeleteBlankRef = useRef(canDeleteBlank);
  canDeleteBlankRef.current = canDeleteBlank;

  const onDeleteBlockedRef = useRef(onDeleteBlocked);
  onDeleteBlockedRef.current = onDeleteBlocked;

  const knownIdsRef = useRef(knownInteractionIds);
  knownIdsRef.current = knownInteractionIds;

  const latestValueRef = useRef(value);
  latestValueRef.current = value;

  const lastEmittedTemplateRef = useRef<string>(value);
  const isSyncingExternalRef = useRef(false);
  const isComposingRef = useRef(false);
  const compositionFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingExternalValueRef = useRef<string | null>(null);
  const pendingChangeReasonRef = useRef<'edit' | 'create-blank'>('edit');
  const insertBlankAtCursorRef = useRef<() => boolean>(() => false);
  const applyExternalValueRef = useRef<(nextValue: string) => void>(() => {});

  const toolbarScopeId = useId();
  const [selectedText, setSelectedText] = useState('');
  const [hasTextSelection, setHasTextSelection] = useState(false);
  const [formatTick, setFormatTick] = useState(0);
  const toolbarVisibleRef = useRef(false);
  toolbarVisibleRef.current = !disabled && hasTextSelection;

  const dismissFormattingToolbar = useCallback(() => {
    setHasTextSelection(false);
    setSelectedText('');
  }, []);

  const isMatchingBlankTrigger = useCallback((el: EventTarget | null): el is HTMLElement => {
    if (!(el instanceof HTMLElement)) return false;
    const triggerScope = el.getAttribute('data-lisv2-blank-trigger');
    return (
      triggerScope !== null
      && (!blankTriggerScopeRef.current || triggerScope === blankTriggerScopeRef.current)
    );
  }, []);

  const isMatchingFormatControl = useCallback(
    (el: EventTarget | null): el is HTMLElement => {
      if (!(el instanceof HTMLElement)) return false;
      return el.getAttribute('data-lisv2-format-control') === toolbarScopeId;
    },
    [toolbarScopeId],
  );

  const isMatchingOwnedControl = useCallback(
    (el: EventTarget | null): el is HTMLElement =>
      isMatchingBlankTrigger(el) || isMatchingFormatControl(el),
    [isMatchingBlankTrigger, isMatchingFormatControl],
  );

  const markCreateBlankReason = useCallback(() => {
    pendingChangeReasonRef.current = 'create-blank';
  }, []);

  const extensions = useMemo(
    () =>
      createInlineTemplateExtensions(
        {
          singleLine,
          onCreateBlankRef,
          onEnterRef,
          markCreateBlankReason,
          insertBlankAtCursorRef,
          isSyncingExternalRef,
          canDeleteBlankRef,
          onDeleteBlockedRef,
        },
        placeholder,
      ),
    [singleLine, placeholder, markCreateBlankReason],
  );

  const initialContent = useMemo(
    () => parseTemplateToJsonContent(latestValueRef.current, singleLine, knownIdsRef.current),
    // Recreate initial document whenever useEditor recreates the editor instance.
    [singleLine, placeholder],
  );

  const editor = useEditor(
    {
      extensions,
      content: initialContent,
      editable: !disabled,
      editorProps: {
        attributes: {
          role: 'textbox',
          'aria-label': ariaLabel,
          'aria-multiline': singleLine ? 'false' : 'true',
          ...(disabled ? { 'aria-disabled': 'true' } : {}),
          'data-lisv2-studio-undo-owner': 'true',
          class: `lisv2-inline-tpl-content${singleLine ? ' is-single-line' : ' is-multiline'}`,
        },
        handlePaste: (view, event) => {
          const raw = event.clipboardData?.getData('text/plain') ?? '';
          if (raw.length === 0) {
            // Ignore HTML-only/empty plain-text pastes without deleting active selection.
            return true;
          }
          const safeText = sanitizeTemplatePlainText(raw);
          if (singleLine) {
            const flattened = safeText.replace(/\r?\n+/g, ' ');
            view.dispatch(view.state.tr.insertText(flattened));
            return true;
          }
          if (/\r?\n/.test(safeText)) {
            const slice = buildMultilinePasteSlice(safeText, view.state.schema);
            view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView());
            return true;
          }
          view.dispatch(view.state.tr.insertText(safeText));
          return true;
        },
        handleDrop: (view, event, slice, moved) => {
          // Allow in-editor drag-move of existing blank pills without converting to ___.
          if (moved) return false;
          const sanitized = sanitizeCopiedSlice(slice, view.state.schema);
          let coords: { pos: number; inside: number } | null = null;
          try {
            coords = view.posAtCoords({ left: event.clientX, top: event.clientY });
          } catch {
            coords = null;
          }
          const insertPos = coords?.pos ?? view.state.selection.from;
          view.dispatch(view.state.tr.replaceRange(insertPos, insertPos, sanitized).scrollIntoView());
          return true;
        },
        clipboardTextSerializer: (slice) => serializeSliceToClipboardText(slice),
        handleKeyDown: (view, event) => {
          const { key } = event;
          if (key === 'Escape' && toolbarVisibleRef.current && !view.composing && !event.isComposing) {
            dismissFormattingToolbar();
            return true;
          }
          if (key === 'Tab' && toolbarVisibleRef.current && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) {
            // Blank pills are focusable descendants of the editor. Enter the
            // open toolbar before them so tabbing keeps the text selection.
            const toolbar = view.dom.ownerDocument.getElementById(toolbarScopeId);
            const button = toolbar?.querySelector<HTMLButtonElement>('button[tabindex="0"]')
              ?? toolbar?.querySelector<HTMLButtonElement>('button');
            if (button) {
              button.focus();
              return true;
            }
          }
          if (singleLine && key === 'Enter' && (event.isComposing || view.composing || isComposingRef.current)) {
            // Never split/insert a sibling row while confirming an IME composition candidate.
            return true;
          }
          const isHome = key === 'Home';
          if (
            !blankTriggerScopeRef.current || (!isHome && key !== 'ArrowRight' && key !== 'ArrowLeft')
            || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
            || event.isComposing || view.composing
          ) return false;

          const selection = view.dom.ownerDocument.getSelection();
          const focusNode = selection?.focusNode;
          if (!selection?.modify || !focusNode || !view.dom.contains(focusNode)) return false;

          if (!isHome) {
            // Leave selection collapse and navigation across blank nodes to ProseMirror.
            if (!selection.isCollapsed || focusNode.nodeType !== Node.TEXT_NODE) return false;
            const offset = selection.focusOffset;
            if (key === 'ArrowRight' ? offset === focusNode.textContent?.length : offset === 0) return false;
          }

          // Commit native caret moves before post-focus selection restoration can undo them.
          const direction = isHome ? 'backward' : key === 'ArrowRight' ? 'right' : 'left';
          selection.modify('move', direction, isHome ? 'lineboundary' : 'character');
          const { from } = readLiveEditorSelection(view);
          view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from)).scrollIntoView());
          return true;
        },
        handleDOMEvents: {
          copy: (view, event) => {
            if (!event.clipboardData) return false;
            const plain = serializeSliceToClipboardText(view.state.selection.content());
            event.clipboardData.setData('text/plain', plain);
            event.clipboardData.setData('text/html', escapePlainTextToClipboardHtml(plain));
            event.preventDefault();
            return true;
          },
          cut: (view, event) => {
            if (!event.clipboardData) return false;
            const plain = serializeSliceToClipboardText(view.state.selection.content());
            event.clipboardData.setData('text/plain', plain);
            event.clipboardData.setData('text/html', escapePlainTextToClipboardHtml(plain));
            event.preventDefault();
            if (view.editable && !view.state.selection.empty) {
              view.dispatch(view.state.tr.deleteSelection().scrollIntoView());
            }
            return true;
          },
          beforeinput: (_view, event) => {
            if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
              event.preventDefault();
              return true;
            }
            return false;
          },
          compositionstart: () => {
            isComposingRef.current = true;
            if (compositionFlushTimerRef.current !== null) {
              clearTimeout(compositionFlushTimerRef.current);
              compositionFlushTimerRef.current = null;
            }
            return false;
          },
          compositionend: (view) => {
            isComposingRef.current = false;
            let attempts = 0;
            const flushPending = () => {
              compositionFlushTimerRef.current = null;
              if (view.isDestroyed || isComposingRef.current) return;
              if (view.composing && attempts < 10) {
                attempts += 1;
                compositionFlushTimerRef.current = setTimeout(flushPending, 25);
                return;
              }
              const pending = pendingExternalValueRef.current;
              if (pending !== null) {
                pendingExternalValueRef.current = null;
                applyExternalValueRef.current(pending);
              }
            };
            queueMicrotask(flushPending);
            return false;
          },
        },
      },
      onFocus: () => {
        blankTriggerBlurRef.current?.abort();
        blankTriggerBlurRef.current = null;
        onFocusRef.current?.();
      },
      onBlur: ({ editor: activeEditor, event }) => {
        blankTriggerBlurRef.current?.abort();
        blankTriggerBlurRef.current = null;
        if (!isMatchingOwnedControl(event.relatedTarget)) {
          setSelectedText('');
          setHasTextSelection(false);
          return;
        }

        // Follow focus across matching controls, including the floating formatting toolbar and + Blank.
        const controller = new AbortController();
        blankTriggerBlurRef.current = controller;
        const options = { once: true, signal: controller.signal };
        const onTriggerBlur = ({ relatedTarget }: FocusEvent) => {
          if (isMatchingOwnedControl(relatedTarget)) {
            relatedTarget.addEventListener('blur', onTriggerBlur, options);
            return;
          }
          blankTriggerBlurRef.current = null;
          if (relatedTarget !== activeEditor.view.dom) {
            setSelectedText('');
            setHasTextSelection(false);
          }
        };
        event.relatedTarget.addEventListener('blur', onTriggerBlur, options);
      },
      onUpdate: ({ editor: activeEditor }) => {
        if (isSyncingExternalRef.current) return;
        if (pendingExternalValueRef.current !== null) {
          // External update (e.g. Undo or AI Import) superseded an in-flight IME composition;
          // suppress stale composition updates until compositionend applies the external value.
          return;
        }
        const serialized = serializePmDocToTemplate(activeEditor.state.doc);
        const reason = pendingChangeReasonRef.current;
        pendingChangeReasonRef.current = 'edit';
        lastEmittedTemplateRef.current = serialized;
        onChangeRef.current(serialized, { reason });
      },
      onTransaction: ({ editor: activeEditor, transaction }) => {
        // An explicit reselect after blur can set the same ProseMirror selection.
        const toolbarFocused = isMatchingOwnedControl(activeEditor.view.dom.ownerDocument.activeElement);
        if ((!activeEditor.isFocused && !toolbarFocused) || (!transaction.selectionSet && !transaction.docChanged)) {
          return;
        }
        const selection = activeEditor.state.selection;
        if (transaction.selectionSet && selection instanceof AllSelection) {
          // ProseMirror can skip writing an unchanged selection back to the browser.
          activeEditor.view.focus();
        }
        const { from, to, empty } = selection;
        const selectedPlain = empty ? '' : activeEditor.state.doc.textBetween(from, to, '');
        setHasTextSelection(!empty && selectedPlain.length > 0);
        setSelectedText(empty ? '' : readSeedableSelectionText(activeEditor.state.doc, from, to));
        setFormatTick((tick) => tick + 1);
      },
    },
    [singleLine, placeholder],
  );

  useEffect(() => {
    onEditorReady?.(editor ?? null);
    return () => {
      onEditorReady?.(null);
    };
  }, [editor, onEditorReady]);

  const applyExternalValue = useCallback(
    (nextValue: string) => {
      if (!editor || editor.isDestroyed) return;
      const { from, to } = editor.state.selection;
      const nextContent = parseTemplateToJsonContent(nextValue, singleLine, knownIdsRef.current);

      isSyncingExternalRef.current = true;
      try {
        editor.commands.setContent(nextContent, { emitUpdate: false });
        lastEmittedTemplateRef.current = nextValue;
        const maxPos = editor.state.doc.content.size;
        const safeFrom = Math.min(Math.max(1, from), Math.max(1, maxPos));
        const safeTo = Math.min(Math.max(1, to), Math.max(1, maxPos));
        if (maxPos >= 1) {
          editor.commands.setTextSelection({ from: safeFrom, to: safeTo });
        }
      } finally {
        isSyncingExternalRef.current = false;
      }
    },
    [editor, singleLine],
  );

  applyExternalValueRef.current = applyExternalValue;

  useEffect(() => {
    return () => {
      blankTriggerBlurRef.current?.abort();
      blankTriggerBlurRef.current = null;
      if (compositionFlushTimerRef.current !== null) {
        clearTimeout(compositionFlushTimerRef.current);
        compositionFlushTimerRef.current = null;
      }
    };
  }, []);

  // External Sync Guard: only call setContent when incoming value differs from last emitted
  // AND never while IME composition is active. Deferred to a microtask so Tiptap's
  // ReactNodeViewRenderer never triggers React's flushSync-during-lifecycle warning.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (editor.view.composing || isComposingRef.current) {
      if (value !== lastEmittedTemplateRef.current || pendingExternalValueRef.current !== null) {
        pendingExternalValueRef.current = value;
      }
      return;
    }
    if (value === lastEmittedTemplateRef.current && pendingExternalValueRef.current === null) {
      return;
    }
    pendingExternalValueRef.current = null;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled || editor.isDestroyed) return;
      if (editor.view.composing || isComposingRef.current) {
        pendingExternalValueRef.current = latestValueRef.current;
        return;
      }
      if (latestValueRef.current === lastEmittedTemplateRef.current) return;
      applyExternalValue(latestValueRef.current);
    });
    return () => {
      cancelled = true;
    };
  }, [value, editor, applyExternalValue]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (editor.isEditable !== !disabled) {
      editor.setEditable(!disabled, false);
    }
    if (disabled) {
      setSelectedText('');
      setHasTextSelection(false);
    }
  }, [editor, disabled]);

  // `useEditor` only re-applies options when its deps change, so keep accessible
  // name and aria-disabled in sync when the owning row/cell renumbers or locks.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const editorProps = editor.options.editorProps;
    const attributes = editorProps?.attributes;
    if (!attributes || typeof attributes === 'function') return;
    const nextDisabled = disabled ? 'true' : undefined;
    if (attributes['aria-label'] === ariaLabel && attributes['aria-disabled'] === nextDisabled) return;
    const nextAttributes = { ...attributes, 'aria-label': ariaLabel };
    if (nextDisabled) {
      nextAttributes['aria-disabled'] = nextDisabled;
    } else {
      delete nextAttributes['aria-disabled'];
    }
    editor.setOptions({
      editorProps: { ...editorProps, attributes: nextAttributes },
    });
  }, [editor, ariaLabel, disabled]);

  const makeBlankFromSelection = useCallback((): boolean => {
    if (!editor || editor.isDestroyed || disabled) return false;
    const creator = onCreateBlankRef.current;
    if (!creator) return false;

    const { from, to, empty } = readLiveEditorSelection(editor.view);
    if (empty) return false;

    const seed = readSeedableSelectionText(editor.state.doc, from, to);
    if (!seed) return false;

    const created = creator(seed);
    if (!created?.interactionId) return false;

    pendingChangeReasonRef.current = 'create-blank';
    insertInlineBlank(editor, from, to, created.interactionId);
    setSelectedText('');
    setHasTextSelection(false);
    return true;
  }, [editor, disabled]);

  const insertBlankAtCursor = useCallback((): boolean => {
    if (!editor || editor.isDestroyed || disabled) return false;
    const creator = onCreateBlankRef.current;
    if (!creator) return false;

    const { from, to, empty } = readLiveEditorSelection(editor.view);
    if (!empty && readSeedableSelectionText(editor.state.doc, from, to)) {
      return makeBlankFromSelection();
    }

    // Collapsed cursor, or a selection that cannot seed a blank (whitespace-only or
    // already containing a blank): insert a fresh blank after it without replacing content.
    const created = creator();
    if (!created?.interactionId) return false;

    const insertAt = empty ? from : to;
    pendingChangeReasonRef.current = 'create-blank';
    insertInlineBlank(editor, insertAt, insertAt, created.interactionId);
    setSelectedText('');
    setHasTextSelection(false);
    return true;
  }, [editor, disabled, makeBlankFromSelection]);

  insertBlankAtCursorRef.current = insertBlankAtCursor;

  // Publishes one stable handle per editor instance. The listener is read through a ref so
  // inline arrow props (the common per-row/per-cell wiring) do not re-register every render.
  useEffect(() => {
    if (!hasHandleListener || !editor || editor.isDestroyed) return;
    const handle: InlineTemplateEditorHandle = {
      focus: () => editor.commands.focus(),
      insertBlankAtCursor: () => insertBlankAtCursorRef.current(),
      hasActiveCursor: () => {
        if (editor.isDestroyed) return false;
        if (editor.isFocused) return true;
        if (!blankTriggerBlurRef.current) return false;
        return isMatchingBlankTrigger(editor.view.dom.ownerDocument.activeElement);
      },
    };
    onHandleReadyRef.current?.(handle);
    return () => {
      onHandleReadyRef.current?.(null);
    };
  }, [editor, hasHandleListener, isMatchingBlankTrigger]);

  const parentPillContext = useBlankPillContext();
  const effectivePillContext = useMemo(
    () => ({
      ...parentPillContext,
      disabled: Boolean(parentPillContext.disabled || disabled),
    }),
    [parentPillContext, disabled],
  );

  return (
    <div
      className={`lisv2-inline-tpl-shell${disabled ? ' is-disabled' : ''}${className ? ` ${className}` : ''}`}
    >
      <BlankPillProvider value={effectivePillContext}>
        <EditorContent editor={editor} />
      </BlankPillProvider>
      {!disabled && editor && (
        <FloatingFormatToolbar
          editor={editor}
          visible={hasTextSelection}
          formatTick={formatTick}
          toolbarScope={toolbarScopeId}
          blankTriggerScope={blankTriggerScope}
          canMakeBlank={Boolean(onCreateBlank && selectedText.length > 0)}
          onMakeBlank={onCreateBlank ? () => { makeBlankFromSelection(); } : undefined}
          onDismiss={dismissFormattingToolbar}
        />
      )}
    </div>
  );
};
