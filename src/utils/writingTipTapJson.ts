export interface TipTapJsonDocument {
    type: 'doc';
    content: TipTapBlockNode[];
}

export interface TipTapBlockNode {
    type: string;
    attrs?: Record<string, unknown>;
    content?: TipTapInlineNode[];
}

export interface TipTapInlineNode {
    type: string;
    text?: string;
    marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
    attrs?: Record<string, unknown>;
    content?: TipTapInlineNode[];
}

export interface ProseMirrorLikeDoc {
    type?: string | { name?: string };
    content?: unknown;
    descendants?: (
        callback: (
            node: {
                isText?: boolean;
                isTextblock?: boolean;
                type?: { name?: string };
                text?: string;
                nodeSize?: number;
            },
            pos: number,
        ) => boolean | void,
    ) => void;
}

export interface PlainTextToDocSegment {
    plainStart: number;
    plainEnd: number;
    docStart: number;
    docEnd: number;
    text: string;
}

export interface MappedDocRange {
    from: number;
    to: number;
    matchedText: string;
}

export function convertTextToTipTapJson(text: string): TipTapJsonDocument {
    const normalized = text.replace(/\r\n?/g, '\n');
    return {
        type: 'doc',
        content: normalized.split('\n').map((line) => ({
            type: 'paragraph',
            content: line.length > 0
                ? [{ type: 'text', text: line }]
                : [],
        })),
    };
}

function isProseMirrorNode(value: unknown): value is Required<Pick<ProseMirrorLikeDoc, 'descendants'>> {
    return Boolean(value && typeof value === 'object' && typeof (value as ProseMirrorLikeDoc).descendants === 'function');
}

/**
 * Walks either a live ProseMirror `doc` node OR a serialized TipTap JSON document
 * and builds a lossless segment map between 0-based plain-text offsets (paragraphs joined by `\n`)
 * and exact ProseMirror document positions.
 */
export function buildPlainTextDocMap(
    doc: ProseMirrorLikeDoc | TipTapJsonDocument | Record<string, unknown> | null | undefined,
): { plainText: string; segments: PlainTextToDocSegment[] } {
    if (!doc || typeof doc !== 'object') {
        return { plainText: '', segments: [] };
    }

    const segments: PlainTextToDocSegment[] = [];
    const plainChunks: string[] = [];
    let plainOffset = 0;

    if (isProseMirrorNode(doc)) {
        let seenTextblock = false;
        doc.descendants((node, pos) => {
            if (node.isTextblock) {
                if (seenTextblock) {
                    plainChunks.push('\n');
                    plainOffset += 1;
                }
                seenTextblock = true;
                return true;
            }
            if (node.isText && typeof node.text === 'string' && node.text.length > 0) {
                const text = node.text;
                segments.push({
                    plainStart: plainOffset,
                    plainEnd: plainOffset + text.length,
                    docStart: pos,
                    docEnd: pos + text.length,
                    text,
                });
                plainChunks.push(text);
                plainOffset += text.length;
                return false;
            }
            if (node.type?.name === 'hardBreak') {
                segments.push({
                    plainStart: plainOffset,
                    plainEnd: plainOffset + 1,
                    docStart: pos,
                    docEnd: pos + (node.nodeSize ?? 1),
                    text: '\n',
                });
                plainChunks.push('\n');
                plainOffset += 1;
                return false;
            }
            return true;
        });

        return {
            plainText: plainChunks.join(''),
            segments,
        };
    }

    const jsonDoc = doc as { content?: TipTapBlockNode[] };
    const blocks = Array.isArray(jsonDoc.content) ? jsonDoc.content : [];
    let docPos = 0;

    const walkInline = (nodes: TipTapInlineNode[] | undefined) => {
        if (!Array.isArray(nodes)) return;
        for (const child of nodes) {
            if (!child || typeof child !== 'object') continue;
            if (child.type === 'text' && typeof child.text === 'string') {
                const len = child.text.length;
                if (len > 0) {
                    segments.push({
                        plainStart: plainOffset,
                        plainEnd: plainOffset + len,
                        docStart: docPos,
                        docEnd: docPos + len,
                        text: child.text,
                    });
                    plainChunks.push(child.text);
                    plainOffset += len;
                    docPos += len;
                }
            } else if (child.type === 'hardBreak') {
                segments.push({
                    plainStart: plainOffset,
                    plainEnd: plainOffset + 1,
                    docStart: docPos,
                    docEnd: docPos + 1,
                    text: '\n',
                });
                plainChunks.push('\n');
                plainOffset += 1;
                docPos += 1;
            } else if (Array.isArray(child.content)) {
                docPos += 1;
                walkInline(child.content);
                docPos += 1;
            } else {
                docPos += 1;
            }
        }
    };

    blocks.forEach((block, index) => {
        if (index > 0) {
            plainChunks.push('\n');
            plainOffset += 1;
        }
        docPos += 1; // opening block token
        walkInline(block.content);
        docPos += 1; // closing block token
    });

    return {
        plainText: plainChunks.join(''),
        segments,
    };
}

export function extractPlainTextFromTipTapDoc(
    doc: ProseMirrorLikeDoc | TipTapJsonDocument | Record<string, unknown> | null | undefined,
): string {
    return buildPlainTextDocMap(doc).plainText;
}

