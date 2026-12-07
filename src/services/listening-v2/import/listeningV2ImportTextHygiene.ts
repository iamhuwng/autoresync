import type { ListeningV2WordLimitRule } from '../../../types/listeningV2Taxonomy';
import {
  parseRichTemplate,
  serializeRichTemplate,
  type ListeningV2RichParagraph,
  type ListeningV2RichSegment,
} from '../listeningV2RichText';
import { satisfiesListeningWordLimit } from '../listeningV2TextNormalization';
import { canonicalizeBlankTokens } from './listeningV2ImportParserHelpers';
import type {
  ListeningV2ImportAnswerReviewItem,
  ListeningV2ImportGroup,
  ListeningV2ImportIRv1,
  ListeningV2ImportIssue,
  ListeningV2ImportOptionItem,
} from './listeningV2Import.types';

const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF]/g;
const NBSP_RE = /\u00A0/g;
const ESCAPED_PUNCT_RE = /\\([*_`~[\]()#+\-.!])/g;
const LEADING_QUESTION_RANGE_RE =
  /^\s*Questions?\s+\d{1,2}(?:\s*(?:[-–—]|to|&|and)\s*\d{1,2})?\s*[:.\-–—]?\s*/i;

const WORD_LIMIT_PHRASES: ReadonlyArray<{
  readonly rule: ListeningV2WordLimitRule;
  readonly pattern: RegExp;
}> = [
  { rule: 'three-words-and-or-number', pattern: /(?:Write\s+)?NO\s+MORE\s+THAN\s+THREE\s+WORDS\s+AND\/OR\s+A\s+NUMBER(?:\s+for\s+each\s+answer)?\.?/i },
  { rule: 'three-words-only', pattern: /(?:Write\s+)?NO\s+MORE\s+THAN\s+THREE\s+WORDS(?:\s+ONLY)?(?:\s+for\s+each\s+answer)?\.?/i },
  { rule: 'two-words-and-or-number', pattern: /(?:Write\s+)?NO\s+MORE\s+THAN\s+TWO\s+WORDS\s+AND\/OR\s+A\s+NUMBER(?:\s+for\s+each\s+answer)?\.?/i },
  { rule: 'two-words-only', pattern: /(?:Write\s+)?NO\s+MORE\s+THAN\s+TWO\s+WORDS(?:\s+ONLY)?(?:\s+for\s+each\s+answer)?\.?/i },
  { rule: 'one-word-and-or-number', pattern: /(?:Write\s+)?ONE\s+WORD\s+AND\/OR\s+A\s+NUMBER(?:\s+for\s+each\s+answer)?\.?/i },
  { rule: 'one-word-only', pattern: /(?:Write\s+)?ONE\s+WORD\s+ONLY(?:\s+for\s+each\s+answer)?\.?/i },
  { rule: 'number-only', pattern: /(?:Write\s+)?A\s+NUMBER\s+ONLY(?:\s+for\s+each\s+answer)?\.?/i },
];

const FALLBACK_DIRECTIVE_BY_TYPE: Record<ListeningV2ImportGroup['taskType'], string> = {
  'form-completion': 'Complete the form below.',
  'note-completion': 'Complete the notes below.',
  'table-completion': 'Complete the table below.',
  'sentence-completion': 'Complete the sentences below.',
  'summary-completion-text': 'Complete the summary below.',
  'summary-completion-list': 'Complete the summary using the list of words.',
  'flowchart-completion-text': 'Complete the flow-chart below.',
  'flowchart-completion-list': 'Complete the flow-chart using the list of options.',
  'multiple-choice': 'Choose the correct letter.',
  'multiple-select': 'Choose the correct letters.',
  matching: 'Match each item with the correct option.',
  'visual-labelling': 'Label the diagram below.',
  'short-answer': 'Answer the questions below.',
};

const HTML_TOKEN_RE = /<!--[\s\S]*?(?:-->|$)|<!doctype\b[^>]*>|<(\/?)([a-z][a-z0-9:-]*)(?=[\s/>])((?:[^"'<>]|"[^"]*"|'[^']*')*)>/gi;
const ATTRIBUTE_RE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/g;
const NON_CONTENT_TAGS = new Set(['script', 'style', 'iframe', 'object', 'svg', 'math', 'noscript', 'template']);
const RAW_TEXT_TAGS = new Set(['script', 'style', 'iframe', 'noscript']);
const INLINE_TAGS = new Map([
  ['strong', 'strong'], ['b', 'strong'], ['em', 'em'], ['i', 'em'],
  ['u', 'u'], ['s', 's'], ['del', 's'], ['span', 'span'],
]);
const BLOCK_TAGS = new Set(['p', 'div', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const FONT_SIZES = new Set(['sm', 'lg', 'xl']);
const ALIGNMENTS = new Set(['center', 'right', 'justify']);
const CODE_SPAN_RE = /`([^`]+)`/g;
const TEXT_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&', lt: '<', gt: '>', nbsp: ' ', quot: '"', apos: "'",
};

type HtmlToken = { readonly text: string } | {
  readonly name: string;
  readonly attrs: string;
  readonly closing: boolean;
  readonly selfClosing: boolean;
};

function* readStudentHtml(raw: string): Iterable<HtmlToken> {
  const source = raw.replace(ZERO_WIDTH_RE, '').replace(NBSP_RE, ' ').replace(/\r\n?/g, '\n');
  let cursor = 0;
  let blocked: { name: string; depth: number } | undefined;
  for (const match of source.matchAll(HTML_TOKEN_RE)) {
    const index = match.index;
    if (!blocked && index > cursor) yield { text: source.slice(cursor, index) };
    cursor = index + match[0].length;

    const name = match[2]?.toLowerCase();
    if (!name) continue;
    const closing = match[1] === '/';
    const attrs = match[3] ?? '';
    const selfClosing = attrs.endsWith('/');
    if (blocked) {
      if (name === blocked.name) {
        if (closing) blocked.depth -= 1;
        else if (!selfClosing && !RAW_TEXT_TAGS.has(name)) blocked.depth += 1;
        if (blocked.depth === 0) blocked = undefined;
      }
    } else if (NON_CONTENT_TAGS.has(name)) {
      if (!closing && (!selfClosing || RAW_TEXT_TAGS.has(name))) blocked = { name, depth: 1 };
    } else {
      yield { name, attrs, closing, selfClosing };
    }
  }
  if (!blocked && cursor < source.length) yield { text: source.slice(cursor) };
}

function decodeTextEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, key: string) => {
    const lower = key.toLowerCase();
    if (!lower.startsWith('#')) return Object.hasOwn(TEXT_ENTITIES, lower) ? TEXT_ENTITIES[lower]! : entity;
    const codePoint = lower.startsWith('#x') ? Number.parseInt(lower.slice(2), 16) : Number(lower.slice(1));
    return codePoint > 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : entity;
  });
}

