import { describe, expect, it } from 'vitest';
import { buildOriginBackLabel, createTeacherOriginState, readTeacherOriginState, type TeacherOriginState } from './teacherOriginState';

const origin: TeacherOriginState = { originRoute: '/teacher', originLabel: 'History', parentOrigin: { originRoute: '/teacher/classes', originLabel: 'Class' } } as TeacherOriginState;

describe('teacher origin state', () => {
  it('clones and reads nested parent origin state', () => {
    const carrier = createTeacherOriginState(origin);
    expect(readTeacherOriginState(carrier)?.parentOrigin?.originLabel).toBe('Class');
    expect(readTeacherOriginState({ teacherOrigin: { originRoute: 1 } })).toBeNull();
  });

  it('builds a safe back label', () => {
    expect(buildOriginBackLabel(origin, 'Students')).toBe('Back to History');
    expect(buildOriginBackLabel(null, 'Students')).toBe('Back to Students');
  });
});
