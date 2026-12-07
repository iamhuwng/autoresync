export type ListeningV2FontSize = 'sm' | 'md' | 'lg' | 'xl';
export type ListeningV2FontSizeMark = Exclude<ListeningV2FontSize, 'md'>;
export type ListeningV2TextAlign = 'left' | 'center' | 'right' | 'justify';

export interface ListeningV2RichMarks {
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean;
  readonly strike?: boolean;
  readonly fontSize?: ListeningV2FontSizeMark;
}

export type ListeningV2RichSegment =
  | { readonly type: 'text'; readonly text: string; readonly marks: ListeningV2RichMarks }
  | { readonly type: 'blank'; readonly interactionId: string };

export interface ListeningV2RichParagraph {
  readonly align: ListeningV2TextAlign;
  readonly segments: readonly ListeningV2RichSegment[];
}

const VALID_ALIGNS = new Set<ListeningV2TextAlign>(['left', 'center', 'right', 'justify']);
const VALID_FONT_SIZES = new Set<ListeningV2FontSizeMark>(['sm', 'lg', 'xl']);

const PARAGRAPH_WRAPPER_RE =
  /^\s*(?:<p(?:\s+data-align="(?:left|center|right|justify)")?>(?:(?!<\/p>)[\s\S])*<\/p>\s*)+$/i;
const PARAGRAPH_BLOCK_RE =
  /<p(?:\s+data-align="(left|center|right|justify)")?>([\s\S]*?)<\/p>/gi;

const CANONICAL_INLINE_TAG_RE =
  /<\/?(?:strong|b|em|i|u|s|del)>|<span\s+data-fs="(?:sm|lg|xl)">|<\/span>/i;

const INLINE_TOKEN_RE =
  /(\{\{\s*([a-zA-Z0-9_-]+)\s*\}\})|(<(strong|b|em|i|u|s|del)>|<span\s+data-fs="(sm|lg|xl)">)|(<\/(strong|b|em|i|u|s|del|span)>)/gi;

const PLAIN_BLANK_TOKEN_RE = /\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g;

const EMPTY_MARKS: ListeningV2RichMarks = {};

function sanitizeTemplateDelimiters(text: string): string {
  let result = text;
  while (result.includes('{{')) {
    result = result.replace(/\{\{/g, '{');
  }
  while (result.includes('}}')) {
    result = result.replace(/\}\}/g, '}');
  }
  return result;
}