function escapeTemplateText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function normalizeMarkdown(text: string, rich: boolean): string {
  const wrap = (name: string, value: string) => rich ? '<' + name + '>' + value + '</' + name + '>' : value;
  return text
    .replace(/(?<![\\*])\*\*(\S(?:[^*\n]*?\S)?)\*\*(?!\*)/g, (_full, value: string) => wrap('strong', value))
    .replace(/(?<![\w\\_])__(\S(?:[^_\n]*?\S)?)__(?![\w_])/g, (_full, value: string) => wrap('strong', value))
    .replace(/(?<![\\~])~~(\S(?:[^~\n]*?\S)?)~~(?!~)/g, (_full, value: string) => wrap('s', value))
    .replace(/(^|[\s(])\*(?![\s*])([^*\n]*?[^\s*])\*(?=$|[\s.,;:!?)])/g, (_full, lead: string, value: string) => lead + wrap('em', value))
    .replace(/(^|[\s(])_(?![\s_])([^_\n]*?[^\s_])_(?=$|[\s.,;:!?)])/g, (_full, lead: string, value: string) => lead + wrap('em', value))
    .replace(ESCAPED_PUNCT_RE, '$1');
}

/** Cleans inline markup while retaining plain student-visible text and literal punctuation. */
export function sanitizeStudentPlainText(raw: string): string {
  let text = '';
  for (const token of readStudentHtml(raw)) {
    if ('text' in token) text += decodeTextEntities(token.text);
    else if (token.name === 'br' || BLOCK_TAGS.has(token.name)) text += ' ';
  }
  return normalizeMarkdown(text, false).replace(CODE_SPAN_RE, '$1').replace(/\s+/g, ' ').trim();
}

