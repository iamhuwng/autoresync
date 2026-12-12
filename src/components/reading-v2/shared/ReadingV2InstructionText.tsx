import type { ReactNode } from 'react';
import {
  ReadingV2FormattedText,
  type ReadingV2TextHighlight,
} from './ReadingV2FormattedText';

const VOCABULARY_LABELS = ['TRUE', 'FALSE', 'YES', 'NO', 'NOT GIVEN'] as const;
const WORD_LIMIT_PHRASE_PATTERN =
  /(NO MORE THAN (?:ONE|TWO|THREE|FOUR|FIVE|\d+) WORDS?(?: AND\/OR A NUMBER)?|(?:ONE|TWO|THREE|FOUR|FIVE|\d+) WORDS? AND\/OR A NUMBER|ONE WORD ONLY|TWO WORDS ONLY|THREE WORDS ONLY)/g;
const BOX_TARGET_PATTERN = /\b(box(?:es)? \d+(?:-\d+)?)\b/gi;
const LABEL_RANGE_PATTERN = /\b([A-Z](?:-[A-Z])?|[ivxlcdm]+(?:-[ivxlcdm]+)?)\b/g;

interface InstructionRule {
  readonly label: string;
  readonly text: string;
}

type InstructionSegment =
  | { readonly kind: 'paragraph'; readonly text: string }
  | { readonly kind: 'rules'; readonly rules: readonly InstructionRule[] };

const getVocabularyLabel = (line: string): string | undefined =>
  VOCABULARY_LABELS.find((candidate) => line.startsWith(`${candidate} `));

const toInstructionSegments = (text: string): readonly InstructionSegment[] => {
  const segments: InstructionSegment[] = [];
  let pendingRules: InstructionRule[] = [];

  const flushRules = () => {
    if (pendingRules.length === 0) {
      return;
    }
    segments.push({ kind: 'rules', rules: pendingRules });
    pendingRules = [];
  };

  text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .forEach((paragraph) => {
      paragraph
        .split(/\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .forEach((line) => {
          const label = getVocabularyLabel(line);

          if (label) {
            pendingRules.push({
              label,
              text: line.slice(label.length).trim(),
            });
            return;
          }

          flushRules();
          segments.push({ kind: 'paragraph', text: line });
        });
    });

  flushRules();
  return segments;
};

interface ReadingV2InstructionTextProps {
  readonly text: string;
  readonly nodeIdPrefix?: string;
  readonly getNodeHighlights?: (nodeId: string) => readonly ReadingV2TextHighlight[];
}

const shiftHighlights = (
  highlights: readonly ReadingV2TextHighlight[],
  offset: number,
  length: number,
): readonly ReadingV2TextHighlight[] => {
  if (highlights.length === 0) {
    return [];
  }
  const end = offset + length;
  return highlights
    .filter((hl) => typeof hl.startOffset !== 'number' || typeof hl.endOffset !== 'number'
      || (hl.endOffset > offset && hl.startOffset < end))
    .map((hl) => (typeof hl.startOffset === 'number' && typeof hl.endOffset === 'number'
      ? { ...hl, startOffset: Math.max(0, hl.startOffset - offset), endOffset: Math.min(length, hl.endOffset - offset) }
      : hl));
};

const renderWithStrongMatches = (
  text: string,
  pattern: RegExp,
  keyPrefix: string,
  highlights: readonly ReadingV2TextHighlight[] = [],
) => {
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let renderedOffset = 0;
  let match: RegExpExecArray | null;
  pattern.lastIndex = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > cursor) {
      const slice = text.slice(cursor, match.index);
      const renderedLen = slice.replace(/\*\*|__|`|<u>|<\/u>|<ins>|<\/ins>/g, '').length;
      nodes.push(
        <ReadingV2FormattedText
          key={`${keyPrefix}-text-${cursor}`}
          text={slice}
          highlights={shiftHighlights(highlights, renderedOffset, renderedLen)}
        />,
      );
      renderedOffset += renderedLen;
    }

    const strongText = match[0];
    nodes.push(
      <strong key={`${keyPrefix}-strong-${match.index}`}>
        <ReadingV2FormattedText
          text={strongText}
          highlights={shiftHighlights(highlights, renderedOffset, strongText.length)}
        />
      </strong>,
    );
    renderedOffset += strongText.length;
    cursor = match.index + strongText.length;
  }

  if (cursor < text.length) {
    const tail = text.slice(cursor);
    const renderedLen = tail.replace(/\*\*|__|`|<u>|<\/u>|<ins>|<\/ins>/g, '').length;
    nodes.push(
      <ReadingV2FormattedText
        key={`${keyPrefix}-text-${cursor}`}
        text={tail}
        highlights={shiftHighlights(highlights, renderedOffset, renderedLen)}
      />,
    );
  }

  return nodes.length > 0 ? nodes : <ReadingV2FormattedText text={text} highlights={highlights} />;
};

