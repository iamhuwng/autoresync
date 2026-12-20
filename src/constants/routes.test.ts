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
      expect(ROUTES.STUDENT_TEST_RESULTS).toBe('/student/results/:sessionCode');
      expect(ROUTES.TEACHER_TEST_RESULTS).toBe('/teacher-test-results/:sessionCode');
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
        const path = buildRoute('STUDENT_TEST_RESULTS', { sessionCode: 'ABC123' });
        expect(path).toBe('/student/results/ABC123');
      });

      it('should build route with teacher class parameter', () => {
        const path = buildRoute('TEACHER_CLASS_DETAIL', { classId: 'XYZ789' });
        expect(path).toBe('/teacher/classes/XYZ789');
      });

      it('should handle missing optional parameters gracefully', () => {
        // @ts-expect-error Testing runtime behavior when required params are omitted
        const path = buildRoute('STUDENT_TEST_RESULTS');
        expect(path).toBe('/student/results/:sessionCode'); // Unchanged template
      });
    });

    describe('Parameter Handling', () => {
      it('should replace all parameter placeholders', () => {
        const path = buildRoute('TEACHER_TEST_RESULTS', { sessionCode: 'TEST123' });
        expect(path).toContain('TEST123');
        expect(path).not.toContain(':sessionCode');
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
        const path = buildRoute('STUDENT_TEST_RESULTS', { sessionCode: undefined });
        expect(path).toBe('/student/results/:sessionCode');
      });

      it('should leave empty or whitespace-only parameters unresolved and reject them in strict mode', () => {
        expect(buildRoute('STUDENT_TEST_RESULTS', { sessionCode: '' })).toBe('/student/results/:sessionCode');
        expect(buildRoute('STUDENT_TEST_RESULTS', { sessionCode: '   ' })).toBe('/student/results/:sessionCode');
        expect(() => buildRoute('STUDENT_TEST_RESULTS', { sessionCode: '' }, { strict: true })).toThrow(
          /Missing required route params/i,
        );
      });

      it('should handle numeric parameters as strings', () => {
        const path = buildRoute('STUDENT_TEST_RESULTS', { sessionCode: '12345' });
        expect(path).toBe('/student/results/12345');
      });
    });

    describe('Edge Cases', () => {
      it('should handle special characters in parameters', () => {
        const path = buildRoute('STUDENT_TEST_RESULTS', { sessionCode: 'ABC-123_XYZ' });
        expect(path).toBe('/student/results/ABC-123_XYZ');
      });

      it('should URI-encode spaces, delimiters, and literal percent signs in parameters', () => {
        expect(buildRoute('STUDENT_TEST_RESULTS', { sessionCode: 'TEST CODE' })).toBe('/student/results/TEST%20CODE');
        expect(buildRoute('STUDENT_TEST_RESULTS', { sessionCode: 'a/b?c#d' })).toBe('/student/results/a%2Fb%3Fc%23d');
        expect(buildRoute('STUDENT_TEST_RESULTS', { sessionCode: 'TEST%20CODE' })).toBe('/student/results/TEST%2520CODE');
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
        expect(() => buildRoute('STUDENT_TEST_RESULTS', undefined, { strict: true })).toThrow(/Missing required route params/i);
        expect(buildRoute('STUDENT_TEST_RESULTS', { sessionCode: 'OK' }, { strict: true })).toBe('/student/results/OK');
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
        const path = buildRoute('STUDENT_TEST_RESULTS', { sessionCode: longCode });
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
          'STUDENT_TEST_RESULTS',
          'TEACHER_TEST_RESULTS',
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
        const path = buildRoute('TEACHER_TEST_RESULTS', { sessionCode: 'TEST' });
        expect(path).toMatch(/^\/[A-Za-z0-9_/-]+$/);
      });
    });

    describe('Real-World Scenarios', () => {
      it('should build student test results URL correctly', () => {
        const sessionCode = 'S7AZXQ';
        const path = buildRoute('STUDENT_TEST_RESULTS', { sessionCode });
        expect(path).toBe('/student/results/S7AZXQ');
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
        const params = extractParams('STUDENT_TEST_RESULTS', '/student/results/ABC123');
        expect(params).toEqual({ sessionCode: 'ABC123' });
      });

      it('should extract materialId parameter', () => {
        const params = extractParams('STUDENT_PRACTICE', '/student/practice/MAT_456');
        expect(params).toEqual({ materialId: 'MAT_456' });
      });

      it('should return null for non-matching paths', () => {
        const params = extractParams('STUDENT_TEST_RESULTS', '/wrong-path/ABC123');
        expect(params).toBeNull();
      });

      it('should return empty object for parameterless routes', () => {
        const params = extractParams('LOGIN', '/');
        expect(params).toEqual({});
      });
    });

    describe('Path Validation', () => {
      it('should reject paths with wrong segment count', () => {
        const params = extractParams('STUDENT_TEST_RESULTS', '/student/results/ABC/extra');
        expect(params).toBeNull();
      });

      it('should reject paths with wrong base segments', () => {
        const params = extractParams('STUDENT_TEST_RESULTS', '/teacher-test-results/ABC123');
        expect(params).toBeNull();
      });

      it('should handle trailing slashes', () => {
        const params = extractParams('STUDENT_TEST_RESULTS', '/student/results/ABC123/');
        expect(params).toBeNull(); // Extra segment
      });

      it('should handle missing leading slash', () => {
        const params = extractParams('STUDENT_TEST_RESULTS', 'student/results/ABC123');
        expect(params).toBeNull();
      });
    });

    describe('Parameter Extraction Accuracy', () => {
      it('should extract exact parameter values', () => {
        const sessionCode = 'XYZ-789_TEST';
        const path = `/student/results/${sessionCode}`;
        const params = extractParams('STUDENT_TEST_RESULTS', path);
        expect(params?.sessionCode).toBe(sessionCode);
      });

      it('should preserve special characters', () => {
        const sessionCode = 'TEST%20CODE';
        const path = `/student/results/${sessionCode}`;
        const params = extractParams('STUDENT_TEST_RESULTS', path);
        expect(params?.sessionCode).toBe(sessionCode);
      });

      it('should handle numeric parameter values', () => {
        const params = extractParams('STUDENT_TEST_RESULTS', '/student/results/12345');
        expect(params?.sessionCode).toBe('12345');
      });
    });

    describe('Edge Cases', () => {
      it('should handle empty parameter segments', () => {
        const params = extractParams('STUDENT_TEST_RESULTS', '/student/results/');
        expect(params).toBeNull(); // Missing required param
      });

      it('should handle very long parameter values', () => {
        const longCode = 'A'.repeat(100);
        const path = `/student/results/${longCode}`;
        const params = extractParams('STUDENT_TEST_RESULTS', path);
        expect(params?.sessionCode).toBe(longCode);
      });

      it('should handle paths with query strings', () => {
        const params = extractParams('STUDENT_TEST_RESULTS', '/student/results/ABC123?foo=bar');
        expect(params).toBeNull(); // Query string adds extra segment
      });
    });

    describe('Real-World Scenarios', () => {
      it('should extract from actual student test results URL', () => {
        const params = extractParams('STUDENT_TEST_RESULTS', '/student/results/S7AZXQ');
        expect(params).toEqual({ sessionCode: 'S7AZXQ' });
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
        expect(matchesRoute('STUDENT_TEST_RESULTS', '/student/results/ABC123')).toBe(true);
        expect(matchesRoute('TEACHER_CLASS_DETAIL', '/teacher/classes/XYZ789')).toBe(true);
      });

      it('should not match wrong routes', () => {
        expect(matchesRoute('STUDENT_TEST_RESULTS', '/teacher-test-results/ABC123')).toBe(false);
        expect(matchesRoute('LOGIN', '/teacher/home')).toBe(false);
      });
    });

    describe('Parameter Matching', () => {
      it('should match regardless of parameter value', () => {
        expect(matchesRoute('STUDENT_TEST_RESULTS', '/student/results/AAA')).toBe(true);
        expect(matchesRoute('STUDENT_TEST_RESULTS', '/student/results/BBB')).toBe(true);
        expect(matchesRoute('STUDENT_TEST_RESULTS', '/student/results/123')).toBe(true);
      });

      it('should match with special characters in parameters', () => {
        expect(matchesRoute('STUDENT_TEST_RESULTS', '/student/results/ABC-123')).toBe(true);
        expect(matchesRoute('STUDENT_TEST_RESULTS', '/student/results/TEST_CODE')).toBe(true);
      });
    });

    describe('Validation', () => {
      it('should reject paths with extra segments', () => {
        expect(matchesRoute('STUDENT_TEST_RESULTS', '/student/results/ABC/extra')).toBe(false);
      });

      it('should reject paths with missing segments', () => {
        expect(matchesRoute('STUDENT_TEST_RESULTS', '/student/results')).toBe(false);
      });

      it('should reject completely different paths', () => {
        expect(matchesRoute('STUDENT_TEST_RESULTS', '/completely/different')).toBe(false);
      });
    });

    describe('Real-World Usage', () => {
      it('should validate navigation targets', () => {
        const currentPath = '/student/results/ABC123';
        expect(matchesRoute('STUDENT_TEST_RESULTS', currentPath)).toBe(true);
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
      const params = { sessionCode: 'TEST123' };
      const built = buildRoute('STUDENT_TEST_RESULTS', params);
      const extracted = extractParams('STUDENT_TEST_RESULTS', built);
      expect(extracted).toEqual(params);
    });

    it('should work in round-trip scenarios', () => {
      const routes: Array<{ route: RouteName; params: any }> = [
        { route: 'STUDENT_TEST_RESULTS', params: { sessionCode: 'ABC' } },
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
      const params = { sessionCode: 'VALID' };
      const path = buildRoute('STUDENT_TEST_RESULTS', params);
      expect(matchesRoute('STUDENT_TEST_RESULTS', path)).toBe(true);
    });
  });
});