function getAttribute(attrs: string, name: string): string | undefined {
  for (const match of attrs.matchAll(ATTRIBUTE_RE)) {
    if (match[1]?.toLowerCase() === name) {
      return (match[2] ?? match[3] ?? match[4])?.toLowerCase();
    }
  }
}

/** Returns canonical paragraph markup containing only student-visible text and allowlisted marks. */
export function normalizeStudentTemplateMarkup(raw: string): string {
  const paragraphs: string[] = [];
  const marks: { tag: string; opening: string }[] = [];
  let body = '';
  let align: string | undefined;
  let hasText = false;

  const flush = (keepMarks: boolean) => {
    if (hasText) {
      const paragraph = align ? '<p data-align="' + align + '">' : '<p>';
      paragraphs.push(paragraph + body + '</p>');
    }
    if (!keepMarks) marks.length = 0;
    body = marks.map(({ opening }) => opening).join('');
    hasText = false;
  };

  for (const token of readStudentHtml(raw)) {
    if ('text' in token) {
      const lines = canonicalizeBlankTokens(decodeTextEntities(token.text)).split('\n');
      for (const [index, line] of lines.entries()) {
        if (index > 0) flush(true);
        body += normalizeMarkdown(escapeTemplateText(line), true);
        hasText ||= line.trim().length > 0;
      }
      continue;
    }

    if (token.name === 'br') {
      flush(true);
      continue;
    }
    if (token.name === 'p') {
      flush(false);
      const candidate = token.closing ? undefined : getAttribute(token.attrs, 'data-align');
      align = candidate && ALIGNMENTS.has(candidate) ? candidate : undefined;
      continue;
    }
    const tag = INLINE_TAGS.get(token.name);
    if (!tag || token.selfClosing) continue;
    if (token.closing) {
      let index = marks.length - 1;
      while (index >= 0 && marks[index]!.tag !== tag) index -= 1;
      if (index >= 0) {
        if (marks[index]!.opening) body += '</' + tag + '>';
        marks.splice(index, 1);
      }
      continue;
    }
    const size = tag === 'span' ? getAttribute(token.attrs, 'data-fs') : undefined;
    const opening = tag === 'span'
      ? (size && FONT_SIZES.has(size) ? '<span data-fs="' + size + '">' : '')
      : '<' + tag + '>';
    body += opening;
    marks.push({ tag, opening });
  }
  flush(false);
  return paragraphs.join('\n');
}

function normalizeParagraphWhitespace(paragraphs: readonly ListeningV2RichParagraph[]): ListeningV2RichParagraph[] {
  return paragraphs.map((para) => {
    const collapsed: ListeningV2RichSegment[] = para.segments.map((seg) =>
      seg.type === 'text' ? { ...seg, text: seg.text.replace(/[ \t]+/g, ' ') } : seg,
    );

    // Trim leading whitespace from the first non-empty text segment if it leads the paragraph
    if (collapsed.length > 0 && collapsed[0]!.type === 'text') {
      const trimmedStart = collapsed[0]!.text.trimStart();
      if (trimmedStart) {
        collapsed[0] = { ...collapsed[0]!, text: trimmedStart };
      } else {
        collapsed.shift();
      }
    }

    // Trim trailing whitespace from the last text segment if it ends the paragraph
    if (collapsed.length > 0 && collapsed[collapsed.length - 1]!.type === 'text') {
      const last = collapsed[collapsed.length - 1]!;
      if (last.type === 'text') {
        const trimmedEnd = last.text.trimEnd();
        if (trimmedEnd) {
          collapsed[collapsed.length - 1] = { ...last, text: trimmedEnd };
        } else {
          collapsed.pop();
        }
      }
    }

    return { ...para, segments: collapsed };
  });
}

/**
 * Sanitizes completion titles and completion templates while preserving canonical Listening V2
 * rich-text markers (`<strong>`, `<em>`, `<u>`, `<s>`, `<span data-fs="sm|lg|xl">`,
 * `<p data-align="center|right|justify">`) and `{{N}}` blank tokens.
 * Drops dangerous elements with their content, strips non-allowlisted tags/attributes, converts
 * accidental inline Markdown, and round-trips through `parseRichTemplate` + `serializeRichTemplate`.
 */
