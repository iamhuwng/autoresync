import type { PassageHighlight } from './readingV2Runtime.types';

export const closestReadingV2TextAnchor = (node: Node | null): HTMLElement | null => {
  const element = node instanceof HTMLElement ? node : node?.parentElement;
  return element?.closest<HTMLElement>('[data-reading-v2-text-anchor]') ?? null;
};

export const textOffsetWithinElement = (element: HTMLElement, node: Node, offset: number): number => {
  const range = document.createRange();
  range.selectNodeContents(element);
  range.setEnd(node, offset);
  return range.toString().length;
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

  const passage = selection.anchorNode?.parentElement?.closest<HTMLElement>('.reading-v2-runtime__passage');
  const textRoots = passage
    ? Array.from(passage.querySelectorAll<HTMLElement>('[data-reading-v2-text-anchor]'))
    : [];
  const startRoot = closestReadingV2TextAnchor(selection.getRangeAt(0).startContainer);
  const endRoot = closestReadingV2TextAnchor(selection.getRangeAt(0).endContainer);
  const startIndex = startRoot ? textRoots.indexOf(startRoot) : -1;
  const endIndex = endRoot ? textRoots.indexOf(endRoot) : -1;

  const captured: PassageHighlight[] = [];
  if (startIndex >= 0 && endIndex >= startIndex) {
    const range = selection.getRangeAt(0);
    const baseId = `highlight-${now}-${selectedText.slice(0, 12)}`;
    for (let index = startIndex; index <= endIndex; index += 1) {
      const root = textRoots[index];
      if (!root) {
        continue;
      }

      const rootText = root.textContent ?? '';
      const startOffset = index === startIndex
        ? textOffsetWithinElement(root, range.startContainer, range.startOffset)
        : 0;
      const endOffset = index === endIndex
        ? textOffsetWithinElement(root, range.endContainer, range.endOffset)
        : rootText.length;
      if (endOffset <= startOffset) {
        continue;
      }

      captured.push({
        id: `${baseId}-${index}`,
        text: rootText.slice(startOffset, endOffset),
        color: highlightColor,
        stimulusId,
        paragraphAnchorId: root.dataset.readingV2TextAnchor ?? `${stimulusId || 'stimulus'}-paragraph-${index}`,
        startOffset,
        endOffset,
      });
    }
  }

  selection.removeAllRanges();
  return captured;
};
