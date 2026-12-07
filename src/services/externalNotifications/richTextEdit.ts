/**
 * Pure Offset-Based Editing Operations for Zalo Rich Text Lines
 *
 * Operates on UTF-16 plain-text offsets over `ZaloRichLine[]` so toolbar actions
 * (Bold, Italic, Underline, Strikethrough, Font Size, Color, Lists, Indent, Clear,
 * and Placeholder Insert) are 100% deterministic across browsers and tests.
 */

import {
    ZALO_INDENT_STYLE_CODES,
    isZaloColorCode,
    isZaloFontSizeCode,
    isZaloInlineStyleCode,
    normalizeInlineZaloStyles,
    parseZaloRichMarkup,
    serializeZaloRichLines,
    type ZaloColorCode,
    type ZaloFontSizeCode,
    type ZaloIndentStyleCode,
    type ZaloInlineStyleCode,
    type ZaloListStyleCode,
    type ZaloRichLine,
    type ZaloRichSpan,
    type ZaloStyleCode,
} from './richText';
import { AUTHORIZED_PLACEHOLDERS } from './templates';

const PLACEHOLDER_TOKEN = new RegExp(`\\{\\{\\s*(?:${AUTHORIZED_PLACEHOLDERS.join('|')})\\s*\\}\\}`, 'g');

interface StyledChar {
    readonly ch: string;
    readonly styles: readonly ZaloStyleCode[];
}

function lineToChars(line: ZaloRichLine): StyledChar[] {
    const chars: StyledChar[] = [];
    for (const span of line.spans) {
        for (let i = 0; i < span.text.length; i += 1) {
            chars.push({ ch: span.text[i], styles: span.styles });
        }
    }
    return chars;
}

function charsToSpans(chars: readonly StyledChar[]): ZaloRichSpan[] {
    const spans: ZaloRichSpan[] = [];
    for (const item of chars) {
        const normalized = normalizeInlineZaloStyles(item.styles);
        const last = spans[spans.length - 1];
        if (
            last &&
            last.styles.length === normalized.length &&
            last.styles.every((code, idx) => code === normalized[idx])
        ) {
            spans[spans.length - 1] = { text: last.text + item.ch, styles: last.styles };
        } else {
            spans.push({ text: item.ch, styles: normalized });
        }
    }
    return spans;
}

function getLineRanges(lines: readonly ZaloRichLine[]): { start: number; end: number }[] {
    const ranges: { start: number; end: number }[] = [];
    let cursor = 0;
    for (let i = 0; i < lines.length; i += 1) {
        const len = lines[i].spans.reduce((acc, s) => acc + s.text.length, 0);
        ranges.push({ start: cursor, end: cursor + len });
        cursor += len + 1; // +1 for '\n'
    }
    return ranges;
}

export interface ActiveSelectionFormatting {
    readonly bold: boolean;
    readonly italic: boolean;
    readonly underline: boolean;
    readonly strike: boolean;
    readonly fontSize: ZaloFontSizeCode;
    readonly color: ZaloColorCode;
    readonly listStyle?: ZaloListStyleCode;
    readonly indentLevel: number;
}

export function inspectFormattingAtRange(
    markup: string,
    rawStart: number,
    rawEnd: number,
): ActiveSelectionFormatting {
    const lines = parseZaloRichMarkup(markup);
    const ranges = getLineRanges(lines);
    const start = Math.max(0, Math.min(rawStart, rawEnd));
    const end = Math.max(start, Math.max(rawStart, rawEnd));

    const sampledStyles: (readonly ZaloStyleCode[])[] = [];
    let listStyle: ZaloListStyleCode | undefined;
    let indentLevel = 0;

    for (let i = 0; i < lines.length; i += 1) {
        const lineRange = ranges[i];
        const overlaps =
            start === end
                ? start >= lineRange.start && start <= lineRange.end
                : lineRange.end > start && lineRange.start < end;
        if (!overlaps) continue;

        const line = lines[i];
        if (!listStyle && line.listStyle) listStyle = line.listStyle;
        if (line.indent) {
            const level = ZALO_INDENT_STYLE_CODES.indexOf(line.indent) + 1;
            if (level > indentLevel) indentLevel = level;
        }

        const chars = lineToChars(line);
        if (chars.length === 0) continue;

        if (start === end) {
            const idx = Math.max(0, Math.min(chars.length - 1, start - lineRange.start - (start > lineRange.start ? 1 : 0)));
            sampledStyles.push(chars[idx].styles);
        } else {
            const localStart = Math.max(0, start - lineRange.start);
            const localEnd = Math.min(chars.length, end - lineRange.start);
            for (let c = localStart; c < localEnd; c += 1) {
                sampledStyles.push(chars[c].styles);
            }
        }
    }

    const allHave = (code: ZaloInlineStyleCode) =>
        sampledStyles.length > 0 && sampledStyles.every((st) => st.includes(code));

    let fontSize: ZaloFontSizeCode = 'f_15';
    let color: ZaloColorCode = 'c_050a19';
    if (sampledStyles.length > 0) {
        const firstFont = sampledStyles[0].find(isZaloFontSizeCode) ?? 'f_15';
        if (sampledStyles.every((st) => (st.find(isZaloFontSizeCode) ?? 'f_15') === firstFont)) {
            fontSize = firstFont;
        }
        const firstColor = sampledStyles[0].find(isZaloColorCode) ?? 'c_050a19';
        if (sampledStyles.every((st) => (st.find(isZaloColorCode) ?? 'c_050a19') === firstColor)) {
            color = firstColor;
        }
    }

    return {
        bold: allHave('b'),
        italic: allHave('i'),
        underline: allHave('u'),
        strike: allHave('s'),
        fontSize,
        color,
        listStyle,
        indentLevel,
    };
}

