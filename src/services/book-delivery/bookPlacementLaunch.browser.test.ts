import { describe, expect, it } from 'vitest';
import { buildRoute } from '../../constants/routes';
import {
  buildBookPlacementPracticeTarget,
  parseBookPlacementLaunchQuery,
} from './bookPlacementLaunch.browser';

describe('buildBookPlacementPracticeTarget', () => {
  it('builds structured params + query that round-trip cleanly through buildRoute and parseBookPlacementLaunchQuery for class, course, homework, public, and solo surfaces', () => {
    const classTarget = buildBookPlacementPracticeTarget('book-1', {
      kind: 'class',
      surface: 'class',
      classId: 'class-1',
      copyId: 'copy-1',
      classPlacementId: 'placement-1',
      classCourseMaterialId: 'material-1',
      bindingId: 'binding-1',
    });
    const classUrl = buildRoute('STUDENT_PRACTICE', classTarget.params, { query: classTarget.query });
    expect(classUrl).not.toContain('%3F');
    expect(classUrl).toContain('/student/practice/book-1?');
    expect(parseBookPlacementLaunchQuery(new URL(classUrl, 'http://localhost').search)).toEqual({
      kind: 'class',
      surface: 'class',
      explicit: true,
      classId: 'class-1',
      copyId: 'copy-1',
      classPlacementId: 'placement-1',
      classCourseMaterialId: 'material-1',
      bindingId: 'binding-1',
    });

    const courseTarget = buildBookPlacementPracticeTarget('book-2', {
      kind: 'course',
      surface: 'course',
      courseMaterialId: 'cm-1',
      bindingId: 'binding-2',
    });
    const courseUrl = buildRoute('STUDENT_PRACTICE', courseTarget.params, { query: courseTarget.query });
    expect(courseUrl).not.toContain('%3F');
    expect(parseBookPlacementLaunchQuery(new URL(courseUrl, 'http://localhost').search)).toEqual({
      kind: 'course',
      surface: 'course',
      explicit: true,
      courseMaterialId: 'cm-1',
      bindingId: 'binding-2',
    });

    const hwTarget = buildBookPlacementPracticeTarget('hw-1', {
      kind: 'homework',
      surface: 'homework',
      homeworkId: 'hw-1',
    });
    const hwUrl = buildRoute('STUDENT_PRACTICE', hwTarget.params, { query: hwTarget.query });
    expect(hwUrl).not.toContain('%3F');
    expect(parseBookPlacementLaunchQuery(new URL(hwUrl, 'http://localhost').search)).toEqual({
      kind: 'homework',
      surface: 'homework',
      explicit: true,
      homeworkId: 'hw-1',
    });

    const publicTarget = buildBookPlacementPracticeTarget('book-pub', {
      kind: 'public',
      surface: 'public',
      bookId: 'book-pub',
    });
    const publicUrl = buildRoute('STUDENT_PRACTICE', publicTarget.params, { query: publicTarget.query });
    expect(publicUrl).not.toContain('%3F');
    expect(parseBookPlacementLaunchQuery(new URL(publicUrl, 'http://localhost').search)).toEqual({
      kind: 'public',
      surface: 'public',
      explicit: true,
      bookId: 'book-pub',
    });

    const soloTarget = buildBookPlacementPracticeTarget('book-solo', {
      kind: 'solo',
      surface: 'solo',
      contextId: 'solo-ctx-1',
    });
    const soloUrl = buildRoute('STUDENT_PRACTICE', soloTarget.params, { query: soloTarget.query });
    expect(soloUrl).not.toContain('%3F');
    expect(parseBookPlacementLaunchQuery(new URL(soloUrl, 'http://localhost').search)).toEqual({
      kind: 'solo',
      surface: 'solo',
      explicit: true,
      contextId: 'solo-ctx-1',
    });
  });

  it('rejects invalid materialId values fail-closed', () => {
    expect(() =>
      buildBookPlacementPracticeTarget('bad?id=1', {
        kind: 'homework',
        surface: 'homework',
        homeworkId: 'hw-1',
      }),
    ).toThrow('book_launch_material_id_invalid');
  });
});
