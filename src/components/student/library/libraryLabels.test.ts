import { describe, expect, it } from 'vitest';
import { buildRoute } from '../../../constants/routes';
import { parseBookPlacementLaunchQuery } from '../../../services/book-delivery/bookPlacementLaunch.browser';
import { buildPublicBookLaunchTarget } from './libraryLabels';

describe('buildPublicBookLaunchTarget', () => {
  it('returns clean materialId and structured query that round-trip through buildRoute without %3F encoding', () => {
    const target = buildPublicBookLaunchTarget('book-public-42');
    expect(target).toEqual({
      materialId: 'book-public-42',
      query: {
        bookSurface: 'public',
        bookId: 'book-public-42',
      },
    });

    const url = buildRoute('STUDENT_PRACTICE', { materialId: target.materialId }, { query: target.query });
    expect(url).toBe('/student/practice/book-public-42?bookSurface=public&bookId=book-public-42');
    expect(url).not.toContain('%3F');
    expect(parseBookPlacementLaunchQuery(new URL(url, 'http://localhost').search)).toEqual({
      kind: 'public',
      surface: 'public',
      explicit: true,
      bookId: 'book-public-42',
    });
  });
});