export function sanitizeStudentRichTemplate(raw: string): string {
  const paragraphs = normalizeParagraphWhitespace(parseRichTemplate(normalizeStudentTemplateMarkup(raw)));
  const hasLiteralMarkup = paragraphs.some(({ segments }) =>
    segments.some((segment) => segment.type === 'text' && /<(?:\/?[a-z]|!)/i.test(segment.text)),
  );
  return serializeRichTemplate(paragraphs, false, hasLiteralMarkup);
}

function cleanTemplate(raw: string): string {
  return sanitizeStudentRichTemplate(raw);
}

function cleanOptions(options: readonly ListeningV2ImportOptionItem[]): readonly ListeningV2ImportOptionItem[] {
  return options.map((o) => ({ label: o.label.trim().toUpperCase(), text: sanitizeStudentPlainText(o.text) }));
}

/** §2.4 rule 2: strips leading `Questions N-M` and duplicated official word-limit phrase; reconciles `wordLimitRule`. */
export function cleanGroupInstructions(input: {
  readonly taskType: ListeningV2ImportGroup['taskType'];
  readonly instructions: string;
  readonly wordLimitRule?: ListeningV2WordLimitRule;
  readonly supportsWordLimit: boolean;
  readonly path: string;
  readonly partNumber: 1 | 2 | 3 | 4;
  readonly warnings: ListeningV2ImportIssue[];
}): { readonly instructions: string; readonly wordLimitRule?: ListeningV2WordLimitRule } {
  let text = sanitizeStudentPlainText(input.instructions).replace(LEADING_QUESTION_RANGE_RE, '').trim();
  let resolvedRule = input.wordLimitRule;

  for (const entry of WORD_LIMIT_PHRASES) {
    if (!entry.pattern.test(text)) continue;
    text = text.replace(entry.pattern, '').replace(/\s+/g, ' ').replace(/^[\s.,;:-]+/, '').trim();
    if (input.supportsWordLimit) {
      if (resolvedRule && resolvedRule !== entry.rule) {
        input.warnings.push({
          path: `${input.path}.wordLimitRule`,
          code: 'word_limit_rule_corrected',
          partNumber: input.partNumber,
          severity: 'warning',
          message: `Corrected wordLimitRule from "${resolvedRule}" to "${entry.rule}" to match the copied instruction phrase.`,
        });
      }
      resolvedRule = entry.rule;
    }
    break;
  }

  return {
    instructions: text || FALLBACK_DIRECTIVE_BY_TYPE[input.taskType],
    wordLimitRule: resolvedRule,
  };
}

const ALLOW_REUSE_INSTRUCTION_RE =
  /\b(?:more\s+than\s+once|re-?use\s+(?:any\s+)?(?:letter|option)|use\s+any\s+(?:letter|option)\s+again)\b/i;

function countTemplateBlanks(templates: readonly string[]): number {
  let count = 0;
  for (const t of templates) {
    const matches = t.match(/\{\{\d+\}\}/g);
    if (matches) count += matches.length;
  }
  return count;
}

function resolveOptionBankAllowReuse(input: {
  readonly allowReuse: boolean;
  readonly instructions: string;
  readonly slotCount: number;
  readonly optionCount: number;
  readonly path: string;
  readonly partNumber: 1 | 2 | 3 | 4;
  readonly warnings: ListeningV2ImportIssue[];
}): boolean {
  if (input.allowReuse) return true;
  if (input.slotCount > input.optionCount) {
    input.warnings.push({
      path: `${input.path}.allowReuse`,
      code: 'allow_reuse_inferred',
      partNumber: input.partNumber,
      severity: 'warning',
      message: `Enabled option reuse automatically because ${input.slotCount} questions share ${input.optionCount} options.`,
    });
    return true;
  }
  if (ALLOW_REUSE_INSTRUCTION_RE.test(input.instructions)) {
    input.warnings.push({
      path: `${input.path}.allowReuse`,
      code: 'allow_reuse_inferred',
      partNumber: input.partNumber,
      severity: 'warning',
      message: 'Enabled option reuse automatically because the instructions allow using a letter more than once.',
    });
    return true;
  }
  return false;
}