export type InlineStyleOperation =
    | { readonly kind: 'toggle'; readonly code: ZaloInlineStyleCode }
    | { readonly kind: 'fontSize'; readonly code: ZaloFontSizeCode }
    | { readonly kind: 'color'; readonly code: ZaloColorCode }
    | { readonly kind: 'clear' };

/**
 * Applies an inline style operation across `[rawStart, rawEnd)`.
 * If the selection is collapsed (`rawStart === rawEnd`), expands to the full line
 * containing the caret so clicking a style button always gives immediate feedback.
 */
export function applyInlineStyleToRange(
    markup: string,
    rawStart: number,
    rawEnd: number,
    op: InlineStyleOperation,
): string {
    const lines = parseZaloRichMarkup(markup);
    const ranges = getLineRanges(lines);
    let start = Math.max(0, Math.min(rawStart, rawEnd));
    let end = Math.max(start, Math.max(rawStart, rawEnd));

    if (start === end) {
        const targetLineIdx = ranges.findIndex((r) => start >= r.start && start <= r.end);
        if (targetLineIdx >= 0) {
            start = ranges[targetLineIdx].start;
            end = ranges[targetLineIdx].end;
        }
    }
    if (start === end) return markup;

    for (const [index, line] of lines.entries()) {
        const range = ranges[index];
        if (range.end <= start || range.start >= end) continue;
        const text = line.spans.map((span) => span.text).join('');
        for (const match of text.matchAll(PLACEHOLDER_TOKEN)) {
            const tokenStart = range.start + match.index;
            const tokenEnd = tokenStart + match[0].length;
            if (tokenStart < end && tokenEnd > start) {
                start = Math.min(start, tokenStart);
                end = Math.max(end, tokenEnd);
            }
        }
    }

    const current = inspectFormattingAtRange(markup, start, end);
    const shouldAddToggle =
        op.kind === 'toggle'
            ? !(
                  (op.code === 'b' && current.bold) ||
                  (op.code === 'i' && current.italic) ||
                  (op.code === 'u' && current.underline) ||
                  (op.code === 's' && current.strike)
              )
            : false;

    const nextLines: ZaloRichLine[] = lines.map((line, idx) => {
        const range = ranges[idx];
        if (range.end <= start || range.start >= end) {
            return line;
        }
        const chars = lineToChars(line);
        const localStart = Math.max(0, start - range.start);
        const localEnd = Math.min(chars.length, end - range.start);

        const updatedChars = chars.map((item, charIdx) => {
            if (charIdx < localStart || charIdx >= localEnd) return item;
            let nextStyles = [...item.styles];

            if (op.kind === 'clear') {
                nextStyles = [];
            } else if (op.kind === 'toggle') {
                nextStyles = nextStyles.filter((code) => code !== op.code);
                if (shouldAddToggle) nextStyles.push(op.code);
            } else if (op.kind === 'fontSize') {
                nextStyles = nextStyles.filter((code) => !isZaloFontSizeCode(code));
                if (op.code !== 'f_15') nextStyles.push(op.code);
            } else if (op.kind === 'color') {
                nextStyles = nextStyles.filter((code) => !isZaloColorCode(code));
                if (op.code !== 'c_050a19') nextStyles.push(op.code);
            }

            return { ch: item.ch, styles: normalizeInlineZaloStyles(nextStyles) };
        });

        return {
            ...(op.kind === 'clear' ? {} : { listStyle: line.listStyle, indent: line.indent }),
            spans: charsToSpans(updatedChars),
        };
    });

    return serializeZaloRichLines(nextLines);
}