const renderInstructionLine = (
  line: string,
  key: string,
  highlights: readonly ReadingV2TextHighlight[] = [],
) => {
  WORD_LIMIT_PHRASE_PATTERN.lastIndex = 0;
  if (/^Choose\b/.test(line) && WORD_LIMIT_PHRASE_PATTERN.test(line)) {
    return renderWithStrongMatches(line, WORD_LIMIT_PHRASE_PATTERN, key, highlights);
  }

  if (/^Write\b/.test(line)) {
    const withBoxTargets = renderWithStrongMatches(line, BOX_TARGET_PATTERN, `${key}-boxes`, highlights);
    return <em>{withBoxTargets}</em>;
  }

  if (/^NB\b/.test(line)) {
    const tail = line.slice(2);
    return (
      <>
        <strong>
          <ReadingV2FormattedText text="NB" highlights={shiftHighlights(highlights, 0, 2)} />
        </strong>
        <em>
          <ReadingV2FormattedText text={tail} highlights={shiftHighlights(highlights, 2, tail.length)} />
        </em>
      </>
    );
  }

  if (/correct (?:letter|letters|number)/i.test(line)) {
    return renderWithStrongMatches(line, LABEL_RANGE_PATTERN, `${key}-labels`, highlights);
  }

  return <ReadingV2FormattedText text={line} highlights={highlights} />;
};

export function ReadingV2InstructionText({
  text,
  nodeIdPrefix,
  getNodeHighlights,
}: ReadingV2InstructionTextProps) {
  return (
    <>
      {toInstructionSegments(text).map((segment, index) => {
        if (segment.kind === 'rules') {
          return (
            <dl className="reading-v2-runtime__instruction-rules" key={`rules-${index}`}>
              {segment.rules.map((rule, ruleIndex) => {
                const labelNodeId = nodeIdPrefix ? `${nodeIdPrefix}-rule-dt-${index}-${ruleIndex}` : undefined;
                const ruleNodeId = nodeIdPrefix ? `${nodeIdPrefix}-rule-${index}-${ruleIndex}` : undefined;
                const labelHighlights = labelNodeId ? (getNodeHighlights?.(labelNodeId) ?? []) : [];
                const ruleHighlights = ruleNodeId ? (getNodeHighlights?.(ruleNodeId) ?? []) : [];
                return (
                  <div key={`${rule.label}-${rule.text}`} className="reading-v2-runtime__instruction-rule">
                    <dt data-reading-v2-text-anchor={labelNodeId} data-highlight-node-id={labelNodeId}>
                      <ReadingV2FormattedText text={rule.label} highlights={labelHighlights} />
                    </dt>
                    <dd data-reading-v2-text-anchor={ruleNodeId} data-highlight-node-id={ruleNodeId}>
                      <ReadingV2FormattedText text={rule.text} highlights={ruleHighlights} />
                    </dd>
                  </div>
                );
              })}
            </dl>
          );
        }

        const lineNodeId = nodeIdPrefix ? `${nodeIdPrefix}-line-${index}` : undefined;
        const lineHighlights = lineNodeId ? (getNodeHighlights?.(lineNodeId) ?? []) : [];
        return (
          <p
            className="reading-v2-runtime__instruction-line"
            key={`line-${index}-${segment.text.slice(0, 20)}`}
            data-reading-v2-text-anchor={lineNodeId}
            data-highlight-node-id={lineNodeId}
          >
            {renderInstructionLine(segment.text, `instruction-${index}`, lineHighlights)}
          </p>
        );
      })}
    </>
  );
}