function escapeRichText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function unescapeRichText(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export function hasAnyRichMarks(marks: ListeningV2RichMarks | undefined): boolean {
  if (!marks) return false;
  return Boolean(
    marks.bold
    || marks.italic
    || marks.underline
    || marks.strike
    || marks.fontSize,
  );
}

export function normalizeRichMarks(marks: ListeningV2RichMarks | undefined): ListeningV2RichMarks {
  if (!marks) return EMPTY_MARKS;
  const fontSize = marks.fontSize && VALID_FONT_SIZES.has(marks.fontSize) ? marks.fontSize : undefined;
  if (!marks.bold && !marks.italic && !marks.underline && !marks.strike && !fontSize) {
    return EMPTY_MARKS;
  }
  return {
    ...(marks.bold ? { bold: true } : {}),
    ...(marks.italic ? { italic: true } : {}),
    ...(marks.underline ? { underline: true } : {}),
    ...(marks.strike ? { strike: true } : {}),
    ...(fontSize ? { fontSize } : {}),
  };
}

export function richMarksEqual(a: ListeningV2RichMarks, b: ListeningV2RichMarks): boolean {
  return (
    Boolean(a.bold) === Boolean(b.bold)
    && Boolean(a.italic) === Boolean(b.italic)
    && Boolean(a.underline) === Boolean(b.underline)
    && Boolean(a.strike) === Boolean(b.strike)
    && a.fontSize === b.fontSize
  );
}

export function hasCanonicalRichMarkup(template: string): boolean {
  if (!template) return false;
  return PARAGRAPH_WRAPPER_RE.test(template) || CANONICAL_INLINE_TAG_RE.test(template);
}

function pushTextSegment(
  segments: ListeningV2RichSegment[],
  text: string,
  marks: ListeningV2RichMarks,
): void {
  if (!text) return;
  const normalized = normalizeRichMarks(marks);
  const last = segments[segments.length - 1];
  if (last && last.type === 'text' && richMarksEqual(last.marks, normalized)) {
    segments[segments.length - 1] = {
      type: 'text',
      text: `${last.text}${text}`,
      marks: normalized,
    };
    return;
  }
  segments.push({ type: 'text', text, marks: normalized });
}

function parsePlainLine(
  line: string,
  knownInteractionIds?: ReadonlySet<string>,
): ListeningV2RichSegment[] {
  if (!line) return [];
  const segments: ListeningV2RichSegment[] = [];
  let lastIndex = 0;

  for (const match of line.matchAll(PLAIN_BLANK_TOKEN_RE)) {
    const idx = match.index ?? 0;
    const raw = match[0];
    const id = match[1] ?? '';
    if (idx > lastIndex) {
      pushTextSegment(segments, line.slice(lastIndex, idx), EMPTY_MARKS);
    }
    const isKnown = !knownInteractionIds || knownInteractionIds.has(id);
    if (id && isKnown) {
      segments.push({ type: 'blank', interactionId: id });
    } else {
      pushTextSegment(segments, raw, EMPTY_MARKS);
    }
    lastIndex = idx + raw.length;
  }

  if (lastIndex < line.length) {
    pushTextSegment(segments, line.slice(lastIndex), EMPTY_MARKS);
  }
  return segments;
}

function parseFormattedLine(
  line: string,
  knownInteractionIds?: ReadonlySet<string>,
): ListeningV2RichSegment[] {
  if (!line) return [];
  const segments: ListeningV2RichSegment[] = [];
  let boldDepth = 0;
  let italicDepth = 0;
  let underlineDepth = 0;
  let strikeDepth = 0;
  const fontSizeStack: ListeningV2FontSizeMark[] = [];

  const currentMarks = (): ListeningV2RichMarks => {
    const fontSize = fontSizeStack.length > 0 ? fontSizeStack[fontSizeStack.length - 1] : undefined;
    return normalizeRichMarks({
      bold: boldDepth > 0,
      italic: italicDepth > 0,
      underline: underlineDepth > 0,
      strike: strikeDepth > 0,
      fontSize,
    });
  };

  let lastIndex = 0;
  for (const match of line.matchAll(INLINE_TOKEN_RE)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      pushTextSegment(segments, unescapeRichText(line.slice(lastIndex, idx)), currentMarks());
    }

    const blankRaw = match[1];
    const blankId = match[2];
    const openTagName = match[4]?.toLowerCase();
    const openFontSize = match[5]?.toLowerCase() as ListeningV2FontSizeMark | undefined;
    const closeTagName = match[7]?.toLowerCase();

    if (blankRaw !== undefined && blankId !== undefined) {
      const isKnown = !knownInteractionIds || knownInteractionIds.has(blankId);
      if (blankId && isKnown) {
        segments.push({ type: 'blank', interactionId: blankId });
      } else {
        pushTextSegment(segments, blankRaw, currentMarks());
      }
    } else if (openFontSize && VALID_FONT_SIZES.has(openFontSize)) {
      fontSizeStack.push(openFontSize);
    } else if (openTagName) {
      if (openTagName === 'strong' || openTagName === 'b') boldDepth += 1;
      else if (openTagName === 'em' || openTagName === 'i') italicDepth += 1;
      else if (openTagName === 'u') underlineDepth += 1;
      else if (openTagName === 's' || openTagName === 'del') strikeDepth += 1;
    } else if (closeTagName) {
      if (closeTagName === 'strong' || closeTagName === 'b') boldDepth = Math.max(0, boldDepth - 1);
      else if (closeTagName === 'em' || closeTagName === 'i') italicDepth = Math.max(0, italicDepth - 1);
      else if (closeTagName === 'u') underlineDepth = Math.max(0, underlineDepth - 1);
      else if (closeTagName === 's' || closeTagName === 'del') strikeDepth = Math.max(0, strikeDepth - 1);
      else if (closeTagName === 'span' && fontSizeStack.length > 0) fontSizeStack.pop();
    }

    lastIndex = idx + match[0].length;
  }

  if (lastIndex < line.length) {
    pushTextSegment(segments, unescapeRichText(line.slice(lastIndex)), currentMarks());
  }
  return segments;
}

