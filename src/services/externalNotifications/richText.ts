/**
 * Zalo Bot Platform Rich Text Schema, Parser, Serializer & `text_styles` Compiler
 *
 * Strictly aligned with official Zalo Bot Platform `sendMessage` documentation
 * (`https://bot.zaloplatforms.com/docs/apis/sendMessage/`):
 * - Inline styles: `b`, `i`, `u`, `s`
 * - Font sizes: `f_13` (Small), `f_15` (Normal), `f_18` (Large), `f_20` (Extra Large)
 * - Text colors: `c_050a19` (Default), `c_15a85f` (Green), `c_f7b503` (Yellow),
 *                `c_f27806` (Orange), `c_db342e` (Red)
 * - Lists: `lst_1` (Unordered), `lst_2` (Ordered)
 * - Indentation: `ind_1` .. `ind_5`
 *
 * Pure TypeScript (zero DOM / `innerHTML` dependencies) so client preview, editor,
 * unit tests, Node local worker, and Cloudflare Workers compile identical UTF-16
 * `start`/`len` style runs.
 */

export const ZALO_INLINE_STYLE_CODES = ['b', 'i', 'u', 's'] as const;
export type ZaloInlineStyleCode = (typeof ZALO_INLINE_STYLE_CODES)[number];

export const ZALO_FONT_SIZE_CODES = ['f_13', 'f_15', 'f_18', 'f_20'] as const;
export type ZaloFontSizeCode = (typeof ZALO_FONT_SIZE_CODES)[number];

export const ZALO_COLOR_CODES = [
    'c_050a19',
    'c_15a85f',
    'c_f7b503',
    'c_f27806',
    'c_db342e',
] as const;
export type ZaloColorCode = (typeof ZALO_COLOR_CODES)[number];

export const ZALO_LIST_STYLE_CODES = ['lst_1', 'lst_2'] as const;
export type ZaloListStyleCode = (typeof ZALO_LIST_STYLE_CODES)[number];

export const ZALO_INDENT_STYLE_CODES = [
    'ind_1',
    'ind_2',
    'ind_3',
    'ind_4',
    'ind_5',
] as const;
export type ZaloIndentStyleCode = (typeof ZALO_INDENT_STYLE_CODES)[number];

export type ZaloStyleCode =
    | ZaloInlineStyleCode
    | ZaloFontSizeCode
    | ZaloColorCode
    | ZaloListStyleCode
    | ZaloIndentStyleCode;

export interface ZaloFontSizeOption {
    readonly code: ZaloFontSizeCode;
    readonly label: string;
    readonly shortLabel: string;
    readonly px: number;
}

export const ZALO_FONT_SIZE_OPTIONS: readonly ZaloFontSizeOption[] = [
    { code: 'f_13', label: 'Small (13px)', shortLabel: 'Small', px: 13 },
    { code: 'f_15', label: 'Normal (15px)', shortLabel: 'Normal', px: 15 },
    { code: 'f_18', label: 'Large (18px)', shortLabel: 'Large', px: 18 },
    { code: 'f_20', label: 'Extra large (20px)', shortLabel: 'XL', px: 20 },
];

export interface ZaloColorOption {
    readonly code: ZaloColorCode;
    readonly label: string;
    readonly hex: string;
}

export const ZALO_COLOR_OPTIONS: readonly ZaloColorOption[] = [
    { code: 'c_050a19', label: 'Default', hex: '#050a19' },
    { code: 'c_15a85f', label: 'Green', hex: '#15a85f' },
    { code: 'c_f7b503', label: 'Yellow', hex: '#f7b503' },
    { code: 'c_f27806', label: 'Orange', hex: '#f27806' },
    { code: 'c_db342e', label: 'Red', hex: '#db342e' },
];

export interface ZaloTextStyleRun {
    readonly start: number;
    readonly len: number;
    readonly st: readonly ZaloStyleCode[];
}

