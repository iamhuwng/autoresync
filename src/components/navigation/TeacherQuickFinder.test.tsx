import { describe, expect, it } from 'vitest';
import { createTeacherOriginState } from '../../utils/teacherOriginState';
import { resolveTeacherSearchParentOrigin } from './TeacherQuickFinder';

describe('TeacherQuickFinder origin handoff', () => {
  it('unwraps the original directory after a finder is opened from full search', () => {
    const classes = { originRoute: 'TEACHER_CLASSES' as const, originLabel: 'Classes', search: 'Sample', tab: 'active', filters: { sort: 'students' } };
    const search = createTeacherOriginState({
      originRoute: 'TEACHER_SEARCH', originLabel: 'Search', search: 'reading', tab: 'All',
      filters: { limit: '50', parent: JSON.stringify(classes) },
    });
    expect(resolveTeacherSearchParentOrigin(search)).toEqual(classes);
  });
});
