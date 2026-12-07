import React from 'react';
import {
  Extension,
  InputRule,
  Mark,
  Node,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type Editor,
  type JSONContent,
  type NodeViewProps,
} from '@tiptap/react';
import Placeholder from '@tiptap/extension-placeholder';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import {
  Fragment as PmFragment,
  Slice as PmSlice,
  type Mark as PmMark,
  type Node as PmNode,
  type Schema as PmSchema,
} from '@tiptap/pm/model';
import {
  parseRichTemplate,
  serializeRichTemplate,
  type ListeningV2FontSize,
  type ListeningV2FontSizeMark,
  type ListeningV2RichMarks,
  type ListeningV2RichParagraph,
  type ListeningV2RichSegment,
  type ListeningV2TextAlign,
} from '../../../../services/listening-v2/listeningV2RichText';
import { useBlankPillContext } from './BlankPillContext';
import { sanitizeTemplatePlainText } from './reconcileTemplateEdit';

const VALID_ALIGNS = new Set<ListeningV2TextAlign>(['left', 'center', 'right', 'justify']);
const VALID_FONT_SIZES = new Set<ListeningV2FontSizeMark>(['sm', 'lg', 'xl']);

export interface ActiveFormattingState {
  readonly bold: boolean;
  readonly italic: boolean;
  readonly underline: boolean;
  readonly strike: boolean;
  readonly fontSize: ListeningV2FontSize;
  readonly align: ListeningV2TextAlign;
  readonly hasAnyFormatting: boolean;
}

function marksToTipTapJson(marks: ListeningV2RichMarks): JSONContent['marks'] | undefined {
  const list: Array<{ type: string; attrs?: Record<string, unknown> }> = [];
  if (marks.bold) list.push({ type: 'bold' });
  if (marks.italic) list.push({ type: 'italic' });
  if (marks.underline) list.push({ type: 'underline' });
  if (marks.strike) list.push({ type: 'strike' });
  if (marks.fontSize && VALID_FONT_SIZES.has(marks.fontSize)) {
    list.push({ type: 'fontSize', attrs: { size: marks.fontSize } });
  }
  return list.length > 0 ? list : undefined;
}

function pmMarksToRichMarks(pmMarks: readonly PmMark[]): ListeningV2RichMarks {
  let bold = false;
  let italic = false;
  let underline = false;
  let strike = false;
  let fontSize: ListeningV2FontSizeMark | undefined;

  for (const mark of pmMarks) {
    switch (mark.type.name) {
      case 'bold':
        bold = true;
        break;
      case 'italic':
        italic = true;
        break;
      case 'underline':
        underline = true;
        break;
      case 'strike':
        strike = true;
        break;
      case 'fontSize': {
        const size = mark.attrs?.size as ListeningV2FontSizeMark | undefined;
        if (size && VALID_FONT_SIZES.has(size)) {
          fontSize = size;
        }
        break;
      }
      default:
        break;
    }
  }

  return {
    ...(bold ? { bold: true } : {}),
    ...(italic ? { italic: true } : {}),
    ...(underline ? { underline: true } : {}),
    ...(strike ? { strike: true } : {}),
    ...(fontSize ? { fontSize } : {}),
  };
}

export function parseTemplateToJsonContent(
  template: string,
  singleLine: boolean,
  knownInteractionIds?: ReadonlySet<string>,
): JSONContent {
  const rawParagraphs = parseRichTemplate(template, knownInteractionIds);
  const normalizedParagraphs: ListeningV2RichParagraph[] =
    singleLine && rawParagraphs.length > 1
      ? [
          {
            align: rawParagraphs[0]?.align ?? 'left',
            segments: rawParagraphs.flatMap((para, pIdx) =>
              pIdx === 0
                ? [...para.segments]
                : [{ type: 'text' as const, text: ' ', marks: {} }, ...para.segments],
            ),
          },
        ]
      : rawParagraphs;

  const paragraphs: JSONContent[] = normalizedParagraphs.map((para) => {
    const content: JSONContent[] = [];

    for (const seg of para.segments) {
      if (seg.type === 'text') {
        if (seg.text.length > 0) {
          const marks = marksToTipTapJson(seg.marks);
          content.push(marks ? { type: 'text', text: seg.text, marks } : { type: 'text', text: seg.text });
        }
      } else {
        content.push({
          type: 'blank',
          attrs: { interactionId: seg.interactionId },
        });
      }
    }

    const attrs = para.align !== 'left' ? { textAlign: para.align } : undefined;
    if (content.length > 0) {
      return attrs ? { type: 'paragraph', attrs, content } : { type: 'paragraph', content };
    }
    return attrs ? { type: 'paragraph', attrs } : { type: 'paragraph' };
  });

  return {
    type: 'doc',
    content: paragraphs.length > 0 ? paragraphs : [{ type: 'paragraph' }],
  };
}