function applyHygieneToGroup(
  group: ListeningV2ImportGroup,
  path: string,
  partNumber: 1 | 2 | 3 | 4,
  warnings: ListeningV2ImportIssue[],
): ListeningV2ImportGroup {
  const supportsWordLimit =
    group.taskType === 'form-completion' || group.taskType === 'note-completion'
    || group.taskType === 'table-completion' || group.taskType === 'sentence-completion'
    || group.taskType === 'summary-completion-text' || group.taskType === 'flowchart-completion-text'
    || group.taskType === 'short-answer'
    || (group.taskType === 'visual-labelling' && group.presentation === 'text-entry');

  const currentRule = 'wordLimitRule' in group ? group.wordLimitRule : undefined;
  const cleaned = cleanGroupInstructions({
    taskType: group.taskType, instructions: group.instructions, wordLimitRule: currentRule,
    supportsWordLimit, path, partNumber, warnings,
  });
  const wl = cleaned.wordLimitRule ? { wordLimitRule: cleaned.wordLimitRule } : {};

  switch (group.taskType) {
    case 'form-completion':
      return {
        ...group, instructions: cleaned.instructions, ...wl, formTitle: sanitizeStudentRichTemplate(group.formTitle),
        ...(group.exampleRow ? { exampleRow: { label: sanitizeStudentPlainText(group.exampleRow.label), value: sanitizeStudentPlainText(group.exampleRow.value) } } : {}),
        rows: group.rows.map((r) => ({ label: cleanTemplate(r.label), template: cleanTemplate(r.template) })),
      };
    case 'note-completion':
      return {
        ...group, instructions: cleaned.instructions, ...wl, notesTitle: sanitizeStudentRichTemplate(group.notesTitle),
        blocks: group.blocks.map((b) => ({ ...b, template: cleanTemplate(b.template) })),
      };
    case 'table-completion':
      return {
        ...group, instructions: cleaned.instructions, ...wl, tableTitle: sanitizeStudentRichTemplate(group.tableTitle),
        rows: group.rows.map((row) => row.map((c) => ({ ...c, template: cleanTemplate(c.template) }))),
      };
    case 'sentence-completion':
      return {
        ...group, instructions: cleaned.instructions, ...wl,
        items: group.items.map((it) => ({ ...it, template: cleanTemplate(it.template) })),
      };
    case 'summary-completion-text':
      return { ...group, instructions: cleaned.instructions, ...wl, summaryTitle: sanitizeStudentRichTemplate(group.summaryTitle), paragraphs: group.paragraphs.map(cleanTemplate) };
    case 'summary-completion-list': {
      const paragraphs = group.paragraphs.map(cleanTemplate);
      const options = cleanOptions(group.options);
      const allowReuse = resolveOptionBankAllowReuse({
        allowReuse: group.allowReuse, instructions: cleaned.instructions,
        slotCount: countTemplateBlanks(paragraphs), optionCount: options.length, path, partNumber, warnings,
      });
      return { ...group, instructions: cleaned.instructions, summaryTitle: sanitizeStudentRichTemplate(group.summaryTitle), paragraphs, options, allowReuse };
    }
    case 'flowchart-completion-text':
      return { ...group, instructions: cleaned.instructions, ...wl, flowchartTitle: sanitizeStudentRichTemplate(group.flowchartTitle), steps: group.steps.map((s) => ({ ...s, template: cleanTemplate(s.template) })) };
    case 'flowchart-completion-list': {
      const steps = group.steps.map((s) => ({ ...s, template: cleanTemplate(s.template) }));
      const options = cleanOptions(group.options);
      const allowReuse = resolveOptionBankAllowReuse({
        allowReuse: group.allowReuse, instructions: cleaned.instructions,
        slotCount: countTemplateBlanks(steps.filter((s) => !s.isContextOnly).map((s) => s.template)),
        optionCount: options.length, path, partNumber, warnings,
      });
      return { ...group, instructions: cleaned.instructions, flowchartTitle: sanitizeStudentRichTemplate(group.flowchartTitle), steps, options, allowReuse };
    }
    case 'multiple-choice':
      return { ...group, instructions: cleaned.instructions, items: group.items.map((it) => ({ ...it, prompt: sanitizeStudentPlainText(it.prompt), options: cleanOptions(it.options) })) };
    case 'multiple-select':
      return { ...group, instructions: cleaned.instructions, prompt: sanitizeStudentPlainText(group.prompt), options: cleanOptions(group.options) };
    case 'matching': {
      const options = cleanOptions(group.options);
      const allowReuse = resolveOptionBankAllowReuse({
        allowReuse: group.allowReuse, instructions: cleaned.instructions,
        slotCount: group.items.length, optionCount: options.length, path, partNumber, warnings,
      });
      return { ...group, instructions: cleaned.instructions, allowReuse, optionBankTitle: sanitizeStudentPlainText(group.optionBankTitle), options, items: group.items.map((it) => ({ ...it, prompt: sanitizeStudentPlainText(it.prompt) })) };
    }
    case 'visual-labelling': {
      const options = group.options ? cleanOptions(group.options) : undefined;
      const allowReuse =
        group.presentation !== 'text-entry' && options
          ? resolveOptionBankAllowReuse({
              allowReuse: group.allowReuse === true, instructions: cleaned.instructions,
              slotCount: group.items.length, optionCount: options.length, path, partNumber, warnings,
            })
          : group.allowReuse;
      return {
        ...group, instructions: cleaned.instructions, ...(supportsWordLimit ? wl : {}),
        imageAlt: sanitizeStudentPlainText(group.imageAlt),
        ...(options ? { options } : {}),
        ...(allowReuse !== undefined ? { allowReuse } : {}),
        items: group.items.map((it) => ({ ...it, label: sanitizeStudentPlainText(it.label) })),
      };
    }
    case 'short-answer':
      return { ...group, instructions: cleaned.instructions, ...wl, items: group.items.map((it) => ({ ...it, prompt: sanitizeStudentPlainText(it.prompt) })) };
  }
}

