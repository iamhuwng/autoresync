import { describe, expect, it } from 'vitest';
import { resolveTagChipStyle } from './homeworkTagColors';

describe('homework tag colors', () => {
  it('normalizes hex colors and safely falls back for arbitrary CSS colors', () => {
    expect(resolveTagChipStyle('#112233').background).toBe('rgba(17, 34, 51, 0.08)');
    expect(resolveTagChipStyle('#abc').border).toBe('rgba(170, 187, 204, 0.2)');
    expect(resolveTagChipStyle('var(--tag-color)').text).toBe('#64748b');
    expect(resolveTagChipStyle('rebeccapurple').text).toBe('#64748b');
    expect(resolveTagChipStyle('#nope').text).toBe('#64748b');
  });
});