export function serializePmDocToTemplate(doc: PmNode): string {
  const paragraphs: ListeningV2RichParagraph[] = [];

  doc.forEach((blockNode) => {
    const rawAlign = String(blockNode.attrs?.textAlign ?? 'left') as ListeningV2TextAlign;
    const align: ListeningV2TextAlign = VALID_ALIGNS.has(rawAlign) ? rawAlign : 'left';
    const segs: ListeningV2RichSegment[] = [];
    blockNode.forEach((inlineNode) => {
      if (inlineNode.isText && inlineNode.text) {
        segs.push({
          type: 'text',
          text: inlineNode.text,
          marks: pmMarksToRichMarks(inlineNode.marks),
        });
      } else if (inlineNode.type.name === 'blank') {
        const interactionId = String(inlineNode.attrs.interactionId ?? '');
        if (interactionId) {
          segs.push({ type: 'blank', interactionId });
        }
      }
    });
    paragraphs.push({ align, segments: segs });
  });

  return serializeRichTemplate(paragraphs);
}

export function getActiveFormattingState(editor: Editor): ActiveFormattingState {
  const bold = editor.isActive('bold');
  const italic = editor.isActive('italic');
  const underline = editor.isActive('underline');
  const strike = editor.isActive('strike');
  const fsAttrs = editor.getAttributes('fontSize') as { size?: ListeningV2FontSizeMark };
  const fontSize: ListeningV2FontSize =
    fsAttrs?.size && VALID_FONT_SIZES.has(fsAttrs.size) ? fsAttrs.size : 'md';
  const paraAttrs = editor.getAttributes('paragraph') as { textAlign?: ListeningV2TextAlign };
  const align: ListeningV2TextAlign =
    paraAttrs?.textAlign && VALID_ALIGNS.has(paraAttrs.textAlign) ? paraAttrs.textAlign : 'left';
  // isActive describes uniformly applied marks. Clear also applies to mixed selections.
  const { doc, selection } = editor.state;
  let hasAnyFormatting = false;
  doc.nodesBetween(selection.from, selection.to, (node) => {
    if (node.marks.length > 0 || (node.attrs.textAlign && node.attrs.textAlign !== 'left')) {
      hasAnyFormatting = true;
    }
  });

  return {
    bold,
    italic,
    underline,
    strike,
    fontSize,
    align,
    hasAnyFormatting,
  };
}

export function toggleEditorMark(
  editor: Editor,
  markName: 'bold' | 'italic' | 'underline' | 'strike',
): boolean {
  return editor.commands.toggleMark(markName);
}

export function applyEditorFontSize(editor: Editor, size: ListeningV2FontSize): boolean {
  if (size === 'md') {
    return editor.commands.unsetMark('fontSize');
  }
  return editor.commands.setMark('fontSize', { size });
}

export function applyEditorTextAlign(editor: Editor, align: ListeningV2TextAlign): boolean {
  return editor.commands.updateAttributes('paragraph', { textAlign: align });
}

export function clearEditorFormatting(editor: Editor): boolean {
  return editor
    .chain()
    .unsetAllMarks()
    .updateAttributes('paragraph', { textAlign: 'left' })
    .run();
}

function serializeFragmentToClipboardText(fragment: PmFragment): string {
  const parts: string[] = [];
  fragment.forEach((node) => {
    if (node.isText) {
      parts.push(sanitizeTemplatePlainText(node.text ?? ''));
    } else if (node.type.name === 'blank') {
      parts.push('___');
    } else if (node.isBlock) {
      parts.push(serializeFragmentToClipboardText(node.content));
    }
  });
  return parts.join(fragment.firstChild?.isBlock ? '\n' : '');
}

