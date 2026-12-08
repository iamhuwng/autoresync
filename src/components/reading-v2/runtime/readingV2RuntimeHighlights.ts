import type { PassageHighlight } from './readingV2Runtime.types';

export const READING_V2_HIGHLIGHT_COLORS = ['#fff59d', '#b7f7c4', '#bfe8ff'] as const;

export const getHighlightNodeKey = (
  highlight: Pick<PassageHighlight, 'nodeId' | 'paragraphAnchorId'>,
): string => highlight.nodeId ?? highlight.paragraphAnchorId;

export const closestReadingV2TextAnchor = (node: Node | null): HTMLElement | null => {
  const element = node instanceof HTMLElement ? node : node?.parentElement;
  return element?.closest<HTMLElement>('[data-reading-v2-text-anchor], [data-highlight-node-id]') ?? null;
};

export const getAnchorNodeId = (element: HTMLElement): string | null =>
  element.dataset.highlightNodeId ?? element.dataset.readingV2TextAnchor ?? null;

export const textOffsetWithinElement = (element: HTMLElement, node: Node, offset: number): number => {
  const range = document.createRange();
  range.selectNodeContents(element);
  range.setEnd(node, offset);
  return range.toString().length;
};

/**
 * Merges overlapping or adjacent highlight ranges for the same node
 * so `<mark>` slices never overlap or duplicate text.
 */
export const mergeReadingV2Highlights = (
  existing: readonly PassageHighlight[],
  incoming: PassageHighlight,
): readonly PassageHighlight[] => {
  const targetKey = getHighlightNodeKey(incoming);
  const others = existing.filter((item) => getHighlightNodeKey(item) !== targetKey);
  const sameNode = [
    ...existing.filter((item) => getHighlightNodeKey(item) === targetKey),
    incoming,
  ].sort((a, b) => a.startOffset - b.startOffset || a.endOffset - b.endOffset);

  const merged: PassageHighlight[] = [];
  for (const current of sameNode) {
    const prev = merged[merged.length - 1];
    if (!prev || current.startOffset > prev.endOffset) {
      merged.push(current);
      continue;
    }

    const nextEnd = Math.max(prev.endOffset, current.endOffset);
    const nextText = nextEnd === prev.endOffset
      ? prev.text
      : prev.text + current.text.slice(Math.max(0, prev.endOffset - current.startOffset));
    const useIncomingColor = current.id === incoming.id || prev.id === incoming.id;
    merged[merged.length - 1] = {
      ...prev,
      color: useIncomingColor ? incoming.color : prev.color,
      endOffset: nextEnd,
      text: nextText,
    };
  }

  return [...others, ...merged];
};

export const captureSelectionHighlightRanges = (
  selection: Selection | null,
  container: HTMLElement | null,
  options: {
    readonly stimulusId: string;
    readonly color: string;
    readonly surface: 'passage' | 'questions';
    readonly minLength?: number;
  },
  now = Date.now(),
): readonly PassageHighlight[] => {
  const minLength = options.minLength ?? 1;
  const selectedText = selection?.toString().trim();
  if (
    !selection
    || !container
    || typeof selection.getRangeAt !== 'function'
    || selection.rangeCount < 1
    || !selectedText
    || selectedText.length < minLength
  ) {
    return [];
  }

  const range = selection.getRangeAt(0);
  if (!container.contains(range.commonAncestorContainer)) {
    return [];
  }

  const textRoots = Array.from(
    container.querySelectorAll<HTMLElement>('[data-reading-v2-text-anchor], [data-highlight-node-id]'),
  );
  const startRoot = closestReadingV2TextAnchor(range.startContainer);
  const endRoot = closestReadingV2TextAnchor(range.endContainer);
  const startIndex = startRoot ? textRoots.indexOf(startRoot) : -1;
  const endIndex = endRoot ? textRoots.indexOf(endRoot) : -1;

  if (startIndex < 0 || endIndex < startIndex) {
    return [];
  }

  const captured: PassageHighlight[] = [];
  const baseId = `highlight-${now}-${selectedText.slice(0, 12)}`;

  for (let index = startIndex; index <= endIndex; index += 1) {
    const root = textRoots[index];
    if (!root) {
      continue;
    }

    const rootText = root.textContent ?? '';
    const rawStart = index === startIndex
      ? textOffsetWithinElement(root, range.startContainer, range.startOffset)
      : 0;
    const rawEnd = index === endIndex
      ? textOffsetWithinElement(root, range.endContainer, range.endOffset)
      : rootText.length;

    if (rawEnd <= rawStart) {
      continue;
    }

    const slice = rootText.slice(rawStart, rawEnd);
    const trimmed = slice.trim();
    if (!trimmed) {
      continue;
    }

    const leadingSpaces = slice.length - slice.trimStart().length;
    const startOffset = rawStart + leadingSpaces;
    const endOffset = startOffset + trimmed.length;
    const anchorId = getAnchorNodeId(root) ?? `${options.stimulusId || 'stimulus'}-node-${index}`;

    captured.push({
      id: `${baseId}-${index}`,
      text: trimmed,
      color: options.color,
      stimulusId: options.stimulusId,
      paragraphAnchorId: anchorId,
      ...(options.surface === 'questions' ? { nodeId: anchorId } : {}),
      startOffset,
      endOffset,
    });
  }

  return captured;
};

export const capturePassageSelectionHighlights = (
  selection: Selection | null,
  stimulusId: string,
  highlightColor: string,
  now = Date.now(),
): readonly PassageHighlight[] => {
  const selectedText = selection?.toString().trim();
  if (!selection || typeof selection.getRangeAt !== 'function' || selection.rangeCount < 1 || !selectedText || selectedText.length < 2) {
    return [];
  }

  const passage = selection.anchorNode?.parentElement?.closest<HTMLElement>('.reading-v2-runtime__passage') ?? null;
  const captured = captureSelectionHighlightRanges(
    selection,
    passage,
    {
      stimulusId,
      color: highlightColor,
      surface: 'passage',
      minLength: 2,
    },
    now,
  );

  selection.removeAllRanges();
  return captured;
};
