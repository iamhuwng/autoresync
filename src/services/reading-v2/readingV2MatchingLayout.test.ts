import { describe, expect, it } from 'vitest';
import {
  isReadingV2MatrixCapableTaskType,
  parseReadingV2MatchingLayout,
  serializeReadingV2MatchingLayout,
} from './readingV2MatchingLayout';

describe('readingV2MatchingLayout', () => {
  it('identifies matrix-capable matching task types and excludes matching-headings', () => {
    expect(isReadingV2MatrixCapableTaskType('matching-information')).toBe(true);
    expect(isReadingV2MatrixCapableTaskType('matching-features')).toBe(true);
    expect(isReadingV2MatrixCapableTaskType('matching-sentence-endings')).toBe(true);
    expect(isReadingV2MatrixCapableTaskType('matching-headings')).toBe(false);
    expect(isReadingV2MatrixCapableTaskType('multiple-choice')).toBe(false);
    expect(isReadingV2MatrixCapableTaskType(undefined)).toBe(false);
  });

  it('round-trips radio-matrix and drag-and-drop layouts and falls back safely on invalid hints', () => {
    expect(parseReadingV2MatchingLayout(undefined)).toEqual({ kind: 'matching-layout', display: 'drag-and-drop' });
    expect(parseReadingV2MatchingLayout('')).toEqual({ kind: 'matching-layout', display: 'drag-and-drop' });
    expect(parseReadingV2MatchingLayout('{bad-json')).toEqual({ kind: 'matching-layout', display: 'drag-and-drop' });
    expect(parseReadingV2MatchingLayout('{"kind":"matching-headings-layout","display":"passage-inline"}')).toEqual({
      kind: 'matching-layout',
      display: 'drag-and-drop',
    });

    const matrixHint = serializeReadingV2MatchingLayout('radio-matrix');
    expect(parseReadingV2MatchingLayout(matrixHint)).toEqual({ kind: 'matching-layout', display: 'radio-matrix' });

    const dndHint = serializeReadingV2MatchingLayout('drag-and-drop');
    expect(parseReadingV2MatchingLayout(dndHint)).toEqual({ kind: 'matching-layout', display: 'drag-and-drop' });
  });
});