export function serializeSliceToClipboardText(slice: PmSlice): string {
  return serializeFragmentToClipboardText(slice.content);
}

function replaceBlankNodesInFragment(fragment: PmFragment, schema: PmSchema): PmFragment {
  const nodes: PmNode[] = [];
  fragment.forEach((node) => {
    if (node.type.name === 'blank') {
      nodes.push(schema.text('___'));
    } else if (node.isText) {
      const safe = sanitizeTemplatePlainText(node.text ?? '');
      if (safe.length > 0) {
        nodes.push(schema.text(safe));
      }
    } else {
      nodes.push(node.copy(replaceBlankNodesInFragment(node.content, schema)));
    }
  });
  return PmFragment.fromArray(nodes);
}

/**
 * Replaces atomic `blank` nodes with plain-text `___` and neutralizes raw
 * `{{...}}` delimiters in a Slice so external drops and clipboard payloads
 * never leak or duplicate persisted `interactionId` attributes.
 */
export function sanitizeCopiedSlice(slice: PmSlice, schema: PmSchema): PmSlice {
  return new PmSlice(
    replaceBlankNodesInFragment(slice.content, schema),
    slice.openStart,
    slice.openEnd,
  );
}

export function buildMultilinePasteSlice(text: string, schema: PmSchema): PmSlice {
  const paragraphType = schema.nodes.paragraph;
  const lines = text.split(/\r?\n/);
  const paragraphs = lines.map((line) =>
    paragraphType.create(null, line.length > 0 ? schema.text(line) : null),
  );
  return new PmSlice(PmFragment.fromArray(paragraphs), 1, 1);
}

export function escapePlainTextToClipboardHtml(text: string): string {
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  return escaped
    .split(/\r?\n/)
    .map((line) => `<p>${line}</p>`)
    .join('');
}

const BlankPillNodeView: React.FC<NodeViewProps> = ({ node, selected }) => {
  const interactionId = String(node.attrs.interactionId ?? '');
  const { pillsByInteractionId, onBlankClick, disabled } = useBlankPillContext();
  const info = pillsByInteractionId[interactionId];
  const isDisabled = Boolean(disabled);

  const questionLabel = info?.questionLabel ? `Q${info.questionLabel}` : 'Q?';
  const answerPreview = info?.answerPreview?.trim() || 'No key';
  const isMissing = !info?.answerPreview?.trim();
  const tone = info?.tone ?? (isMissing ? 'missing-key' : 'ok');
  const synonymCount = info?.synonymCount ?? 0;

  return (
    <NodeViewWrapper
      as="span"
      className="lisv2-blank-pill-wrap"
      contentEditable={false}
      data-interaction-id={interactionId}
    >
      <button
        type="button"
        className={`lisv2-blank-pill${selected || info?.isSelected ? ' is-selected' : ''}`}
        data-tone={tone}
        data-interaction-id={interactionId}
        disabled={isDisabled}
        title={info?.toneTooltip || `${questionLabel}: ${answerPreview}`}
        aria-label={`${questionLabel} blank, answer ${answerPreview}`}
        onMouseDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onClick={(e) => {
          if (isDisabled) return;
          e.stopPropagation();
          onBlankClick?.(interactionId, e.currentTarget);
        }}
      >
        <span className="lisv2-blank-pill-q">{questionLabel}</span>
        <span className={`lisv2-blank-pill-ans${isMissing ? ' is-empty' : ''}`}>
          {answerPreview}
        </span>
        {synonymCount > 0 && (
          <span className="lisv2-blank-pill-meta" aria-label={`${synonymCount} extra synonyms`}>
            +{synonymCount}
          </span>
        )}
        {info?.caseSensitive && (
          <span className="lisv2-blank-pill-badge" title="Case sensitive">
            Aa
          </span>
        )}
      </button>
    </NodeViewWrapper>
  );
};

