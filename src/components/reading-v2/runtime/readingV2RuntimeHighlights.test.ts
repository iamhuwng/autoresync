import { describe, expect, it, vi } from 'vitest';
import {
  capturePassageSelectionHighlights,
  closestReadingV2TextAnchor,
  textOffsetWithinElement,
} from './readingV2RuntimeHighlights';

describe('readingV2RuntimeHighlights', () => {
  it('captures single-paragraph and multi-paragraph passage highlight ranges and clears selection', () => {
    const passage = document.createElement('article');
    passage.className = 'reading-v2-runtime__passage';
    passage.innerHTML = `
      <p><span data-reading-v2-text-anchor="p-1">First paragraph text</span></p>
      <p><span data-reading-v2-text-anchor="p-2">Second paragraph text</span></p>
    `;
    document.body.appendChild(passage);

    try {
      const p1Span = passage.querySelector<HTMLElement>('[data-reading-v2-text-anchor="p-1"]')!;
      const p2Span = passage.querySelector<HTMLElement>('[data-reading-v2-text-anchor="p-2"]')!;
      const p1Text = p1Span.firstChild!;
      const p2Text = p2Span.firstChild!;

      expect(closestReadingV2TextAnchor(p1Text)).toBe(p1Span);
      expect(textOffsetWithinElement(p1Span, p1Text, 5)).toBe(5);

      const range = document.createRange();
      range.setStart(p1Text, 6);
      range.setEnd(p2Text, 6);

      const removeAllRanges = vi.fn();
      const fakeSelection = {
        anchorNode: p1Text,
        rangeCount: 1,
        toString: () => 'paragraph text Second',
        getRangeAt: () => range,
        removeAllRanges,
      } as unknown as Selection;

      const highlights = capturePassageSelectionHighlights(fakeSelection, 'stim-1', '#fff59d', 12345);
      expect(highlights).toEqual([
        {
          id: 'highlight-12345-paragraph te-0',
          text: 'paragraph text',
          color: '#fff59d',
          stimulusId: 'stim-1',
          paragraphAnchorId: 'p-1',
          startOffset: 6,
          endOffset: 20,
        },
        {
          id: 'highlight-12345-paragraph te-1',
          text: 'Second',
          color: '#fff59d',
          stimulusId: 'stim-1',
          paragraphAnchorId: 'p-2',
          startOffset: 0,
          endOffset: 6,
        },
      ]);
      expect(removeAllRanges).toHaveBeenCalledTimes(1);
    } finally {
      passage.remove();
    }
  });

  it('ignores selections shorter than 2 characters or without ranges', () => {
    const removeAllRanges = vi.fn();
    const shortSelection = {
      rangeCount: 1,
      toString: () => 'a',
      getRangeAt: vi.fn(),
      removeAllRanges,
    } as unknown as Selection;

    expect(capturePassageSelectionHighlights(null, 'stim-1', '#fff59d')).toEqual([]);
    expect(capturePassageSelectionHighlights(shortSelection, 'stim-1', '#fff59d')).toEqual([]);
    expect(removeAllRanges).not.toHaveBeenCalled();
  });
});
