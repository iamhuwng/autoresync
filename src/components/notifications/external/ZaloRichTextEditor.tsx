import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import {
  AUTHORIZED_PLACEHOLDERS,
  ZALO_COLOR_OPTIONS,
  ZALO_FONT_SIZE_OPTIONS,
  ZALO_INDENT_STYLE_CODES,
  applyInlineStyleToRange,
  applyLineStyleToRange,
  getZaloColorHex,
  getZaloFontSizePx,
  insertTextAtOffset,
  inspectFormattingAtRange,
  isZaloColorCode,
  isZaloFontSizeCode,
  isZaloIndentStyleCode,
  isZaloListStyleCode,
  normalizeInlineZaloStyles,
  parseZaloRichMarkup,
  serializeZaloRichLines,
  type ActiveSelectionFormatting,
  type ZaloColorCode,
  type ZaloFontSizeCode,
  type ZaloIndentStyleCode,
  type ZaloListStyleCode,
  type ZaloRichLine,
  type ZaloRichSpan,
  type ZaloStyleCode,
} from '@/services/externalNotifications';

export interface ZaloRichTextEditorProps {
  readonly value: string;
  readonly isCustomized: boolean;
  readonly hideResetButton?: boolean;
  readonly onChange: (nextMarkup: string) => void;
  readonly onReset: () => void;
}

const DEFAULT_FORMATTING: ActiveSelectionFormatting = {
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  fontSize: 'f_15',
  color: 'c_050a19',
  indentLevel: 0,
};

type EditorRange = { start: number; end: number };
type EditorSnapshot = { markup: string; range: EditorRange };
const HISTORY_LIMIT = 50;

function applyStylesToSpanEl(spanEl: HTMLSpanElement, styles: readonly ZaloStyleCode[]) {
  spanEl.dataset.zst = styles.join(',');
  const decorations: string[] = [];
  for (const code of styles) {
    if (code === 'b') spanEl.style.fontWeight = '700';
    else if (code === 'i') spanEl.style.fontStyle = 'italic';
    else if (code === 'u') decorations.push('underline');
    else if (code === 's') decorations.push('line-through');
    else if (isZaloFontSizeCode(code)) {
      const px = getZaloFontSizePx(code);
      if (px) spanEl.style.fontSize = `${px}px`;
    } else if (isZaloColorCode(code)) {
      const hex = getZaloColorHex(code);
      if (hex) spanEl.style.color = hex;
    }
  }
  if (decorations.length > 0) {
    spanEl.style.textDecoration = decorations.join(' ');
  }
}

function renderLinesIntoElement(root: HTMLDivElement, lines: readonly ZaloRichLine[]) {
  const fragment = document.createDocumentFragment();
  const safeLines = lines.length > 0 ? lines : [{ spans: [] }];

  for (const line of safeLines) {
    const lineEl = document.createElement('div');
    lineEl.className = 'zalo-rt-line';
    if (line.listStyle) lineEl.dataset.list = line.listStyle;
    if (line.indent) {
      lineEl.dataset.indent = line.indent;
      const level = ZALO_INDENT_STYLE_CODES.indexOf(line.indent) + 1;
      if (level > 0) lineEl.style.paddingInlineStart = `${level * 1.1}rem`;
    }

    if (line.spans.length === 0) {
      lineEl.appendChild(document.createElement('br'));
    } else {
      for (const span of line.spans) {
        if (span.styles.length === 0) {
          lineEl.appendChild(document.createTextNode(span.text));
        } else {
          const spanEl = document.createElement('span');
          applyStylesToSpanEl(spanEl, span.styles);
          spanEl.textContent = span.text;
          lineEl.appendChild(spanEl);
        }
      }
    }
    fragment.appendChild(lineEl);
  }

  root.replaceChildren(fragment);
}

function extractElementInlineStyles(el: HTMLElement): ZaloStyleCode[] {
  const collected: string[] = [];
  if (el.dataset.zst) {
    collected.push(...el.dataset.zst.split(','));
  }
  const tag = el.tagName;
  if (tag === 'B' || tag === 'STRONG') collected.push('b');
  if (tag === 'I' || tag === 'EM') collected.push('i');
  if (tag === 'U') collected.push('u');
  if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') collected.push('s');
  return normalizeInlineZaloStyles(collected);
}

function editorText(text: string): string {
  return text.replace(/\u200B/g, '').replace(/\r\n?/g, '\n');
}

