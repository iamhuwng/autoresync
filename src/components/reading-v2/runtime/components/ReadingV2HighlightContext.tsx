import { createContext, useContext, useMemo, type ReactNode } from 'react';
import {
  ReadingV2FormattedText,
  type ReadingV2TextHighlight,
} from '../../shared/ReadingV2FormattedText';
import type { PassageHighlight } from '../readingV2Runtime.types';
import { getHighlightNodeKey } from '../readingV2RuntimeHighlights';

interface ReadingV2HighlightContextValue {
  readonly highlightsByNode: ReadonlyMap<string, readonly PassageHighlight[]>;
  readonly getNodeHighlights: (nodeId: string) => readonly ReadingV2TextHighlight[];
}

const EMPTY_HIGHLIGHTS: readonly PassageHighlight[] = [];
const EMPTY_MAP = new Map<string, readonly PassageHighlight[]>();

const ReadingV2HighlightContext = createContext<ReadingV2HighlightContextValue>({
  highlightsByNode: EMPTY_MAP,
  getNodeHighlights: () => EMPTY_HIGHLIGHTS,
});

export interface ReadingV2HighlightProviderProps {
  readonly highlights: readonly PassageHighlight[];
  readonly children: ReactNode;
}

export function ReadingV2HighlightProvider({
  highlights,
  children,
}: ReadingV2HighlightProviderProps) {
  const value = useMemo<ReadingV2HighlightContextValue>(() => {
    const byNode = new Map<string, PassageHighlight[]>();
    for (const highlight of highlights) {
      const key = getHighlightNodeKey(highlight);
      const list = byNode.get(key);
      if (list) {
        list.push(highlight);
      } else {
        byNode.set(key, [highlight]);
      }
    }
    return {
      highlightsByNode: byNode,
      getNodeHighlights: (nodeId: string) => byNode.get(nodeId) ?? EMPTY_HIGHLIGHTS,
    };
  }, [highlights]);

  return (
    <ReadingV2HighlightContext.Provider value={value}>
      {children}
    </ReadingV2HighlightContext.Provider>
  );
}

export function useReadingV2HighlightContext(): ReadingV2HighlightContextValue {
  return useContext(ReadingV2HighlightContext);
}

export interface HighlightableRuntimeTextProps {
  readonly nodeId: string;
  readonly text: string;
  readonly preserveLineBreaks?: boolean;
}

export function HighlightableRuntimeText({
  nodeId,
  text,
  preserveLineBreaks = false,
}: HighlightableRuntimeTextProps) {
  const { getNodeHighlights } = useReadingV2HighlightContext();
  return (
    <span data-reading-v2-text-anchor={nodeId} data-highlight-node-id={nodeId}>
      <ReadingV2FormattedText
        text={text}
        highlights={getNodeHighlights(nodeId)}
        preserveLineBreaks={preserveLineBreaks}
      />
    </span>
  );
}