export interface ZaloRichSpan {
    readonly text: string;
    readonly styles: readonly ZaloStyleCode[];
}

export interface ZaloRichLine {
    readonly listStyle?: ZaloListStyleCode;
    readonly indent?: ZaloIndentStyleCode;
    readonly spans: readonly ZaloRichSpan[];
}

export interface CompiledZaloRichText {
    readonly text: string;
    readonly textStyles: readonly ZaloTextStyleRun[];
    readonly lines: readonly ZaloRichLine[];
    readonly hasFormatting: boolean;
}

const INLINE_SET: ReadonlySet<string> = new Set(ZALO_INLINE_STYLE_CODES);
const FONT_SET: ReadonlySet<string> = new Set(ZALO_FONT_SIZE_CODES);
const COLOR_SET: ReadonlySet<string> = new Set(ZALO_COLOR_CODES);
const LIST_SET: ReadonlySet<string> = new Set(ZALO_LIST_STYLE_CODES);
const INDENT_SET: ReadonlySet<string> = new Set(ZALO_INDENT_STYLE_CODES);

const ALL_STYLE_SET: ReadonlySet<string> = new Set([
    ...ZALO_INLINE_STYLE_CODES,
    ...ZALO_FONT_SIZE_CODES,
    ...ZALO_COLOR_CODES,
    ...ZALO_LIST_STYLE_CODES,
    ...ZALO_INDENT_STYLE_CODES,
]);

const RICH_MARKUP_DETECT = /<z(?:-line)?\s+st="[a-z0-9_,]+">/i;
const LINE_TAG_PATTERN = /^<z-line\s+st="([a-z0-9_,]+)">([\s\S]*)<\/z-line>$/i;
const INLINE_TAG_PATTERN = /<z\s+st="([a-z0-9_,]+)">|<\/z>/gi;

export function isZaloStyleCode(value: string): value is ZaloStyleCode {
    return ALL_STYLE_SET.has(value);
}

export function isZaloInlineStyleCode(value: string): value is ZaloInlineStyleCode {
    return INLINE_SET.has(value);
}

export function isZaloFontSizeCode(value: string): value is ZaloFontSizeCode {
    return FONT_SET.has(value);
}

export function isZaloColorCode(value: string): value is ZaloColorCode {
    return COLOR_SET.has(value);
}

export function isZaloListStyleCode(value: string): value is ZaloListStyleCode {
    return LIST_SET.has(value);
}

export function isZaloIndentStyleCode(value: string): value is ZaloIndentStyleCode {
    return INDENT_SET.has(value);
}

export function getZaloColorHex(code: ZaloColorCode | undefined): string | undefined {
    if (!code) return undefined;
    return ZALO_COLOR_OPTIONS.find((item) => item.code === code)?.hex;
}

export function getZaloFontSizePx(code: ZaloFontSizeCode | undefined): number | undefined {
    if (!code) return undefined;
    return ZALO_FONT_SIZE_OPTIONS.find((item) => item.code === code)?.px;
}

export function hasZaloRichMarkup(value: string): boolean {
    return RICH_MARKUP_DETECT.test(value);
}

/**
 * Normalizes a list of inline Zalo style codes into a deterministic, deduplicated order
 * (inline toggles -> font size -> color) and drops defaults (`f_15`, `c_050a19`) and invalid codes.
 */
export function normalizeInlineZaloStyles(codes: readonly string[]): ZaloStyleCode[] {
    const inline = new Set<ZaloInlineStyleCode>();
    let fontSize: ZaloFontSizeCode | undefined;
    let color: ZaloColorCode | undefined;

    for (const raw of codes) {
        const code = raw.trim();
        if (isZaloInlineStyleCode(code)) {
            inline.add(code);
        } else if (isZaloFontSizeCode(code)) {
            fontSize = code === 'f_15' ? undefined : code;
        } else if (isZaloColorCode(code)) {
            color = code === 'c_050a19' ? undefined : code;
        }
    }

    const result: ZaloStyleCode[] = [];
    for (const code of ZALO_INLINE_STYLE_CODES) {
        if (inline.has(code)) result.push(code);
    }
    if (fontSize) result.push(fontSize);
    if (color) result.push(color);
    return result;
}