/**
 * Safely parses a Listening V2 template string into structured paragraphs, inline
 * formatting marks, and atomic blank references.
 *
 * Unknown HTML tags are never executed or interpreted — they remain inert text.
 */
export function parseRichTemplate(
  template: string,
  knownInteractionIds?: ReadonlySet<string>,
): ListeningV2RichParagraph[] {
  if (!template) {
    return [{ align: 'left', segments: [] }];
  }

  if (PARAGRAPH_WRAPPER_RE.test(template)) {
    const paragraphs: ListeningV2RichParagraph[] = [];
    for (const match of template.matchAll(PARAGRAPH_BLOCK_RE)) {
      const rawAlign = match[1]?.toLowerCase() as ListeningV2TextAlign | undefined;
      const align: ListeningV2TextAlign = rawAlign && VALID_ALIGNS.has(rawAlign) ? rawAlign : 'left';
      const inner = match[2] ?? '';
      paragraphs.push({
        align,
        segments: parseFormattedLine(inner, knownInteractionIds),
      });
    }
    return paragraphs.length > 0 ? paragraphs : [{ align: 'left', segments: [] }];
  }

  // A token can contain whitespace, including line breaks, around its ID.
  const lines = template.replace(PLAIN_BLANK_TOKEN_RE, (token) => token.replace(/\r?\n/g, ' ')).split(/\r?\n/);
  return lines.map((line) => ({
    align: 'left',
    segments: CANONICAL_INLINE_TAG_RE.test(line)
      ? parseFormattedLine(line, knownInteractionIds)
      : parsePlainLine(line, knownInteractionIds),
  }));
}

function wrapWithMarks(escapedText: string, marks: ListeningV2RichMarks): string {
  let out = escapedText;
  if (marks.strike) out = `<s>${out}</s>`;
  if (marks.underline) out = `<u>${out}</u>`;
  if (marks.italic) out = `<em>${out}</em>`;
  if (marks.bold) out = `<strong>${out}</strong>`;
  if (marks.fontSize && VALID_FONT_SIZES.has(marks.fontSize)) {
    out = `<span data-fs="${marks.fontSize}">${out}</span>`;
  }
  return out;
}

/**
 * Serializes structured rich paragraphs back to a canonical Listening V2 template string.
 *
 * Unformatted documents without alignment or ambiguous canonical tags serialize to the
 * exact same plain-text format as legacy templates (`"Text {{i1}}"`).
 */
export function serializeRichTemplate(
  paragraphs: readonly ListeningV2RichParagraph[],
  deduplicateBlanks = true,
  forceParagraphs = false,
): string {
  if (paragraphs.length === 0) return '';

  const hasNonDefaultAlign = paragraphs.some((p) => p.align !== 'left');
  const hasInlineFormatting = paragraphs.some((p) =>
    p.segments.some((seg) => seg.type === 'text' && hasAnyRichMarks(seg.marks)),
  );
  const hasAmbiguousPlainText = !hasNonDefaultAlign && !hasInlineFormatting && paragraphs.some((p) => {
    const line = p.segments.map((seg) => seg.type === 'text' ? seg.text : `{{${seg.interactionId}}}`).join('');
    return hasCanonicalRichMarkup(line);
  });

  const wrapParagraphs = forceParagraphs || hasNonDefaultAlign || hasAmbiguousPlainText
    || (hasInlineFormatting && paragraphs.length > 1);
  const useRichSerialization = wrapParagraphs || hasInlineFormatting;
  const seenBlanks = new Set<string>();

  const serializedLines = paragraphs.map((para) => {
    let body = '';
    for (const seg of para.segments) {
      if (seg.type === 'text') {
        const clean = sanitizeTemplateDelimiters(seg.text);
        if (!clean) continue;
        if (useRichSerialization) {
          body += wrapWithMarks(escapeRichText(clean), normalizeRichMarks(seg.marks));
        } else {
          body += clean;
        }
      } else if (seg.interactionId && (!deduplicateBlanks || !seenBlanks.has(seg.interactionId))) {
        seenBlanks.add(seg.interactionId);
        body += `{{${seg.interactionId}}}`;
      }
    }

    if (wrapParagraphs) {
      return para.align !== 'left'
        ? `<p data-align="${para.align}">${body}</p>`
        : `<p>${body}</p>`;
    }
    return body;
  });

  return serializedLines.join('\n');
}

