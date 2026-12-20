/**
 * Route Constants Unit Tests
 * Tests for type-safe route building and parameter extraction
 */

import { describe, it, expect } from 'vitest';
import { ROUTES, buildRoute, extractParams, matchesRoute, type RouteName } from './routes';

describe('Route Constants', () => {
  describe('ROUTES Object', () => {
    it('should have all required routes defined', () => {
      expect(ROUTES.LOGIN).toBe('/');
      expect(ROUTES.LOGIN_PAGE).toBe('/login');
      expect(ROUTES.TEACHER_HOME).toBe('/teacher/home');
      expect(ROUTES.TEACHER_MATERIALS).toBe('/teacher/materials');
      expect(ROUTES.TEACHER_CLASS_DETAIL).toBe('/teacher/classes/:classId');
      expect(ROUTES.TEACHER_STUDENT_HISTORY).toBe('/teacher/student/:studentId/history');
      expect(ROUTES.RESULT_DETAIL).toBe('/result/:resultId');
      expect(ROUTES.TEACHER_READING_V2_CREATE).toBe('/teacher/reading-v2/create');
      expect(ROUTES.TEACHER_READING_V2_IMPORT).toBe('/teacher/reading-v2/import');
      expect(ROUTES.TEACHER_READING_V2_DRAFT).toBe('/teacher/reading-v2/drafts/:draftId');
      expect(ROUTES.TEACHER_READING_V2_REVISE).toBe('/teacher/reading-v2/materials/:materialId/revise');
      expect(ROUTES.TEACHER_LISTENING_V2_CREATE).toBe('/teacher/listening-v2/create');
      expect(ROUTES.TEACHER_LISTENING_V2_DRAFT).toBe('/teacher/listening-v2/drafts/:testId');
      expect(ROUTES.TEACHER_LISTENING_V2_REVISE).toBe('/teacher/listening-v2/materials/:testId/revise');
      expect(ROUTES.TEACHER_MATERIAL_BOOK).toBe('/teacher/materials/books/:bookId');
    });

    it('should have consistent naming convention', () => {
      const routeNames = Object.keys(ROUTES);
      routeNames.forEach(name => {
        expect(name).toMatch(/^[A-Z0-9_]+$/); // All uppercase with underscores and numeric suffixes
      });
    });

    it('should have no duplicate paths', () => {
      const paths = Object.values(ROUTES);
      const uniquePaths = new Set(paths);
      expect(uniquePaths.size).toBe(paths.length);
    });

    it('should use kebab-case for URL segments', () => {
      const paths = Object.values(ROUTES);
      paths.forEach(path => {
        const segments = path.split('/').filter(s => s && !s.startsWith(':'));
        segments.forEach(segment => {
          expect(segment === '__smoke' || /^[a-z0-9]+(-[a-z0-9]+)*$/.test(segment)).toBe(true);
        });
      });
    });
  });

  describe('buildRoute()', () => {
    describe('Basic Functionality', () => {
      it('should build route without parameters', () => {
        const path = buildRoute('LOGIN');
        expect(path).toBe('/');
      });

      it('should build route with single parameter', () => {
        const path = buildRoute('RESULT_DETAIL', { resultId: 'ABC123' });
        expect(path).toBe('/result/ABC123');
      });

      it('should build route with teacher class parameter', () => {
        const path = buildRoute('TEACHER_CLASS_DETAIL', { classId: 'XYZ789' });
        expect(path).toBe('/teacher/classes/XYZ789');
      });

      it('should handle missing optional parameters gracefully', () => {
        // @ts-expect-error Testing runtime behavior when required params are omitted
        const path = buildRoute('RESULT_DETAIL');
        expect(path).toBe('/result/:resultId'); // Unchanged template
      });
    });

    describe('Parameter Handling', () => {
      it('should replace all parameter placeholders', () => {
        const path = buildRoute('TEACHER_CLASS_DETAIL', { classId: 'CLASS123' });
        expect(path).toContain('CLASS123');
        expect(path).not.toContain(':classId');
      });

      it('should handle materialId parameter', () => {
        const path = buildRoute('STUDENT_PRACTICE', { materialId: 'MAT_456' });
        expect(path).toBe('/student/practice/MAT_456');
      });

      it('should handle homeworkId parameter', () => {
        const path = buildRoute('STUDENT_HOMEWORK_DETAIL', { homeworkId: 'HW_789' });
        expect(path).toBe('/student/homework/HW_789');
      });

      it('should handle resultId parameter', () => {
        const path = buildRoute('RESULT_DETAIL', { resultId: 'result-123' });
        expect(path).toBe('/result/result-123');
      });

      it('should handle teacher student history parameters', () => {
        const path = buildRoute('TEACHER_STUDENT_HISTORY', { studentId: 'student-123' });
        expect(path).toBe('/teacher/student/student-123/history');
      });

      it('should handle reading v2 draft parameters', () => {
        const path = buildRoute('TEACHER_READING_V2_DRAFT', { draftId: 'draft-123' });
        expect(path).toBe('/teacher/reading-v2/drafts/draft-123');
      });

      it('should handle reading v2 revise parameters', () => {
        const path = buildRoute('TEACHER_READING_V2_REVISE', { materialId: 'material-123' });
        expect(path).toBe('/teacher/reading-v2/materials/material-123/revise');
      });

      it('should handle Book editor parameters', () => {
        const path = buildRoute('TEACHER_MATERIAL_BOOK', { bookId: 'book-123' });
        expect(path).toBe('/teacher/materials/books/book-123');
      });

      it('should ignore undefined parameter values', () => {
        // @ts-expect-error Testing runtime behavior with undefined param value
        const path = buildRoute('RESULT_DETAIL', { resultId: undefined });
        expect(path).toBe('/result/:resultId');
      });

      it('should leave empty or whitespace-only parameters unresolved and reject them in strict mode', () => {
        expect(buildRoute('RESULT_DETAIL', { resultId: '' })).toBe('/result/:resultId');
        expect(buildRoute('RESULT_DETAIL', { resultId: '   ' })).toBe('/result/:resultId');
        expect(() => buildRoute('RESULT_DETAIL', { resultId: '' }, { strict: true })).toThrow(
          /Missing required route params/i,
        );
      });

      it('should handle numeric parameters as strings', () => {
        const path = buildRoute('RESULT_DETAIL', { resultId: '12345' });
        expect(path).toBe('/result/12345');
      });
    });

    describe('Edge Cases', () => {
      it('should handle special characters in parameters', () => {
        const path = buildRoute('RESULT_DETAIL', { resultId: 'ABC-123_XYZ' });
        expect(path).toBe('/result/ABC-123_XYZ');
      });

      it('should URI-encode spaces, delimiters, and literal percent signs in parameters', () => {
        expect(buildRoute('RESULT_DETAIL', { resultId: 'TEST CODE' })).toBe('/result/TEST%20CODE');
        expect(buildRoute('RESULT_DETAIL', { resultId: 'a/b?c#d' })).toBe('/result/a%2Fb%3Fc%23d');
        expect(buildRoute('RESULT_DETAIL', { resultId: 'TEST%20CODE' })).toBe('/result/TEST%2520CODE');
        expect(buildRoute('RESULT_DETAIL', { resultId: 'br_YWJjMTIz_-09' })).toBe('/result/br_YWJjMTIz_-09');
        expect(buildRoute('RESULT_DETAIL', { resultId: 'attempt-2026-12-05T10%2E20%2E30Z' })).toBe(
          '/result/attempt-2026-12-05T10%252E20%252E30Z',
        );
      });

      it('should support structured query, normalized hash, and strict unresolved-param mode', () => {
        expect(
          buildRoute('STUDENT_PRACTICE', { materialId: 'book-1' }, {
            query: { bookSurface: 'public', bookId: 'book-1', page: 2, active: true, skipped: undefined, empty: '' },
            hash: '#section-2',
          }),
        ).toBe('/student/practice/book-1?bookSurface=public&bookId=book-1&page=2&active=true#section-2');

        expect(
          buildRoute('PROFILE', undefined, { hash: 'alert-preferences' }),
        ).toBe('/profile#alert-preferences');

        expect(() => buildRoute('PROFILE', undefined, { hash: 'bad\nhash' })).toThrow(/line breaks/i);
        // @ts-expect-error Testing runtime strict error when required params are omitted
        expect(() => buildRoute('RESULT_DETAIL', undefined, { strict: true })).toThrow(/Missing required route params/i);
        expect(buildRoute('RESULT_DETAIL', { resultId: 'OK' }, { strict: true })).toBe('/result/OK');
      });

      it('should fail closed on unknown route names when strict mode is enabled', () => {
        expect(buildRoute('UNKNOWN_ROUTE' as RouteName)).toBe('');
        expect(() => buildRoute('UNKNOWN_ROUTE' as RouteName, undefined, { strict: true })).toThrow(
          /Unknown route name/i,
        );
        expect(() => buildRoute('/login' as RouteName, undefined, { strict: true })).toThrow(
          /Unknown route name/i,
        );
      });

      it('should perform single-pass substitution without double-replacing values resembling params', () => {
        expect(buildRoute('TEACHER_STUDENT_HISTORY', { studentId: ':studentId' })).toBe(
          '/teacher/student/%3AstudentId/history',
        );
      });

      it('should handle very long parameter values', () => {
        const longCode = 'A'.repeat(100);
        const path = buildRoute('RESULT_DETAIL', { resultId: longCode });
        expect(path).toContain(longCode);
      });

      it('should handle extra parameters not in template', () => {
        // @ts-expect-error Testing runtime behavior with extra params
        const path = buildRoute('LOGIN', { unknownParam: 'value' });
        expect(path).toBe('/');
      });
    });

    describe('Type Safety', () => {
      it('should accept valid route names', () => {
        const routes: RouteName[] = [
          'LOGIN',
          'TEACHER_HOME',
          'TEACHER_MATERIALS',
          'TEACHER_CLASS_DETAIL',
          'TEACHER_STUDENT_HISTORY',
          'RESULT_DETAIL',
          'TEACHER_READING_V2_CREATE',
          'TEACHER_READING_V2_IMPORT',
          'TEACHER_READING_V2_DRAFT',
          'TEACHER_READING_V2_REVISE',
          'TEACHER_MATERIAL_BOOK',
        ];

        routes.forEach(route => {
          expect(() => buildRoute(route)).not.toThrow();
        });
      });

      it('should produce valid URL paths', () => {
        const path = buildRoute('TEACHER_CLASS_DETAIL', { classId: 'CLASS1' });
        expect(path).toMatch(/^\/[A-Za-z0-9_/-]+$/);
      });
    });

    describe('Real-World Scenarios', () => {
      it('should build result detail URL correctly', () => {
        const resultId = 'res-7azxq';
        const path = buildRoute('RESULT_DETAIL', { resultId });
        expect(path).toBe('/result/res-7azxq');
      });

      it('should build teacher class detail URL correctly', () => {
        const classId = 'ABC123';
        const path = buildRoute('TEACHER_CLASS_DETAIL', { classId });
        expect(path).toBe('/teacher/classes/ABC123');
      });

      it('should build nested route URLs correctly', () => {
        const path = buildRoute('CREATE_TEST');
        expect(path).toBe('/create-test');
      });
    });
  });

  describe('extractParams()', () => {
    describe('Basic Extraction', () => {
      it('should extract single parameter from path', () => {
        const params = extractParams('RESULT_DETAIL', '/result/ABC123');
        expect(params).toEqual({ resultId: 'ABC123' });
      });

      it('should extract materialId parameter', () => {
        const params = extractParams('STUDENT_PRACTICE', '/student/practice/MAT_456');
        expect(params).toEqual({ materialId: 'MAT_456' });
      });

      it('should return null for non-matching paths', () => {
        const params = extractParams('RESULT_DETAIL', '/wrong-path/ABC123');
        expect(params).toBeNull();
      });

      it('should return empty object for parameterless routes', () => {
        const params = extractParams('LOGIN', '/');
        expect(params).toEqual({});
      });
    });

    describe('Path Validation', () => {
      it('should reject paths with wrong segment count', () => {
        const params = extractParams('RESULT_DETAIL', '/result/ABC/extra');
        expect(params).toBeNull();
      });

      it('should reject paths with wrong base segments', () => {
        const params = extractParams('RESULT_DETAIL', '/teacher/classes/ABC123');
        expect(params).toBeNull();
      });

      it('should handle trailing slashes', () => {
        const params = extractParams('RESULT_DETAIL', '/result/ABC123/');
        expect(params).toBeNull(); // Extra segment
      });

      it('should handle missing leading slash', () => {
        const params = extractParams('RESULT_DETAIL', 'result/ABC123');
        expect(params).toBeNull();
      });
    });

    describe('Parameter Extraction Accuracy', () => {
      it('should extract exact parameter values', () => {
        const resultId = 'XYZ-789_TEST';
        const path = `/result/${resultId}`;
        const params = extractParams('RESULT_DETAIL', path);
        expect(params?.resultId).toBe(resultId);
      });

      it('should preserve special characters', () => {
        const resultId = 'TEST%20CODE';
        const path = `/result/${resultId}`;
        const params = extractParams('RESULT_DETAIL', path);
        expect(params?.resultId).toBe(resultId);
      });

      it('should handle numeric parameter values', () => {
        const params = extractParams('RESULT_DETAIL', '/result/12345');
        expect(params?.resultId).toBe('12345');
      });
    });

    describe('Edge Cases', () => {
      it('should handle empty parameter segments', () => {
        const params = extractParams('RESULT_DETAIL', '/result/');
        expect(params).toBeNull(); // Missing required param
      });

      it('should handle very long parameter values', () => {
        const longCode = 'A'.repeat(100);
        const path = `/result/${longCode}`;
        const params = extractParams('RESULT_DETAIL', path);
        expect(params?.resultId).toBe(longCode);
      });

      it('should handle paths with query strings', () => {
        const params = extractParams('RESULT_DETAIL', '/result/ABC123?foo=bar');
        expect(params).toBeNull(); // Query string adds extra segment
      });
    });

    describe('Real-World Scenarios', () => {
      it('should extract from actual result detail URL', () => {
        const params = extractParams('RESULT_DETAIL', '/result/res-7azxq');
        expect(params).toEqual({ resultId: 'res-7azxq' });
      });

      it('should extract from teacher class detail URL', () => {
        const params = extractParams('TEACHER_CLASS_DETAIL', '/teacher/classes/ABC123');
        expect(params).toEqual({ classId: 'ABC123' });
      });

      it('should extract reading v2 draft params', () => {
        const params = extractParams('TEACHER_READING_V2_DRAFT', '/teacher/reading-v2/drafts/draft-123');
        expect(params).toEqual({ draftId: 'draft-123' });
      });

      it('should extract reading v2 revise params', () => {
        const params = extractParams(
          'TEACHER_READING_V2_REVISE',
          '/teacher/reading-v2/materials/material-123/revise',
        );
        expect(params).toEqual({ materialId: 'material-123' });
      });
    });
  });

  describe('matchesRoute()', () => {
    describe('Basic Matching', () => {
      it('should match exact static routes', () => {
        expect(matchesRoute('LOGIN', '/')).toBe(true);
        expect(matchesRoute('TEACHER_HOME', '/teacher/home')).toBe(true);
      });

      it('should match parameterized routes', () => {
        expect(matchesRoute('RESULT_DETAIL', '/result/ABC123')).toBe(true);
        expect(matchesRoute('TEACHER_CLASS_DETAIL', '/teacher/classes/XYZ789')).toBe(true);
      });

      it('should not match wrong routes', () => {
        expect(matchesRoute('RESULT_DETAIL', '/teacher/classes/ABC123')).toBe(false);
        expect(matchesRoute('LOGIN', '/teacher/home')).toBe(false);
      });
    });

    describe('Parameter Matching', () => {
      it('should match regardless of parameter value', () => {
        expect(matchesRoute('RESULT_DETAIL', '/result/AAA')).toBe(true);
        expect(matchesRoute('RESULT_DETAIL', '/result/BBB')).toBe(true);
        expect(matchesRoute('RESULT_DETAIL', '/result/123')).toBe(true);
      });

      it('should match with special characters in parameters', () => {
        expect(matchesRoute('RESULT_DETAIL', '/result/ABC-123')).toBe(true);
        expect(matchesRoute('RESULT_DETAIL', '/result/TEST_CODE')).toBe(true);
      });
    });

    describe('Validation', () => {
      it('should reject paths with extra segments', () => {
        expect(matchesRoute('RESULT_DETAIL', '/result/ABC/extra')).toBe(false);
      });

      it('should reject paths with missing segments', () => {
        expect(matchesRoute('RESULT_DETAIL', '/result')).toBe(false);
      });

      it('should reject completely different paths', () => {
        expect(matchesRoute('RESULT_DETAIL', '/completely/different')).toBe(false);
      });
    });

    describe('Real-World Usage', () => {
      it('should validate navigation targets', () => {
        const currentPath = '/result/ABC123';
        expect(matchesRoute('RESULT_DETAIL', currentPath)).toBe(true);
        expect(matchesRoute('TEACHER_CLASS_DETAIL', currentPath)).toBe(false);
      });

      it('should work with React Router location', () => {
        const location = { pathname: '/teacher/classes/CLASS_XYZ' };
        expect(matchesRoute('TEACHER_CLASS_DETAIL', location.pathname)).toBe(true);
      });
    });
  });

  describe('Integration Tests', () => {
    it('should maintain consistency between build and extract', () => {
      const params = { resultId: 'TEST123' };
      const built = buildRoute('RESULT_DETAIL', params);
      const extracted = extractParams('RESULT_DETAIL', built);
      expect(extracted).toEqual(params);
    });

    it('should work in round-trip scenarios', () => {
      const routes: Array<{ route: RouteName; params: any }> = [
        { route: 'RESULT_DETAIL', params: { resultId: 'ABC' } },
        { route: 'TEACHER_CLASS_DETAIL', params: { classId: 'XYZ' } },
        { route: 'STUDENT_PRACTICE', params: { materialId: '123' } },
      ];

      routes.forEach(({ route, params }) => {
        const path = buildRoute(route, params);
        const extracted = extractParams(route, path);
        expect(extracted).toEqual(params);
      });
    });

    it('should validate built routes', () => {
      const params = { resultId: 'VALID' };
      const path = buildRoute('RESULT_DETAIL', params);
      expect(matchesRoute('RESULT_DETAIL', path)).toBe(true);
    });
  });
});
