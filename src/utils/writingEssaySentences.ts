const COMMON_ABBREVIATIONS = new Set([
    'mr.', 'mrs.', 'ms.', 'dr.', 'prof.', 'sr.', 'jr.', 'st.', 'vs.', 'etc.',
    'e.g.', 'i.e.', 'fig.', 'no.', 'vol.', 'dept.', 'approx.', 'inc.', 'ltd.',
    'u.s.', 'u.k.', 'u.n.', 'a.m.', 'p.m.',
]);

export interface SentenceSegment {
    index: number;
    text: string;
    start: number;
    end: number;
    paragraphIndex: number;
}

function endsWithAbbreviation(text: string, periodIndex: number): boolean {
    let start = periodIndex;
    while (start > 0 && !/\s/.test(text[start - 1] || '')) {
        start -= 1;
    }
    const token = text.slice(start, periodIndex + 1).replace(/^["'(\[]+/, '').toLowerCase();
    if (COMMON_ABBREVIATIONS.has(token)) {
        return true;
    }
    if (/^(?:[a-z]\.){1,4}$/i.test(token)) {
        return true;
    }
    return false;
}

/**
 * Pure sentence segmenter for IELTS writing essays.
 * Preserves exact character offsets into `essayText` (including CRLF newlines)
 * and avoids false splits after common English abbreviations (e.g., i.e., Dr., U.K.).
 */
export function segmentEssayIntoSentences(essayText: string): SentenceSegment[] {
    if (!essayText || !essayText.trim()) {
        return [];
    }

    const segments: SentenceSegment[] = [];
    const paragraphSeparator = /\r?\n[ \t]*\r?\n/g;
    const paragraphRanges: Array<{ start: number; end: number }> = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = paragraphSeparator.exec(essayText)) !== null) {
        paragraphRanges.push({ start: lastIndex, end: match.index });
        lastIndex = match.index + match[0].length;
    }
    paragraphRanges.push({ start: lastIndex, end: essayText.length });

    const punctuation = new Set(['.', '!', '?']);
    const closers = new Set(['"', '\'', ')', ']', '}', '\u201d']);

    paragraphRanges.forEach(({ start: paragraphStart, end: paragraphEnd }, paragraphIndex) => {
        let sentenceStart = paragraphStart;

        while (sentenceStart < paragraphEnd && /\s/.test(essayText[sentenceStart] || '')) {
            sentenceStart += 1;
        }

        for (let index = sentenceStart; index < paragraphEnd; index += 1) {
            const current = essayText[index] || '';
            if (!punctuation.has(current)) {
                continue;
            }

            if (current === '.' && index + 1 < paragraphEnd && endsWithAbbreviation(essayText, index)) {
                continue;
            }

            let sentenceEnd = index + 1;
            while (sentenceEnd < paragraphEnd && closers.has(essayText[sentenceEnd] || '')) {
                sentenceEnd += 1;
            }

            const nextChar = essayText[sentenceEnd];
            if (sentenceEnd < paragraphEnd && nextChar && !/\s/.test(nextChar)) {
                continue;
            }

            const text = essayText.slice(sentenceStart, sentenceEnd);
            if (text.trim()) {
                segments.push({
                    index: segments.length,
                    text,
                    start: sentenceStart,
                    end: sentenceEnd,
                    paragraphIndex,
                });
            }

            sentenceStart = sentenceEnd;
            while (sentenceStart < paragraphEnd && /\s/.test(essayText[sentenceStart] || '')) {
                sentenceStart += 1;
            }
            index = sentenceStart - 1;
        }

        if (sentenceStart < paragraphEnd) {
            const text = essayText.slice(sentenceStart, paragraphEnd);
            if (text.trim()) {
                segments.push({
                    index: segments.length,
                    text,
                    start: sentenceStart,
                    end: paragraphEnd,
                    paragraphIndex,
                });
            }
        }
    });

    return segments;
}