function resolvePlainOffsetToDocPos(
    segments: PlainTextToDocSegment[],
    plainOffset: number,
    bias: 'start' | 'end',
): number | null {
    for (const seg of segments) {
        if (bias === 'start') {
            if (plainOffset >= seg.plainStart && plainOffset < seg.plainEnd) {
                return seg.docStart + (plainOffset - seg.plainStart);
            }
        } else if (plainOffset > seg.plainStart && plainOffset <= seg.plainEnd) {
            return seg.docStart + (plainOffset - seg.plainStart);
        }
    }

    // Boundary fallback when offset sits at exact edge of a segment (e.g. newline between paragraphs)
    if (bias === 'start') {
        const nextSeg = segments.find((seg) => seg.plainStart >= plainOffset);
        if (nextSeg) return nextSeg.docStart;
    } else {
        for (let i = segments.length - 1; i >= 0; i -= 1) {
            if (segments[i].plainEnd <= plainOffset) {
                return segments[i].docEnd;
            }
        }
    }

    return null;
}

function normalizeComparableAnchor(value: string): string {
    return value.replace(/\r\n?/g, '\n').replace(/\s+/g, ' ').trim();
}

/**
 * Maps a 0-based plain-text range `[plainFrom, plainTo)` (as produced by AI suggestion anchoring)
 * into an exact ProseMirror document range `{ from, to }`.
 *
 * When `expectedAnchorText` is supplied, validates the mapped substring against the anchor text
 * and performs a bounded proximity search (±96 chars) if minor whitespace/edit drift occurred.
 * Returns `null` if the range cannot be resolved safely.
 */
export function mapPlainTextRangeToDocRange(
    doc: ProseMirrorLikeDoc | TipTapJsonDocument | Record<string, unknown> | null | undefined,
    plainFrom: number,
    plainTo: number,
    expectedAnchorText?: string,
): MappedDocRange | null {
    if (!Number.isFinite(plainFrom) || !Number.isFinite(plainTo) || plainTo <= plainFrom || plainFrom < 0) {
        return null;
    }

    const { plainText, segments } = buildPlainTextDocMap(doc);
    if (segments.length === 0 || plainText.length === 0) {
        return null;
    }

    let resolvedPlainFrom = plainFrom;
    let resolvedPlainTo = plainTo;
    const expectedTrimmed = expectedAnchorText?.trim();

    if (expectedTrimmed) {
        const directSlice = plainText.slice(plainFrom, plainTo);
        const directMatches = directSlice === expectedAnchorText
            || normalizeComparableAnchor(directSlice) === normalizeComparableAnchor(expectedTrimmed);

        if (!directMatches) {
            // Search nearby window first, then exact match across document if unique
            const windowRadius = 96;
            const searchStart = Math.max(0, plainFrom - windowRadius);
            const searchEnd = Math.min(plainText.length, plainTo + windowRadius);
            const windowText = plainText.slice(searchStart, searchEnd);
            const exactLocalIdx = windowText.indexOf(expectedAnchorText!);
            const trimmedLocalIdx = exactLocalIdx >= 0 ? exactLocalIdx : windowText.indexOf(expectedTrimmed);

            if (trimmedLocalIdx >= 0) {
                const matchText = exactLocalIdx >= 0 ? expectedAnchorText! : expectedTrimmed;
                resolvedPlainFrom = searchStart + trimmedLocalIdx;
                resolvedPlainTo = resolvedPlainFrom + matchText.length;
            } else {
                const firstGlobal = plainText.indexOf(expectedTrimmed);
                const lastGlobal = firstGlobal >= 0 ? plainText.lastIndexOf(expectedTrimmed) : -1;
                if (firstGlobal >= 0 && firstGlobal === lastGlobal) {
                    resolvedPlainFrom = firstGlobal;
                    resolvedPlainTo = firstGlobal + expectedTrimmed.length;
                } else {
                    return null;
                }
            }
        }
    }

    if (resolvedPlainTo > plainText.length) {
        return null;
    }

    const docFrom = resolvePlainOffsetToDocPos(segments, resolvedPlainFrom, 'start');
    const docTo = resolvePlainOffsetToDocPos(segments, resolvedPlainTo, 'end');
    if (docFrom === null || docTo === null || docTo <= docFrom) {
        return null;
    }

    return {
        from: docFrom,
        to: docTo,
        matchedText: plainText.slice(resolvedPlainFrom, resolvedPlainTo),
    };
}

/**
 * Inverse mapper: converts a ProseMirror `[docFrom, docTo)` range back into 0-based plain-text offsets.
 */
export function mapDocRangeToPlainTextRange(
    doc: ProseMirrorLikeDoc | TipTapJsonDocument | Record<string, unknown> | null | undefined,
    docFrom: number,
    docTo: number,
): { from: number; to: number; text: string } | null {
    if (!Number.isFinite(docFrom) || !Number.isFinite(docTo) || docTo <= docFrom || docFrom < 0) {
        return null;
    }

    const { plainText, segments } = buildPlainTextDocMap(doc);
    if (segments.length === 0) return null;

    let plainFrom: number | null = null;
    let plainTo: number | null = null;

    for (const seg of segments) {
        if (plainFrom === null && docFrom >= seg.docStart && docFrom < seg.docEnd) {
            plainFrom = seg.plainStart + (docFrom - seg.docStart);
        } else if (plainFrom === null && seg.docStart >= docFrom) {
            plainFrom = seg.plainStart;
        }
        if (docTo > seg.docStart && docTo <= seg.docEnd) {
            plainTo = seg.plainStart + (docTo - seg.docStart);
        } else if (seg.docEnd <= docTo) {
            plainTo = seg.plainEnd;
        }
    }

    if (plainFrom === null || plainTo === null || plainTo <= plainFrom) {
        return null;
    }

    return {
        from: plainFrom,
        to: plainTo,
        text: plainText.slice(plainFrom, plainTo),
    };
}