function escapeRichText(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function unescapeRichText(value: string): string {
    return value
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');
}

function mergeAdjacentSpans(spans: readonly ZaloRichSpan[]): ZaloRichSpan[] {
    const merged: ZaloRichSpan[] = [];
    for (const span of spans) {
        if (!span.text) continue;
        const normalizedStyles = normalizeInlineZaloStyles(span.styles);
        const last = merged[merged.length - 1];
        if (
            last &&
            last.styles.length === normalizedStyles.length &&
            last.styles.every((code, idx) => code === normalizedStyles[idx])
        ) {
            merged[merged.length - 1] = {
                text: last.text + span.text,
                styles: last.styles,
            };
        } else {
            merged.push({ text: span.text, styles: normalizedStyles });
        }
    }
    return merged;
}

function parseInlineMarkup(raw: string, isRich: boolean): ZaloRichSpan[] {
    if (!isRich) {
        return raw.length > 0 ? [{ text: raw, styles: [] }] : [];
    }

    const stack: ZaloStyleCode[][] = [];
    const spans: ZaloRichSpan[] = [];
    let cursor = 0;

    INLINE_TAG_PATTERN.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = INLINE_TAG_PATTERN.exec(raw)) !== null) {
        if (match.index > cursor) {
            const segment = unescapeRichText(raw.slice(cursor, match.index));
            if (segment.length > 0) {
                spans.push({
                    text: segment,
                    styles: normalizeInlineZaloStyles(stack.flat()),
                });
            }
        }

        if (match[1] !== undefined) {
            const parsedCodes = normalizeInlineZaloStyles(match[1].split(','));
            stack.push(parsedCodes);
        } else if (stack.length > 0) {
            stack.pop();
        }
        cursor = match.index + match[0].length;
    }

    if (cursor < raw.length) {
        const tail = unescapeRichText(raw.slice(cursor));
        if (tail.length > 0) {
            spans.push({
                text: tail,
                styles: normalizeInlineZaloStyles(stack.flat()),
            });
        }
    }

    return mergeAdjacentSpans(spans);
}

/**
 * Parses either plain text or canonical `<z>` / `<z-line>` rich markup into structured lines.
 */
export function parseZaloRichMarkup(input: string): ZaloRichLine[] {
    const normalizedNewlines = input.replace(/\r\n?/g, '\n');
    const isRich = hasZaloRichMarkup(normalizedNewlines);
    const rawLines = normalizedNewlines.split('\n');

    return rawLines.map((rawLine) => {
        if (!isRich) {
            return { spans: rawLine.length > 0 ? [{ text: rawLine, styles: [] }] : [] };
        }

        const lineMatch = LINE_TAG_PATTERN.exec(rawLine);
        let listStyle: ZaloListStyleCode | undefined;
        let indent: ZaloIndentStyleCode | undefined;
        let inner = rawLine;

        if (lineMatch) {
            inner = lineMatch[2];
            for (const rawCode of lineMatch[1].split(',')) {
                const code = rawCode.trim();
                if (isZaloListStyleCode(code)) listStyle = code;
                else if (isZaloIndentStyleCode(code)) indent = code;
            }
        }

        return {
            ...(listStyle ? { listStyle } : {}),
            ...(indent ? { indent } : {}),
            spans: parseInlineMarkup(inner, true),
        };
    });
}

/**
 * Serializes structured lines back into compact canonical markup.
 * Returns plain text if no line or inline formatting is present.
 */