export interface InlineTemplateExtensionOptions {
  readonly singleLine: boolean;
  readonly onCreateBlankRef: React.RefObject<
    ((seedAnswer?: string) => { readonly interactionId: string } | null) | undefined
  >;
  readonly onEnterRef: React.RefObject<(() => void) | undefined>;
  readonly markCreateBlankReason: () => void;
  readonly insertBlankAtCursorRef: React.RefObject<() => boolean>;
  readonly isSyncingExternalRef: React.RefObject<boolean>;
  readonly canDeleteBlankRef: React.RefObject<((interactionId: string) => boolean) | undefined>;
  readonly onDeleteBlockedRef: React.RefObject<((interactionId: string) => void) | undefined>;
}

const BLANK_DELETE_GUARD_KEY = new PluginKey('lisv2BlankDeleteGuard');

function collectDocBlankIds(doc: PmNode): Set<string> {
  const ids = new Set<string>();
  doc.descendants((node) => {
    if (node.type.name === 'blank') {
      const id = String(node.attrs.interactionId ?? '');
      if (id) ids.add(id);
    }
  });
  return ids;
}

export function createInlineTemplateExtensions(
  options: InlineTemplateExtensionOptions,
  placeholderText: string,
) {
  const TemplateDoc = Node.create({
    name: 'doc',
    topNode: true,
    content: options.singleLine ? 'paragraph' : 'paragraph+',
  });

  const TemplateParagraph = Node.create({
    name: 'paragraph',
    group: 'block',
    content: '(text | blank)*',
    addAttributes() {
      return {
        textAlign: {
          default: 'left',
          parseHTML: (element) => {
            const raw = element.getAttribute('data-align') as ListeningV2TextAlign | null;
            return raw && VALID_ALIGNS.has(raw) ? raw : 'left';
          },
          renderHTML: (attributes) => {
            const align = attributes.textAlign as ListeningV2TextAlign | undefined;
            if (!align || align === 'left' || !VALID_ALIGNS.has(align)) {
              return {};
            }
            return {
              'data-align': align,
              class: `lisv2-rt-align-${align}`,
            };
          },
        },
      };
    },
    parseHTML: () => [{ tag: 'p' }],
    renderHTML: ({ HTMLAttributes }) => ['p', HTMLAttributes, 0],
  });

  const TemplateText = Node.create({
    name: 'text',
    group: 'inline',
  });

  const BoldMark = Mark.create({
    name: 'bold',
    parseHTML: () => [{ tag: 'strong' }, { tag: 'b' }],
    renderHTML: ({ HTMLAttributes }) => ['strong', HTMLAttributes, 0],
    addKeyboardShortcuts() {
      return {
        'Mod-b': () => this.editor.commands.toggleMark(this.name),
        'Mod-B': () => this.editor.commands.toggleMark(this.name),
      };
    },
  });

  const ItalicMark = Mark.create({
    name: 'italic',
    parseHTML: () => [{ tag: 'em' }, { tag: 'i' }],
    renderHTML: ({ HTMLAttributes }) => ['em', HTMLAttributes, 0],
    addKeyboardShortcuts() {
      return {
        'Mod-i': () => this.editor.commands.toggleMark(this.name),
        'Mod-I': () => this.editor.commands.toggleMark(this.name),
      };
    },
  });

  const UnderlineMark = Mark.create({
    name: 'underline',
    parseHTML: () => [{ tag: 'u' }],
    renderHTML: ({ HTMLAttributes }) => ['u', HTMLAttributes, 0],
    addKeyboardShortcuts() {
      return {
        'Mod-u': () => this.editor.commands.toggleMark(this.name),
        'Mod-U': () => this.editor.commands.toggleMark(this.name),
      };
    },
  });

  const StrikeMark = Mark.create({
    name: 'strike',
    parseHTML: () => [{ tag: 's' }, { tag: 'del' }],
    renderHTML: ({ HTMLAttributes }) => ['s', HTMLAttributes, 0],
    addKeyboardShortcuts() {
      return {
        'Mod-Shift-s': () => this.editor.commands.toggleMark(this.name),
        'Mod-Shift-S': () => this.editor.commands.toggleMark(this.name),
        'Mod-Shift-x': () => this.editor.commands.toggleMark(this.name),
        'Mod-Shift-X': () => this.editor.commands.toggleMark(this.name),
      };
    },
  });

  const FontSizeMark = Mark.create({
    name: 'fontSize',
    excludes: 'fontSize',
    addAttributes() {
      return {
        size: {
          default: null,
          parseHTML: (element) => {
            const raw = element.getAttribute('data-fs') as ListeningV2FontSizeMark | null;
            return raw && VALID_FONT_SIZES.has(raw) ? raw : null;
          },
          renderHTML: (attributes) => {
            const size = attributes.size as ListeningV2FontSizeMark | null;
            if (!size || !VALID_FONT_SIZES.has(size)) return {};
            return {
              'data-fs': size,
              class: `lisv2-rt-fs-${size}`,
            };
          },
        },
      };
    },
    parseHTML: () => [{ tag: 'span[data-fs]' }],
    renderHTML: ({ HTMLAttributes }) => ['span', HTMLAttributes, 0],
  });

  const BlankNode = Node.create({
    name: 'blank',
    group: 'inline',
    inline: true,
    atom: true,
    selectable: true,

    addAttributes() {
      return {
        interactionId: {
          default: '',
        },
      };
    },

    parseHTML() {
      return [
        {
          tag: 'span[data-lisv2-blank]',
          getAttrs: (el) => {
            if (!(el instanceof HTMLElement)) return false;
            return { interactionId: el.getAttribute('data-lisv2-blank') ?? '' };
          },
        },
      ];
    },

    renderHTML({ HTMLAttributes }) {
      return [
        'span',
        {
          ...HTMLAttributes,
          'data-lisv2-blank': String(HTMLAttributes.interactionId ?? ''),
        },
      ];
    },

    addNodeView() {
      return ReactNodeViewRenderer(BlankPillNodeView);
    },

    addInputRules() {
      return [
        new InputRule({
          find: /___$/,
          handler: ({ state, range }) => {
            const creator = options.onCreateBlankRef.current;
            if (!creator) return null;
            const created = creator();
            if (!created?.interactionId) return null;
            options.markCreateBlankReason();
            const blankNode = this.type.create({ interactionId: created.interactionId });
            state.tr.replaceWith(range.from, range.to, blankNode);
          },
        }),
        new InputRule({
          find: /\{\{$/,
          handler: ({ state, range }) => {
            state.tr.insertText('{', range.from, range.to);
          },
        }),
        new InputRule({
          find: /\}\}$/,
          handler: ({ state, range }) => {
            state.tr.insertText('}', range.from, range.to);
          },
        }),
      ];
    },

    addKeyboardShortcuts() {
      const insertBlank = () => {
        // Consume this shortcut even when no blank can be made. The keymap
        // otherwise retries without Shift and runs the Bold command.
        options.insertBlankAtCursorRef.current();
        return true;
      };
      return {
        'Mod-Shift-b': insertBlank,
        'Mod-Shift-B': insertBlank,
        Enter: () => {
          if (options.singleLine) {
            options.onEnterRef.current?.();
            return true;
          }
          return false;
        },
      };
    },
  });

  const BlankDeleteGuard = Extension.create({
    name: 'blankDeleteGuard',
    addProseMirrorPlugins() {
      return [
        new Plugin({
          key: BLANK_DELETE_GUARD_KEY,
          filterTransaction(tr, state) {
            if (!tr.docChanged || options.isSyncingExternalRef.current) return true;
            const canDelete = options.canDeleteBlankRef.current;
            if (!canDelete) return true;
            const prevIds = collectDocBlankIds(state.doc);
            if (prevIds.size === 0) return true;
            const nextIds = collectDocBlankIds(tr.doc);
            for (const id of prevIds) {
              if (!nextIds.has(id) && !canDelete(id)) {
                options.onDeleteBlockedRef.current?.(id);
                return false;
              }
            }
            return true;
          },
        }),
      ];
    },
  });

  return [
    TemplateDoc,
    TemplateParagraph,
    TemplateText,
    BoldMark,
    ItalicMark,
    UnderlineMark,
    StrikeMark,
    FontSizeMark,
    BlankNode,
    BlankDeleteGuard,
    Placeholder.configure({
      placeholder: placeholderText,
    }),
  ];
}