/** Applies §2.4 rules 1-3 across an entire validated `ListeningV2ImportIRv1`. Idempotent. */
export function applyListeningV2ImportTextHygiene(ir: ListeningV2ImportIRv1): {
  readonly ir: ListeningV2ImportIRv1;
  readonly warnings: readonly ListeningV2ImportIssue[];
} {
  const warnings: ListeningV2ImportIssue[] = [];
  const nextParts = ir.parts.map((part, pi) => ({
    ...part,
    ...(part.title ? { title: sanitizeStudentPlainText(part.title) } : {}),
    groups: part.groups.map((g, gi) => applyHygieneToGroup(g, `$.parts[${pi}].groups[${gi}]`, part.partNumber, warnings)),
  }));
  return {
    ir: { ...ir, ...(ir.title ? { title: sanitizeStudentPlainText(ir.title) } : {}), parts: nextParts },
    warnings,
  };
}

const SPACED_ALT_SPLIT_RE = /\s+(?:\/|or)\s+/i;

/**
 * §2.4 rule 5: Flags a text answer that exceeds `wordLimitRule` and looks like unsplit alternatives
 * separated by `" / "` or `" or "` where every side alone fits the limit. Never auto-splits.
 */
export function detectUnsplitAlternativeReview(input: {
  readonly ownerKey: string;
  readonly questionNumbers: readonly number[];
  readonly answers: readonly string[];
  readonly wordLimitRule?: ListeningV2WordLimitRule;
  readonly raw?: string;
}): ListeningV2ImportAnswerReviewItem | null {
  if (!input.wordLimitRule) return null;
  for (const answer of input.answers) {
    if (satisfiesListeningWordLimit(answer, input.wordLimitRule)) continue;
    if (!SPACED_ALT_SPLIT_RE.test(answer)) continue;
    const pieces = answer.split(SPACED_ALT_SPLIT_RE).map((p) => p.trim()).filter(Boolean);
    if (pieces.length >= 2 && pieces.every((piece) => satisfiesListeningWordLimit(piece, input.wordLimitRule!))) {
      const qLabel = input.questionNumbers.length > 1
        ? `Q${input.questionNumbers[0]}-${input.questionNumbers[input.questionNumbers.length - 1]}`
        : `Q${input.questionNumbers[0]}`;
      return {
        ownerKey: input.ownerKey,
        questionNumbers: input.questionNumbers,
        code: 'possible_unsplit_alternatives',
        message: `${qLabel}: answer exceeds "${input.wordLimitRule}" and contains spaced alternatives ("/" or "or"). Split into separate accepted answers in Answer Key Editor if intended.`,
        ...(input.raw ? { raw: input.raw } : {}),
      };
    }
  }
  return null;
}