export function serializeZaloRichLines(lines: readonly ZaloRichLine[]): string {
    const cleaned = lines.flatMap(({ spans, ...lineStyle }) => {
        const splitLines: ZaloRichLine[] = [];
        let current: ZaloRichSpan[] = [];
        for (const span of spans) {
            const parts = span.text.split(/\r\n?|\n/);
            for (const [index, text] of parts.entries()) {
                if (index > 0) {
                    splitLines.push({ ...lineStyle, spans: mergeAdjacentSpans(current) });
                    current = [];
                }
                if (text) current.push({ ...span, text });
            }
        }
        splitLines.push({ ...lineStyle, spans: mergeAdjacentSpans(current) });
        return splitLines;
    });

    const hasAnyFormatting = cleaned.some(
        (line) =>
            Boolean(line.listStyle) ||
            Boolean(line.indent) ||
            line.spans.some((span) => span.styles.length > 0),
    );

    if (!hasAnyFormatting) {
        return cleaned
            .map((line) => line.spans.map((span) => span.text).join(''))
            .join('\n');
    }

    return cleaned
        .map((line) => {
            const inner = line.spans
                .map((span) => {
                    const escaped = escapeRichText(span.text);
                    if (span.styles.length === 0) return escaped;
                    return `<z st="${span.styles.join(',')}">${escaped}</z>`;
                })
                .join('');

            const lineCodes: ZaloStyleCode[] = [];
            if (line.listStyle) lineCodes.push(line.listStyle);
            if (line.indent) lineCodes.push(line.indent);
            if (lineCodes.length === 0) return inner;
            return `<z-line st="${lineCodes.join(',')}">${inner}</z-line>`;
        })
        .join('\n');
}

/**
 * Compiles canonical markup (or plain text) into exact plain `text` + UTF-16 `textStyles`
 * ready for Zalo Bot Platform `sendMessage`.
 */
export function compileZaloRichText(input: string): CompiledZaloRichText {
    const lines = parseZaloRichMarkup(input);
    const textParts: string[] = [];
    const textStyles: ZaloTextStyleRun[] = [];
    let offset = 0;

    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        const lineStart = offset;
        let lineText = '';

        for (const span of line.spans) {
            const spanStart = offset;
            lineText += span.text;
            offset += span.text.length;
            if (span.styles.length > 0 && span.text.length > 0) {
                textStyles.push({
                    start: spanStart,
                    len: span.text.length,
                    st: [...span.styles],
                });
            }
        }

        const lineLen = lineText.length;
        const blockCodes: ZaloStyleCode[] = [];
        if (line.listStyle) blockCodes.push(line.listStyle);
        if (line.indent) blockCodes.push(line.indent);
        if (blockCodes.length > 0 && lineLen > 0) {
            textStyles.push({
                start: lineStart,
                len: lineLen,
                st: blockCodes,
            });
        }

        textParts.push(lineText);
        if (i < lines.length - 1) {
            offset += 1; // '\n' is 1 UTF-16 code unit
        }
    }

    const rawPlainText = textParts.join('\n');
    const leadingWhitespace = rawPlainText.length - rawPlainText.trimStart().length;
    const trimmedText = rawPlainText.trim();
    const maxLen = trimmedText.length;

    const adjustedStyles: ZaloTextStyleRun[] = [];
    for (const run of textStyles) {
        const start = Math.max(0, run.start - leadingWhitespace);
        const end = Math.min(maxLen, run.start + run.len - leadingWhitespace);
        const len = end - start;
        if (len > 0 && run.st.length > 0) {
            adjustedStyles.push({ start, len, st: run.st });
        }
    }

    return {
        text: trimmedText,
        textStyles: adjustedStyles,
        lines,
        hasFormatting: adjustedStyles.length > 0,
    };
}

/**
 * Strips all canonical Zalo rich markup and returns plain text.
 */
export function stripZaloRichMarkup(input: string): string {
    return compileZaloRichText(input).text;
}