function getPlaceholderBreak(block: HTMLElement): HTMLElement | undefined {
  if (editorText(block.textContent ?? '')) return undefined;
  const breaks = block.querySelectorAll('br');
  return breaks.length === 1 ? breaks[0] : undefined;
}

// Read selection offsets with the same line breaks and text normalization as the markup.
function readLinesFromElement(root: HTMLDivElement, selection: Range | null) {
  const lines: ZaloRichLine[] = [];
  const range: EditorRange = { start: 0, end: 0 };
  let offset = 0;
  let spans: ZaloRichSpan[] = [];
  let listStyle: ZaloListStyleCode | undefined;
  let indent: ZaloIndentStyleCode | undefined;
  let placeholderBreak: HTMLElement | undefined;
  let inLooseLine = false;

  function startLine() {
    if (lines.length > 0) offset += 1;
    spans = [];
    lines.push({ listStyle, indent, spans });
  }

  function recordBoundary(node: Node, index: number) {
    if (selection?.startContainer === node && selection.startOffset === index) range.start = offset;
    if (selection?.endContainer === node && selection.endOffset === index) range.end = offset;
  }

  function visit(node: Node, inherited: readonly ZaloStyleCode[]) {
    if (node.nodeType === Node.TEXT_NODE) {
      const rawText = node.textContent ?? '';
      if (selection?.startContainer === node) {
        range.start = offset + editorText(rawText.slice(0, selection.startOffset)).length;
      }
      if (selection?.endContainer === node) {
        range.end = offset + editorText(rawText.slice(0, selection.endOffset)).length;
      }
      const text = editorText(rawText);
      if (text) spans.push({ text, styles: inherited });
      offset += text.length;
      return;
    }
    recordBoundary(node, 0);
    if (!(node instanceof HTMLElement)) return;
    if (node.tagName === 'BR') {
      if (node !== placeholderBreak) startLine();
      return;
    }
    const styles = normalizeInlineZaloStyles([...inherited, ...extractElementInlineStyles(node)]);
    for (const [index, child] of Array.from(node.childNodes).entries()) {
      visit(child, styles);
      recordBoundary(node, index + 1);
    }
  }

  for (const [index, child] of Array.from(root.childNodes).entries()) {
    const isBlock = child instanceof HTMLElement && ['DIV', 'P', 'LI'].includes(child.tagName);
    if (isBlock) {
      const { list, indent: rawIndent } = child.dataset;
      listStyle = list && isZaloListStyleCode(list) ? list : undefined;
      indent = rawIndent && isZaloIndentStyleCode(rawIndent) ? rawIndent : undefined;
      placeholderBreak = getPlaceholderBreak(child);
      startLine();
    } else if (!inLooseLine) {
      listStyle = undefined;
      indent = undefined;
      placeholderBreak = getPlaceholderBreak(root);
      startLine();
    }
    inLooseLine = !isBlock;
    recordBoundary(root, index);
    visit(child, []);
  }
  recordBoundary(root, root.childNodes.length);
  return { lines, range };
}

function resolvePointAtOffset(
  root: HTMLDivElement,
  offset: number,
): { node: Node; offset: number } | null {
  let remaining = Math.max(0, offset);
  const lineNodes = Array.from(root.childNodes);
  if (lineNodes.length === 0) return { node: root, offset: 0 };

  for (let i = 0; i < lineNodes.length; i += 1) {
    const lineNode = lineNodes[i];
    const walker = document.createTreeWalker(lineNode, NodeFilter.SHOW_TEXT);
    let current = walker.nextNode();
    let lastText: Node | null = null;

    while (current) {
      const len = (current.textContent ?? '').length;
      if (remaining <= len) {
        return { node: current, offset: remaining };
      }
      remaining -= len;
      lastText = current;
      current = walker.nextNode();
    }

    if (remaining === 0) {
      if (lastText) return { node: lastText, offset: (lastText.textContent ?? '').length };
      return { node: lineNode, offset: 0 };
    }
    if (i < lineNodes.length - 1) {
      remaining -= 1; // newline between lines
    } else if (lastText) {
      return { node: lastText, offset: (lastText.textContent ?? '').length };
    } else {
      return { node: lineNode, offset: 0 };
    }
  }
  return { node: root, offset: root.childNodes.length };
}

function getEditorSelection(root: HTMLDivElement): Range | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
    return null;
  }
  return range;
}

function readSelectionInEditor(root: HTMLDivElement): EditorRange | null {
  const selection = getEditorSelection(root);
  return selection ? readLinesFromElement(root, selection).range : null;
}

