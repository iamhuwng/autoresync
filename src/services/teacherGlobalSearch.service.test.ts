import { describe, expect, it } from 'vitest';
import { rankTeacherSearchResults, type TeacherSearchResult } from './teacherGlobalSearch.service';

const result = (overrides: Partial<TeacherSearchResult>): TeacherSearchResult => ({
  id: '1', kind: 'Students', group: 'Your work', title: 'Nguyễn Minh Anh', context: 'minh@example.test', primary: [overrides.title?.toLowerCase() ?? 'nguyen minh anh'], updatedAt: 1, destination: { route: 'TEACHER_STUDENT_HISTORY', params:{studentId:'1'} }, searchText: 'nguyen minh anh minh@example.test', ...overrides,
});

describe('teacher global search ranking', () => {
  it('matches Vietnamese accents against normalized metadata', () => {
    expect(rankTeacherSearchResults([result({})], 'nguyen', 'All')).toHaveLength(1);
  });

  it('prefers exact and prefix matches before substring and recency', () => {
    const rows = [
      result({ id: 'substring', title: 'A guide to reading', searchText: 'a guide to reading', updatedAt: 99 }),
      result({ id: 'prefix', title: 'Reading foundations', searchText: 'reading foundations', updatedAt: 1 }),
      result({ id: 'exact', title: 'reading', searchText: 'reading', updatedAt: 1 }),
    ];
    expect(rankTeacherSearchResults(rows, 'reading', 'All').map(row => row.id)).toEqual(['exact', 'prefix', 'substring']);
  });

  it('filters by entity kind without leaking other groups', () => {
    expect(rankTeacherSearchResults([result({ kind: 'Students' }), result({ id: 'course', kind: 'Courses', title: 'Reading course', searchText: 'reading course' })], 'reading', 'Courses').map(row => row.id)).toEqual(['course']);
  });
});