/** Removes one blank (or all blanks) without leaving empty inline markup behind. */
export function removeRichTemplateBlanks(
  template: string,
  interactionId?: string,
  normalizeSpaces = false,
): string {
  const shouldRemove = (id: string) => interactionId === undefined || id === interactionId;
  if (!hasCanonicalRichMarkup(template)) {
    let current = template;
    for (;;) {
      const next = current.replace(PLAIN_BLANK_TOKEN_RE, (token, id: string) => shouldRemove(id) ? '' : token);
      if (next === current) {
        return normalizeSpaces && current !== template ? current.replace(/[ \t]{2,}/g, ' ').trim() : current;
      }
      current = next;
    }
  }

  const paragraphs = parseRichTemplate(template);
  let removed = false;
  const next = paragraphs.map((para, index) => {
    const segments: ListeningV2RichSegment[] = [];
    for (const seg of para.segments) {
      if (seg.type === 'text') pushTextSegment(segments, seg.text, seg.marks);
      else if (shouldRemove(seg.interactionId)) removed = true;
      else segments.push(seg);
    }
    if (normalizeSpaces) {
      return {
        ...para,
        segments: segments.map((seg, idx) => {
          if (seg.type === 'blank') return seg;
          let text = seg.text.replace(/[ \t]{2,}/g, ' ');
          if (idx === 0 && index === 0) text = text.trimStart();
          if (idx === segments.length - 1 && index === paragraphs.length - 1) text = text.trimEnd();
          return { ...seg, text };
        }),
      };
    }
    return { ...para, segments };
  });
  return removed ? serializeRichTemplate(next, false) : template;
}

/**
 * Returns plain text for a template with canonical rich-text tags removed,
 * preserving `{{interactionId}}` tokens intact.
 */
export function stripRichTextTags(template: string): string {
  if (!template || !hasCanonicalRichMarkup(template)) {
    return template;
  }
  const paragraphs = parseRichTemplate(template);
  return paragraphs
    .map((p) =>
      p.segments
        .map((seg) => (seg.type === 'text' ? seg.text : `{{${seg.interactionId}}}`))
        .join(''),
    )
    .join('\n');
}

/**
 * Extracts the paragraph alignment of the first paragraph in a template string.
 */
export function getPrimaryParagraphAlignment(template: string): ListeningV2TextAlign {
  if (!template || !PARAGRAPH_WRAPPER_RE.test(template)) {
    return 'left';
  }
  const parsed = parseRichTemplate(template);
  return parsed[0]?.align ?? 'left';
}

/**
 * Safely appends a `{{interactionId}}` token to a template string while preserving
 * existing rich-text formatting and `<p data-align="...">` wrappers.
 */
export function appendBlankTokenToTemplate(template: string, interactionId: string): string {
  if (!template.trim()) {
    return `{{${interactionId}}}`;
  }
  if (!hasCanonicalRichMarkup(template)) {
    return `${template} {{${interactionId}}}`;
  }
  const paragraphs = parseRichTemplate(template);
  const lastIdx = paragraphs.length - 1;
  const lastPara = paragraphs[lastIdx]!;
  const lastSeg = lastPara.segments[lastPara.segments.length - 1];
  const needsSpace =
    lastPara.segments.length > 0
    && !(lastSeg?.type === 'text' && /\s$/.test(lastSeg.text));

  const nextSegments: ListeningV2RichSegment[] = [
    ...lastPara.segments,
    ...(needsSpace ? [{ type: 'text' as const, text: ' ', marks: EMPTY_MARKS }] : []),
    { type: 'blank' as const, interactionId },
  ];

  const nextParagraphs: ListeningV2RichParagraph[] = paragraphs.map((p, idx) =>
    idx === lastIdx ? { ...p, segments: nextSegments } : p,
  );
  return serializeRichTemplate(nextParagraphs);
}