function restoreSelectionInEditor(root: HTMLDivElement, start: number, end: number) {
  const selection = window.getSelection();
  if (!selection) return;
  const startPoint = resolvePointAtOffset(root, start);
  const endPoint = resolvePointAtOffset(root, end);
  if (!startPoint || !endPoint) return;

  const range = document.createRange();
  range.setStart(startPoint.node, startPoint.offset);
  range.setEnd(endPoint.node, endPoint.offset);
  selection.removeAllRanges();
  selection.addRange(range);
}

export function ZaloRichTextEditor({
  value,
  isCustomized,
  hideResetButton = false,
  onChange,
  onReset,
}: ZaloRichTextEditorProps) {
  const labelId = useId();
  const fontSizeId = useId();
  const editorRef = useRef<HTMLDivElement>(null);
  const lastSerializedRef = useRef<string | null>(null);
  const selectionRef = useRef<EditorRange>({ start: 0, end: 0 });
  const beforeInputRangeRef = useRef<EditorRange | null>(null);
  const history = useRef<{ undo: EditorSnapshot[]; redo: EditorSnapshot[] }>({ undo: [], redo: [] });
  const [activeFormat, setActiveFormat] = useState<ActiveSelectionFormatting>(DEFAULT_FORMATTING);

  const refreshActiveFormat = useCallback(
    (markup: string, range: EditorRange) => {
      setActiveFormat(inspectFormattingAtRange(markup, range.start, range.end));
    },
    [],
  );

  // External template changes start a new editing history.
  useEffect(() => {
    const root = editorRef.current;
    if (!root) return;
    if (lastSerializedRef.current !== value) {
      renderLinesIntoElement(root, parseZaloRichMarkup(value));
      lastSerializedRef.current = value;
      history.current = { undo: [], redo: [] };
    }
    refreshActiveFormat(value, selectionRef.current);
  }, [value, refreshActiveFormat]);

  useEffect(() => {
    const root = editorRef.current;
    if (!root) return;
    // Native beforeinput also runs for deletion and line breaks.
    const captureBeforeInput = () => {
      beforeInputRangeRef.current = readSelectionInEditor(root);
    };
    root.addEventListener('beforeinput', captureBeforeInput);
    return () => root.removeEventListener('beforeinput', captureBeforeInput);
  }, []);

  const captureSelection = useCallback(() => {
    const root = editorRef.current;
    if (!root) return;
    const range = readSelectionInEditor(root);
    if (range) {
      selectionRef.current = range;
      refreshActiveFormat(value, range);
    }
  }, [value, refreshActiveFormat]);

  const rememberChange = (markup: string, range: EditorRange) => {
    const { undo, redo } = history.current;
    undo.push({ markup, range });
    if (undo.length > HISTORY_LIMIT) undo.shift();
    redo.length = 0;
  };

  const restoreSnapshot = ({ markup, range }: EditorSnapshot) => {
    const root = editorRef.current;
    if (!root) return;
    renderLinesIntoElement(root, parseZaloRichMarkup(markup));
    lastSerializedRef.current = markup;
    selectionRef.current = range;
    root.focus({ preventScroll: true });
    restoreSelectionInEditor(root, range.start, range.end);
    onChange(markup);
    refreshActiveFormat(markup, range);
  };

  const getCurrentRange = () => {
    const root = editorRef.current;
    const live = root ? readSelectionInEditor(root) : null;
    if (live) {
      selectionRef.current = live;
      return live;
    }
    return selectionRef.current;
  };

  const commitRichChange = (markup: string, previousRange: EditorRange, range = previousRange) => {
    if (markup === value) return;
    rememberChange(value, previousRange);
    restoreSnapshot({ markup, range });
  };

  const moveHistory = (redo: boolean) => {
    const source = redo ? history.current.redo : history.current.undo;
    const destination = redo ? history.current.undo : history.current.redo;
    const snapshot = source.pop();
    if (!snapshot) return;
    destination.push({ markup: value, range: getCurrentRange() });
    restoreSnapshot(snapshot);
  };

  const handleInlineOp = (
    op: Parameters<typeof applyInlineStyleToRange>[3],
  ) => {
    const range = getCurrentRange();
    const next = applyInlineStyleToRange(value, range.start, range.end, op);
    commitRichChange(next, range);
  };

  const handleLineOp = (op: Parameters<typeof applyLineStyleToRange>[3]) => {
    const range = getCurrentRange();
    const next = applyLineStyleToRange(value, range.start, range.end, op);
    commitRichChange(next, range);
  };

  const handleInsertPlaceholder = (placeholder: string) => {
    const range = getCurrentRange();
    const token = `{{${placeholder}}}`;
    const result = insertTextAtOffset(value, range.start, range.end, token);
    commitRichChange(result.markup, range, { start: result.caretOffset, end: result.caretOffset });
  };

  const handleInput = () => {
    const root = editorRef.current;
    if (!root) return;
    const selection = getEditorSelection(root);
    const { lines, range } = readLinesFromElement(root, selection);
    const next = serializeZaloRichLines(lines);
    const previousMarkup = lastSerializedRef.current ?? value;
    if (next !== previousMarkup) {
      rememberChange(previousMarkup, beforeInputRangeRef.current ?? selectionRef.current);
    }
    beforeInputRangeRef.current = null;
    lastSerializedRef.current = next;
    if (selection) selectionRef.current = range;
    onChange(next);
    refreshActiveFormat(next, selectionRef.current);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.altKey) return;
    if (event.ctrlKey || event.metaKey) {
      const key = event.key.toLowerCase();
      if (key === 'z' || (key === 'y' && event.ctrlKey)) {
        event.preventDefault();
        moveHistory(key === 'y' || event.shiftKey);
      } else if (key === 'b') {
        event.preventDefault();
        handleInlineOp({ kind: 'toggle', code: 'b' });
      } else if (key === 'i') {
        event.preventDefault();
        handleInlineOp({ kind: 'toggle', code: 'i' });
      } else if (key === 'u') {
        event.preventDefault();
        handleInlineOp({ kind: 'toggle', code: 'u' });
      }
    }
  };

  const preventFocusLoss = (event: React.MouseEvent) => {
    event.preventDefault();
  };

  return (
    <div className="zalo-rt-editor" data-testid="zalo-rich-editor">
      <div className="zalo-rt-toolbar" role="toolbar" aria-label="Zalo message formatting">
        <div className="zalo-rt-toolbar__group">
          <button
            type="button"
            className={`zalo-rt-tool-btn${activeFormat.bold ? ' is-active' : ''}`}
            aria-label="Bold"
            aria-pressed={activeFormat.bold}
            title="Bold (Ctrl+B)"
            onMouseDown={preventFocusLoss}
            onClick={() => handleInlineOp({ kind: 'toggle', code: 'b' })}
          >
            <strong>B</strong>
          </button>
          <button
            type="button"
            className={`zalo-rt-tool-btn${activeFormat.italic ? ' is-active' : ''}`}
            aria-label="Italic"
            aria-pressed={activeFormat.italic}
            title="Italic (Ctrl+I)"
            onMouseDown={preventFocusLoss}
            onClick={() => handleInlineOp({ kind: 'toggle', code: 'i' })}
          >
            <em>I</em>
          </button>
          <button
            type="button"
            className={`zalo-rt-tool-btn${activeFormat.underline ? ' is-active' : ''}`}
            aria-label="Underline"
            aria-pressed={activeFormat.underline}
            title="Underline (Ctrl+U)"
            onMouseDown={preventFocusLoss}
            onClick={() => handleInlineOp({ kind: 'toggle', code: 'u' })}
          >
            <span style={{ textDecoration: 'underline' }}>U</span>
          </button>
          <button
            type="button"
            className={`zalo-rt-tool-btn${activeFormat.strike ? ' is-active' : ''}`}
            aria-label="Strikethrough"
            aria-pressed={activeFormat.strike}
            title="Strikethrough"
            onMouseDown={preventFocusLoss}
            onClick={() => handleInlineOp({ kind: 'toggle', code: 's' })}
          >
            <span style={{ textDecoration: 'line-through' }}>S</span>
          </button>
        </div>

        <span className="zalo-rt-toolbar__sep" aria-hidden="true" />

        <div className="zalo-rt-toolbar__group">
          <label htmlFor={fontSizeId} className="hw-sr-only">
            Font size
          </label>
          <select
            id={fontSizeId}
            className="zalo-rt-size-select"
            aria-label="Font size"
            value={activeFormat.fontSize}
            onChange={(event) => {
              const code = event.currentTarget.value as ZaloFontSizeCode;
              handleInlineOp({ kind: 'fontSize', code });
            }}
          >
            {ZALO_FONT_SIZE_OPTIONS.map((option) => (
              <option key={option.code} value={option.code}>
                {option.shortLabel} ({option.px}px)
              </option>
            ))}
          </select>
        </div>

        <span className="zalo-rt-toolbar__sep" aria-hidden="true" />

        <div className="zalo-rt-toolbar__group" role="group" aria-label="Text color">
          {ZALO_COLOR_OPTIONS.map((color) => {
            const active = activeFormat.color === color.code;
            return (
              <button
                key={color.code}
                type="button"
                className={`zalo-rt-color-btn${active ? ' is-active' : ''}`}
                aria-label={`Color: ${color.label}`}
                aria-pressed={active}
                title={`Zalo color: ${color.label}`}
                onMouseDown={preventFocusLoss}
                onClick={() => handleInlineOp({ kind: 'color', code: color.code as ZaloColorCode })}
              >
                <span
                  className="zalo-rt-color-swatch"
                  style={{ backgroundColor: color.hex }}
                  aria-hidden="true"
                />
              </button>
            );
          })}
        </div>

        <span className="zalo-rt-toolbar__sep" aria-hidden="true" />

        <div className="zalo-rt-toolbar__group">
          <button
            type="button"
            className={`zalo-rt-tool-btn${activeFormat.listStyle === 'lst_1' ? ' is-active' : ''}`}
            aria-label="Bullet list"
            aria-pressed={activeFormat.listStyle === 'lst_1'}
            title="Bullet list"
            onMouseDown={preventFocusLoss}
            onClick={() => handleLineOp({ kind: 'toggleList', code: 'lst_1' })}
          >
            •≡
          </button>
          <button
            type="button"
            className={`zalo-rt-tool-btn${activeFormat.listStyle === 'lst_2' ? ' is-active' : ''}`}
            aria-label="Numbered list"
            aria-pressed={activeFormat.listStyle === 'lst_2'}
            title="Numbered list"
            onMouseDown={preventFocusLoss}
            onClick={() => handleLineOp({ kind: 'toggleList', code: 'lst_2' })}
          >
            1.
          </button>
          <button
            type="button"
            className="zalo-rt-tool-btn"
            aria-label="Decrease indent"
            title="Decrease indent"
            disabled={activeFormat.indentLevel <= 0}
            onMouseDown={preventFocusLoss}
            onClick={() => handleLineOp({ kind: 'indent', delta: -1 })}
          >
            ⇤
          </button>
          <button
            type="button"
            className="zalo-rt-tool-btn"
            aria-label="Increase indent"
            title="Increase indent"
            disabled={activeFormat.indentLevel >= 5}
            onMouseDown={preventFocusLoss}
            onClick={() => handleLineOp({ kind: 'indent', delta: 1 })}
          >
            ⇥
          </button>
          <button
            type="button"
            className="zalo-rt-tool-btn"
            aria-label="Clear formatting"
            title="Clear formatting"
            onMouseDown={preventFocusLoss}
            onClick={() => handleInlineOp({ kind: 'clear' })}
          >
            Tx
          </button>
        </div>
      </div>

      <span id={labelId} className="hw-sr-only">
        Notification template
      </span>
      <div
        ref={editorRef}
        className="zalo-rt-canvas"
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-labelledby={labelId}
        data-testid="zalo-rich-editor-input"
        onInput={handleInput}
        onKeyDown={handleKeyDown}
        onKeyUp={captureSelection}
        onMouseUp={captureSelection}
        onSelect={captureSelection}
        onPaste={(event) => {
          event.preventDefault();
          const pasted = event.clipboardData.getData('text/plain');
          if (!pasted) return;
          const range = getCurrentRange();
          const result = insertTextAtOffset(value, range.start, range.end, pasted);
          commitRichChange(result.markup, range, { start: result.caretOffset, end: result.caretOffset });
        }}
      />

      <div className="ext-notif-template-toolbar">
        <div className="ext-notif-placeholder-list" role="group" aria-label="Insert template value">
          {AUTHORIZED_PLACEHOLDERS.map((placeholder) => (
            <button
              key={placeholder}
              type="button"
              className="ext-notif-chip"
              onMouseDown={preventFocusLoss}
              onClick={() => handleInsertPlaceholder(placeholder)}
            >
              + {`{{${placeholder}}}`}
            </button>
          ))}
        </div>
        {isCustomized && !hideResetButton ? (
          <button
            type="button"
            className="hw-sd-muted-action"
            onClick={() => {
              history.current = { undo: [], redo: [] };
              onReset();
            }}
          >
            Reset default
          </button>
        ) : null}
      </div>
    </div>
  );
}