export type LineStyleOperation =
    | { readonly kind: 'toggleList'; readonly code: ZaloListStyleCode }
    | { readonly kind: 'indent'; readonly delta: 1 | -1 };

export function applyLineStyleToRange(
    markup: string,
    rawStart: number,
    rawEnd: number,
    op: LineStyleOperation,
): string {
    const lines = parseZaloRichMarkup(markup);
    const ranges = getLineRanges(lines);
    const start = Math.max(0, Math.min(rawStart, rawEnd));
    const end = Math.max(start, Math.max(rawStart, rawEnd));

    const affectedIndices: number[] = [];
    for (let i = 0; i < ranges.length; i += 1) {
        const range = ranges[i];
        const overlaps =
            start === end
                ? start >= range.start && start <= range.end
                : range.end >= start && range.start <= end;
        if (overlaps) affectedIndices.push(i);
    }
    if (affectedIndices.length === 0 && lines.length > 0) {
        affectedIndices.push(lines.length - 1);
    }
    const affectedSet = new Set(affectedIndices);

    const allAlreadyHaveList =
        op.kind === 'toggleList' &&
        affectedIndices.every((idx) => lines[idx].listStyle === op.code);

    const nextLines: ZaloRichLine[] = lines.map((line, idx) => {
        if (!affectedSet.has(idx)) return line;
        if (op.kind === 'toggleList') {
            return {
                ...line,
                listStyle: allAlreadyHaveList ? undefined : op.code,
            };
        }
        const currentLevel = line.indent ? ZALO_INDENT_STYLE_CODES.indexOf(line.indent) + 1 : 0;
        const nextLevel = Math.max(0, Math.min(5, currentLevel + op.delta));
        const nextIndent: ZaloIndentStyleCode | undefined =
            nextLevel > 0 ? ZALO_INDENT_STYLE_CODES[nextLevel - 1] : undefined;
        return {
            ...line,
            indent: nextIndent,
        };
    });

    return serializeZaloRichLines(nextLines);
}

export function insertTextAtOffset(
    markup: string,
    rawStart: number,
    rawEnd: number,
    insertion: string,
): { readonly markup: string; readonly caretOffset: number } {
    const lines = parseZaloRichMarkup(markup);
    const ranges = getLineRanges(lines);
    const start = Math.max(0, Math.min(rawStart, rawEnd));
    const end = Math.max(start, Math.max(rawStart, rawEnd));

    const firstLineIdx = Math.max(
        0,
        ranges.findIndex((r) => start >= r.start && start <= r.end),
    );
    const lastLineIdx = Math.max(
        firstLineIdx,
        ranges.findIndex((r) => end >= r.start && end <= r.end),
    );

    const firstLine = lines[firstLineIdx] ?? { spans: [] };
    const lastLine = lines[lastLineIdx] ?? firstLine;
    const firstChars = lineToChars(firstLine);
    const lastChars = lineToChars(lastLine);

    const localStart = Math.max(0, Math.min(firstChars.length, start - (ranges[firstLineIdx]?.start ?? 0)));
    const localEnd = Math.max(0, Math.min(lastChars.length, end - (ranges[lastLineIdx]?.start ?? 0)));

    const inheritStyles =
        localStart > 0
            ? firstChars[localStart - 1].styles
            : firstChars[localStart]?.styles ?? [];

    const insertedParts = insertion.replace(/\r\n?/g, '\n').split('\n');
    const beforeChars = firstChars.slice(0, localStart);
    const afterChars = lastChars.slice(localEnd);

    const replacementLines: ZaloRichLine[] = insertedParts.map((part, partIdx) => {
        const insertedChars: StyledChar[] = Array.from(part).map((ch) => ({
            ch,
            styles: inheritStyles,
        }));
        const lineChars = [
            ...(partIdx === 0 ? beforeChars : []),
            ...insertedChars,
            ...(partIdx === insertedParts.length - 1 ? afterChars : []),
        ];
        return {
            listStyle: partIdx === 0 ? firstLine.listStyle : lastLine.listStyle,
            indent: partIdx === 0 ? firstLine.indent : lastLine.indent,
            spans: charsToSpans(lineChars),
        };
    });

    const nextLines = [
        ...lines.slice(0, firstLineIdx),
        ...replacementLines,
        ...lines.slice(lastLineIdx + 1),
    ];

    return {
        markup: serializeZaloRichLines(nextLines),
        caretOffset: start + insertion.length,
    };
}
