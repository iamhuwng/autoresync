/**
 * Class Manager Tests
 * Tests for class creation, enrollment, and access control
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const mockDbStore: Record<string, unknown> = {};

const deepClone = <T>(value: T): T => {
  if (value === undefined) return value;
  return JSON.parse(JSON.stringify(value)) as T;
};

const normalizePath = (path: string): string => path.replace(/^\/+|\/+$/g, '');

const splitPath = (path: string): string[] => normalizePath(path).split('/').filter(Boolean);

const clearMockDb = (): void => {
  Object.keys(mockDbStore).forEach((key) => {
    delete (mockDbStore as Record<string, unknown>)[key];
  });
};

const getValueAtPath = (path: string): unknown => {
  const parts = splitPath(path);
  if (parts.length === 0) {
    return deepClone(mockDbStore);
  }

  let cursor: unknown = mockDbStore;
  for (const part of parts) {
    if (!cursor || typeof cursor !== 'object' || !(part in (cursor as Record<string, unknown>))) {
      return undefined;
    }
    cursor = (cursor as Record<string, unknown>)[part];
  }

  return deepClone(cursor);
};

const setValueAtPath = (path: string, value: unknown): void => {
  const parts = splitPath(path);

  if (parts.length === 0) {
    clearMockDb();
    if (value && typeof value === 'object') {
      Object.assign(mockDbStore, deepClone(value as Record<string, unknown>));
    }
    return;
  }

  let cursor: Record<string, unknown> = mockDbStore;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const part = parts[i];
    if (!cursor[part] || typeof cursor[part] !== 'object') {
      cursor[part] = {};
    }
    cursor = cursor[part] as Record<string, unknown>;
  }

  cursor[parts[parts.length - 1]] = deepClone(value);
};

const removeValueAtPath = (path: string): void => {
  const parts = splitPath(path);
  if (parts.length === 0) {
    clearMockDb();
    return;
  }

  let cursor: Record<string, unknown> = mockDbStore;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const part = parts[i];
    if (!cursor[part] || typeof cursor[part] !== 'object') {
      return;
    }
    cursor = cursor[part] as Record<string, unknown>;
  }

  delete cursor[parts[parts.length - 1]];
};

const createSnapshot = (value: unknown) => ({
  exists: () => value !== undefined && value !== null,
  val: () => deepClone(value),
});

const applyQueryFilters = (data: unknown, constraints: Array<{ type: string; [key: string]: unknown }>): unknown => {
  if (!data || typeof data !== 'object') {
    return null;
  }

  let entries = Object.entries(data as Record<string, unknown>);
  const orderByConstraint = constraints.find((c) => c.type === 'orderByChild');
  const equalToConstraint = constraints.find((c) => c.type === 'equalTo');

  if (orderByConstraint && equalToConstraint) {
    const child = orderByConstraint.child as string;
    const expected = equalToConstraint.value;
    entries = entries.filter(([, value]) => {
      if (!value || typeof value !== 'object') return false;
      return (value as Record<string, unknown>)[child] === expected;
    });
  }

  if (entries.length === 0) {
    return null;
  }

  return Object.fromEntries(entries);
};

vi.mock('../../services/firebase', () => ({
  database: {},
  auth: { currentUser: { uid: 'teacher-test-uid-123' } },
}));


vi.mock('../../services/notificationProducerClient', () => ({
  notifyCommittedEvent: vi.fn(async () => ({
    status: 'written', delivered: 1, failed: 0, unknown: 0, unattempted: 0,
  })),
}));

vi.mock('firebase/database', () => {
  const ref = vi.fn((_db: unknown, path = '') => ({ path: normalizePath(path) }));
  let pushCounter = 0;
  const push = vi.fn((_target: { path: string }) => {
    pushCounter += 1;
    return { key: `mock-push-${pushCounter}` };
  });
  const query = vi.fn((target: { path: string }, ...constraints: Array<{ type: string; [key: string]: unknown }>) => ({
    path: target.path,
    constraints,
  }));
  const orderByChild = vi.fn((child: string) => ({ type: 'orderByChild', child }));
  const equalTo = vi.fn((value: unknown) => ({ type: 'equalTo', value }));

  const set = vi.fn(async (target: { path: string }, value: unknown) => {
    setValueAtPath(target.path, value);
  });

  const get = vi.fn(async (target: { path: string; constraints?: Array<{ type: string; [key: string]: unknown }> }) => {
    if (Array.isArray(target.constraints)) {
      const data = getValueAtPath(target.path);
      return createSnapshot(applyQueryFilters(data, target.constraints));
    }
    return createSnapshot(getValueAtPath(target.path));
  });

  const remove = vi.fn(async (target: { path: string }) => {
    removeValueAtPath(target.path);
  });
  const serverTimestamp = vi.fn(() => ({ '.sv': 'timestamp' }));

  const update = vi.fn(async (target: { path: string }, updates: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(updates)) {
      const fullPath = [target.path, normalizePath(key)].filter(Boolean).join('/');
      if (value === null) {
        removeValueAtPath(fullPath);
      } else {
        setValueAtPath(fullPath, value);
      }
    }
  });

  const onValue = vi.fn();
  const off = vi.fn();

  return {
    ref,
    push,
    set,
    get,
    update,
    query,
    orderByChild,
    equalTo,
    remove,
    serverTimestamp,
    onValue,
    off,
  };
});

import {
  createClass,
  getClass,
  getClasses,
  getTeacherClassesWithMembers,
  enrollStudent,
  getStudentClasses,
  addStudent,
  assignTestToClass,
  removeStudentFromClass,
  approveClassStudent,
  rejectClassStudent,
  deleteClass,
  updateClassStatus,
} from '../../services/classManager';
import { auth, database } from '../../services/firebase';
import { ref, set, get, update } from 'firebase/database';
import { notifyCommittedEvent } from '../../services/notificationProducerClient';

const enrollAsStudent = async (...args: Parameters<typeof enrollStudent>) =>
  asActor(args[1], () => enrollStudent(...args));
const approveAsTeacher = async (classId: string, studentId: string, teacherId: string) =>
  asActor(teacherId, () => approveClassStudent(classId, studentId, teacherId));
const rejectAsTeacher = async (classId: string, studentId: string, teacherId = TEST_TEACHER_UID) =>
  asActor(teacherId, () => rejectClassStudent(classId, studentId));
const removeAsTeacher = async (classId: string, studentId: string, teacherId = TEST_TEACHER_UID) =>
  asActor(teacherId, () => removeStudentFromClass(classId, studentId));
// Test data
const TEST_TEACHER_UID = 'teacher-test-uid-123';
const TEST_TEACHER_UID_2 = 'teacher-test-uid-456';
const TEST_STUDENT_UID = 'student-test-uid-789';
const TEST_STUDENT_UID_2 = 'student-test-uid-012';

const asActor = async <T>(uid: string, action: () => Promise<T>): Promise<T> => {
  const previous = auth.currentUser?.uid;
  auth.currentUser = { uid } as typeof auth.currentUser;
  try {
    return await action();
  } finally {
    auth.currentUser = previous ? { uid: previous } as typeof auth.currentUser : null;
  }
};

// Cleanup helper
const cleanupTestData = async () => {
  clearMockDb();
};

describe('Class Manager - Class Creation', () => {
  beforeEach(async () => {
    await cleanupTestData();
  });

  afterEach(async () => {
    await cleanupTestData();
  });

  it('returns pending approval counts separately from active members and never includes another teacher', async () => {
    const own = await createClass({ name: 'Own class' }, TEST_TEACHER_UID);
    await createClass({ name: 'Other teacher' }, TEST_TEACHER_UID_2);
    await set(ref(database, `classes/${own.classId}/students`), {
      active: { uid: 'active', name: 'Active', status: 'active' },
      pending: { uid: 'pending', name: 'Pending', status: 'pending_approval' },
      removed: { uid: 'removed', name: 'Removed', status: 'removed' },
    });
    const rows = await getTeacherClassesWithMembers(TEST_TEACHER_UID);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: own.classId, studentIds: ['active'], pendingRequestCount: 1 });
  });

  it('should create a class with teacher UID as ownerId', async () => {
    const result = await createClass(
      {
        name: 'Test Class - Math 101',
        description: 'Test description',
      },
      TEST_TEACHER_UID
    );

    expect(result.success).toBe(true);
    expect(result.classId).toBeDefined();
    expect(result.classCode).toBeDefined();

    // Verify the class was created with correct ownerId
    const classData = await getClass(result.classId!);
    expect(classData).toBeDefined();
    expect(classData?.createdBy).toBe(TEST_TEACHER_UID);
    expect(classData?.name).toBe('Test Class - Math 101');
    expect(classData?.status).toBe('active');

    const legacySessionSnapshot = await get(ref(database, `game_sessions/${result.classId}`));
    expect(legacySessionSnapshot.val()).toMatchObject({
      createdByUserId: TEST_TEACHER_UID,
      createdBy: TEST_TEACHER_UID,
      teacherId: TEST_TEACHER_UID,
    });
  });

  it('should generate unique class codes', async () => {
    const result1 = await createClass(
      { name: 'Test Class 1' },
      TEST_TEACHER_UID
    );
    const result2 = await createClass(
      { name: 'Test Class 2' },
      TEST_TEACHER_UID
    );

    expect(result1.success).toBe(true);
    expect(result2.success).toBe(true);
    expect(result1.classCode).not.toBe(result2.classCode);
  });

  it('should initialize class with default settings', async () => {
    const result = await createClass(
      { name: 'Test Class - Defaults' },
      TEST_TEACHER_UID
    );

    const classData = await getClass(result.classId!);
    expect(classData?.settings).toBeDefined();
    expect(classData?.settings.allowLateJoin).toBe(true);
    expect(classData?.settings.requireEmail).toBe(false);
    expect(classData?.settings.maxStudents).toBe(100);
    expect(classData?.stats.totalStudents).toBe(0);
    expect(classData?.stats.totalAssignments).toBe(0);
  });

  it('should create class with custom settings', async () => {
    const result = await createClass(
      {
        name: 'Test Class - Custom',
        settings: {
          allowLateJoin: false,
          requireEmail: true,
          allowSelfStudy: true,
          maxStudents: 50,
        },
      },
      TEST_TEACHER_UID
    );

    const classData = await getClass(result.classId!);
    expect(classData?.settings.allowLateJoin).toBe(false);
    expect(classData?.settings.requireEmail).toBe(true);
    expect(classData?.settings.allowSelfStudy).toBe(true);
    expect(classData?.settings.maxStudents).toBe(50);
  });
});

describe('Class Manager - Remove Student', () => {
  let testClassId: string;

  beforeEach(async () => {
    await cleanupTestData();

    const result = await createClass(
      { name: 'Test Class - Remove Student' },
      TEST_TEACHER_UID
    );
    testClassId = result.classId!;

    await enrollAsStudent(
      testClassId,
      TEST_STUDENT_UID,
      'Test Student',
      'student@test.com'
    );

    await set(ref(database, 'course_enrollments/enrollment-remove'), {
      id: 'enrollment-remove',
      studentId: TEST_STUDENT_UID,
      courseId: 'course-1',
      sourceClassId: testClassId,
      status: 'active',
    });

    await set(ref(database, 'course_enrollments/enrollment-keep'), {
      id: 'enrollment-keep',
      studentId: TEST_STUDENT_UID,
      courseId: 'course-2',
      sourceClassId: 'other-class',
      status: 'active',
    });
  });

  afterEach(async () => {
    await cleanupTestData();
  });

  it('should remove student from class and matching class-based enrollments', async () => {
    const result = await removeAsTeacher(testClassId, TEST_STUDENT_UID);
    expect(result.success).toBe(true);

    const classData = await getClass(testClassId);
    expect(classData?.students[TEST_STUDENT_UID]).toBeUndefined();

    const enrollments = (await get(ref(database, 'course_enrollments'))).val() as Record<string, unknown>;
    expect(enrollments?.['enrollment-remove']).toBeUndefined();
    expect(enrollments?.['enrollment-keep']).toBeDefined();
  });

  it('keeps canonical roster removal durable when optional cleanup is denied', async () => {
    const updateMock = vi.mocked(update);
    const originalUpdate = updateMock.getMockImplementation();

    if (!originalUpdate) {
      throw new Error('Expected mocked firebase update implementation');
    }

    const touchedPaths: string[] = [];
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    updateMock.mockImplementation(async (target, updates) => {
      const targetPath = (target as { path: string }).path;
      const paths = Object.keys(updates).map((key) => (
        [targetPath, normalizePath(key)].filter(Boolean).join('/')
      ));
      touchedPaths.push(...paths);

      if (paths.some((path) => path.startsWith(`student_classes/${TEST_STUDENT_UID}/${testClassId}`)
        || path.startsWith('course_enrollments/'))) {
        throw new Error('permission_denied');
      }

      return originalUpdate(target, updates);
    });

    try {
      const result = await removeAsTeacher(testClassId, TEST_STUDENT_UID);

      expect(result.success).toBe(true);
      expect((await get(ref(database, `classes/${testClassId}/students/${TEST_STUDENT_UID}`))).exists()).toBe(false);
      expect((await get(ref(database, `student_classes/${TEST_STUDENT_UID}/${testClassId}`))).exists()).toBe(true);
      expect((await get(ref(database, 'course_enrollments/enrollment-remove'))).exists()).toBe(true);
      expect(touchedPaths.some((path) => path.startsWith(`game_sessions/${testClassId}`))).toBe(false);
    } finally {
      updateMock.mockImplementation(originalUpdate);
      warnSpy.mockRestore();
    }
  });

  it('should return an error when student does not exist in class', async () => {
    const result = await removeAsTeacher(testClassId, 'missing-student-id');
    expect(result.success).toBe(false);
    expect(result.error).toContain('Student not found');
  });
});

describe('Class Manager - Teacher Access Control', () => {
  let teacherAClassId: string;
  let teacherBClassId: string;

  beforeEach(async () => {
    await cleanupTestData();

    // Create classes for two different teachers
    const resultA = await createClass(
      { name: 'Test Class - Teacher A' },
      TEST_TEACHER_UID
    );
    const resultB = await createClass(
      { name: 'Test Class - Teacher B' },
      TEST_TEACHER_UID_2
    );

    teacherAClassId = resultA.classId!;
    teacherBClassId = resultB.classId!;
  });

  afterEach(async () => {
    await cleanupTestData();
  });

  it('should only return classes created by specific teacher', async () => {
    const teacherAClasses = await getClasses(TEST_TEACHER_UID);
    const teacherBClasses = await getClasses(TEST_TEACHER_UID_2);

    expect(teacherAClasses.length).toBeGreaterThanOrEqual(1);
    expect(teacherBClasses.length).toBeGreaterThanOrEqual(1);

    // Teacher A should only see their own classes
    const teacherAClassIds = teacherAClasses.map(c => c.id);
    expect(teacherAClassIds).toContain(teacherAClassId);
    expect(teacherAClassIds).not.toContain(teacherBClassId);

    // Teacher B should only see their own classes
    const teacherBClassIds = teacherBClasses.map(c => c.id);
    expect(teacherBClassIds).toContain(teacherBClassId);
    expect(teacherBClassIds).not.toContain(teacherAClassId);
  });

  it('does not emit trace logs when loading teacher classes', async () => {
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    await getClasses(TEST_TEACHER_UID);

    expect(consoleSpy).not.toHaveBeenCalled();
  });

  it('normalizes legacy class rows missing status before returning list summaries', async () => {
    await set(ref(database, 'classes/legacy-no-status'), {
      id: 'legacy-no-status',
      createdBy: TEST_TEACHER_UID,
      name: 'Legacy No Status',
      createdAt: 1700000000000,
      students: {},
      assignments: {},
    });

    const classes = await getClasses(TEST_TEACHER_UID);
    const legacyClass = classes.find((entry) => entry.id === 'legacy-no-status');

    expect(legacyClass).toMatchObject({
      id: 'legacy-no-status',
      classCode: 'legacy-no-status',
      name: 'Legacy No Status',
      status: 'active',
    });
  });

  it('normalizes legacy class rows before returning detail records', async () => {
    await set(ref(database, 'classes/legacy-waiting'), {
      createdBy: TEST_TEACHER_UID,
      name: 'Legacy Waiting',
      status: 'waiting',
      createdAt: 1700000000000,
    });

    const classData = await getClass('legacy-waiting');

    expect(classData).toMatchObject({
      id: 'legacy-waiting',
      classCode: 'legacy-waiting',
      name: 'Legacy Waiting',
      status: 'active',
      students: {},
      assignments: {},
    });
  });

  it('normalizes legacy student rows before returning detail records', async () => {
    await set(ref(database, 'classes/legacy-students'), {
      createdBy: TEST_TEACHER_UID,
      name: 'Legacy Students',
      status: 'active',
      createdAt: 1_700_000_000_000,
      students: {
        'student-with-missing-fields': {
          email: 'student@example.com',
        },
      },
    });

    const classData = await getClass('legacy-students');

    expect(classData?.students['student-with-missing-fields']).toMatchObject({
      id: 'student-with-missing-fields',
      name: 'student@example.com',
      joinedAt: 1_700_000_000_000,
      lastActiveAt: 1_700_000_000_000,
      isOnline: false,
      assignments: {},
    });
    expect(classData?.stats.activeStudents).toBe(1);
  });

  it('should verify teacher can only manage their own classes', async () => {
    const classA = await getClass(teacherAClassId);
    const classB = await getClass(teacherBClassId);

    expect(classA?.createdBy).toBe(TEST_TEACHER_UID);
    expect(classB?.createdBy).toBe(TEST_TEACHER_UID_2);
    expect(classA?.createdBy).not.toBe(classB?.createdBy);
  });
});

describe('Class Manager - Student Enrollment', () => {
  let testClassId: string;

  beforeEach(async () => {
    await cleanupTestData();

    const result = await createClass(
      { name: 'Test Class - Enrollment' },
      TEST_TEACHER_UID
    );
    testClassId = result.classId!;
  });

  afterEach(async () => {
    await cleanupTestData();
  });

  it('should enroll authenticated student in class', async () => {
    const result = await enrollAsStudent(
      testClassId,
      TEST_STUDENT_UID,
      'Test Student',
      'student@test.com'
    );

    expect(result.success).toBe(true);
    expect(result.classId).toBe(testClassId);

    // Verify student was added to class
    const classData = await getClass(testClassId);
    expect(classData?.students[TEST_STUDENT_UID]).toBeDefined();
    expect(classData?.students[TEST_STUDENT_UID].uid).toBe(TEST_STUDENT_UID);
    expect(classData?.students[TEST_STUDENT_UID].name).toBe('Test Student');
    expect(classData?.students[TEST_STUDENT_UID].email).toBe('student@test.com');

    const legacyPlayer = await get(ref(database, `game_sessions/${testClassId}/players/${TEST_STUDENT_UID}`));
    expect(legacyPlayer.exists()).toBe(false);
    expect(notifyCommittedEvent).toHaveBeenCalledWith(expect.objectContaining({
      eventKind: 'class-membership', action: 'join-pending', classId: testClassId, studentId: TEST_STUDENT_UID,
    }));
  });

  it('should prevent duplicate enrollment', async () => {
    // Enroll once
    await enrollAsStudent(
      testClassId,
      TEST_STUDENT_UID,
      'Test Student',
      'student@test.com'
    );

    // Try to enroll again
    const result = await enrollAsStudent(
      testClassId,
      TEST_STUDENT_UID,
      'Test Student',
      'student@test.com'
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('Already enrolled');
  });

  it('should fail enrollment for non-existent class', async () => {
    const result = await enrollAsStudent(
      'INVALID-CODE',
      TEST_STUDENT_UID,
      'Test Student',
      'student@test.com'
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('not found');
  });

  it('should fail enrollment for archived class', async () => {
    // Archive the class
    await updateClassStatus(testClassId, 'archived');

    const result = await enrollAsStudent(
      testClassId,
      TEST_STUDENT_UID,
      'Test Student',
      'student@test.com'
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('not active');
  });

  it('should enforce max students limit', async () => {
    // Create class with max 2 students
    const result = await createClass(
      {
        name: 'Test Class - Limited',
        settings: { maxStudents: 2 },
      },
      TEST_TEACHER_UID
    );
    const limitedClassId = result.classId!;

    // Enroll and approve 2 students so class reaches maxStudents capacity
    await enrollAsStudent(limitedClassId, TEST_STUDENT_UID, 'Student 1', 'student1@test.com');
    await approveAsTeacher(limitedClassId, TEST_STUDENT_UID, TEST_TEACHER_UID);
    await enrollAsStudent(limitedClassId, TEST_STUDENT_UID_2, 'Student 2', 'student2@test.com');
    await approveAsTeacher(limitedClassId, TEST_STUDENT_UID_2, TEST_TEACHER_UID);

    // Try to enroll 3rd student
    const thirdResult = await enrollAsStudent(
      limitedClassId,
      'student-3',
      'Student 3',
      'student3@test.com'
    );

    expect(thirdResult.success).toBe(false);
    expect(thirdResult.error).toContain('full');
  });

  it('enforces maxStudents across sequential and concurrent approvals of pending requests', async () => {
    const created = await createClass(
      {
        name: 'One-Seat Class',
        settings: { maxStudents: 1 },
      },
      TEST_TEACHER_UID
    );
    const oneSeatClassId = created.classId!;

    // Two students submit pending requests while 0 seats are occupied
    const join1 = await enrollAsStudent(oneSeatClassId, TEST_STUDENT_UID, 'Student 1', 'student1@test.com');
    const join2 = await enrollAsStudent(oneSeatClassId, TEST_STUDENT_UID_2, 'Student 2', 'student2@test.com');
    expect(join1.success).toBe(true);
    expect(join2.success).toBe(true);

    // First approval fills the only seat; second sequential approval must fail with Class is full
    const approve1 = await approveAsTeacher(oneSeatClassId, TEST_STUDENT_UID, TEST_TEACHER_UID);
    const approve2 = await approveAsTeacher(oneSeatClassId, TEST_STUDENT_UID_2, TEST_TEACHER_UID);
    expect(approve1.success).toBe(true);
    expect(approve2.success).toBe(false);
    expect(approve2.error).toContain('full');

    const afterSequential = await getClass(oneSeatClassId);
    expect(afterSequential?.students[TEST_STUDENT_UID]?.status).toBe('active');
    expect(afterSequential?.students[TEST_STUDENT_UID_2]?.status).toBe('pending_approval');
    expect(afterSequential?.stats.totalStudents).toBe(1);

    // Concurrent approvals on a fresh 1-seat class must also only admit 1 student
    const createdConcurrent = await createClass(
      {
        name: 'One-Seat Concurrent Class',
        settings: { maxStudents: 1 },
      },
      TEST_TEACHER_UID
    );
    const concurrentClassId = createdConcurrent.classId!;
    await enrollAsStudent(concurrentClassId, TEST_STUDENT_UID, 'Student 1', 'student1@test.com');
    await enrollAsStudent(concurrentClassId, TEST_STUDENT_UID_2, 'Student 2', 'student2@test.com');

    const [firstConcurrent, secondConcurrent] = await Promise.all([
      approveAsTeacher(concurrentClassId, TEST_STUDENT_UID, TEST_TEACHER_UID),
      approveAsTeacher(concurrentClassId, TEST_STUDENT_UID_2, TEST_TEACHER_UID),
    ]);
    expect([firstConcurrent.success, secondConcurrent.success].filter(Boolean)).toHaveLength(1);
    expect([firstConcurrent.error, secondConcurrent.error].some((msg) => msg?.includes('full'))).toBe(true);
  });

  it('uses persisted stats/totalStudents (0 when absent) for CAS instead of synthesized pending roster count', async () => {
    const created = await createClass(
      {
        name: 'No-Stats Legacy Class',
        settings: { maxStudents: 1 },
      },
      TEST_TEACHER_UID
    );
    const noStatsClassId = created.classId!;

    await enrollAsStudent(noStatsClassId, TEST_STUDENT_UID, 'Student 1', 'student1@test.com');
    // Simulate a legacy class record with no persisted stats node in RTDB
    removeValueAtPath(`classes/${noStatsClassId}/stats`);

    const approveResult = await approveAsTeacher(noStatsClassId, TEST_STUDENT_UID, TEST_TEACHER_UID);
    expect(approveResult.success).toBe(true);

    const storedStats = getValueAtPath(`classes/${noStatsClassId}/stats`) as Record<string, unknown>;
    expect(storedStats).toMatchObject({
      totalStudents: 1,
      activeStudents: 1,
      lastSeatStudentId: TEST_STUDENT_UID,
    });
  });

  it('bootstraps a missing stats/totalStudents counter from the roster so existing seats are never undercounted', async () => {
    const created = await createClass(
      { name: 'Counterless Seats Class', settings: { maxStudents: 3 } },
      TEST_TEACHER_UID
    );
    const classId = created.classId!;

    await enrollStudent(classId, TEST_STUDENT_UID, 'Student 1', 'student1@test.com', { approvalMode: 'active' });
    await enrollStudent(classId, TEST_STUDENT_UID_2, 'Student 2', 'student2@test.com', { approvalMode: 'active' });
    // A pending applicant must not count toward the bootstrapped seat counter.
    await enrollAsStudent(classId, 'student-pending', 'Pending', 'pending@test.com');
    removeValueAtPath(`classes/${classId}/stats`);

    const third = await enrollStudent(classId, 'student-3', 'Student 3', 'student3@test.com', { approvalMode: 'active' });
    expect(third.success).toBe(true);
    expect(getValueAtPath(`classes/${classId}/stats`)).toMatchObject({
      totalStudents: 3,
      activeStudents: 3,
      lastSeatStudentId: 'student-3',
    });

    const guest = await addStudent(classId, 'Guest');
    expect(guest.success).toBe(false);
    expect(guest.error).toContain('full');

    const approve = await approveAsTeacher(classId, 'student-pending', TEST_TEACHER_UID);
    expect(approve.success).toBe(false);
    expect(approve.error).toContain('full');
  });

  it('bootstraps the counter from the roster for guest adds and approvals on a counterless class', async () => {
    const created = await createClass(
      { name: 'Counterless Guest Class', settings: { maxStudents: 4 } },
      TEST_TEACHER_UID
    );
    const classId = created.classId!;

    await enrollStudent(classId, TEST_STUDENT_UID, 'Student 1', 'student1@test.com', { approvalMode: 'active' });
    await enrollStudent(classId, TEST_STUDENT_UID_2, 'Student 2', 'student2@test.com', { approvalMode: 'active' });
    removeValueAtPath(`classes/${classId}/stats`);

    const guest = await addStudent(classId, 'Guest');
    expect(guest.success).toBe(true);
    expect(getValueAtPath(`classes/${classId}/stats`)).toMatchObject({ totalStudents: 3, activeStudents: 3 });

    await enrollAsStudent(classId, 'student-pending', 'Pending', 'pending@test.com');
    removeValueAtPath(`classes/${classId}/stats`);
    const approve = await approveAsTeacher(classId, 'student-pending', TEST_TEACHER_UID);
    expect(approve.success).toBe(true);
    expect(getValueAtPath(`classes/${classId}/stats`)).toMatchObject({
      totalStudents: 4,
      activeStudents: 4,
      lastSeatStudentId: 'student-pending',
    });
  });

  it('does not invent a seat counter when removing from a counterless class', async () => {
    const created = await createClass(
      { name: 'Counterless Removal Class', settings: { maxStudents: 2 } },
      TEST_TEACHER_UID
    );
    const classId = created.classId!;

    await enrollStudent(classId, TEST_STUDENT_UID, 'Student 1', 'student1@test.com', { approvalMode: 'active' });
    await enrollStudent(classId, TEST_STUDENT_UID_2, 'Student 2', 'student2@test.com', { approvalMode: 'active' });
    removeValueAtPath(`classes/${classId}/stats`);

    const removed = await removeStudentFromClass(classId, TEST_STUDENT_UID);
    expect(removed.success).toBe(true);
    const stats = getValueAtPath(`classes/${classId}/stats`) as Record<string, unknown>;
    expect(stats).toMatchObject({ activeStudents: 1 });
    expect(stats).not.toHaveProperty('totalStudents');

    // The next seat write bootstraps the counter from the real roster (1 active + 1 new).
    const rejoin = await enrollStudent(classId, 'student-3', 'Student 3', 'student3@test.com', { approvalMode: 'active' });
    expect(rejoin.success).toBe(true);
    expect(getValueAtPath(`classes/${classId}/stats`)).toMatchObject({ totalStudents: 2, activeStudents: 2 });
    const full = await addStudent(classId, 'Guest');
    expect(full.success).toBe(false);
  });

  it('reports failure and commits nothing when capacity CAS attempts are exhausted', async () => {
    const created = await createClass(
      { name: 'CAS Exhaustion Class', settings: { maxStudents: 5 } },
      TEST_TEACHER_UID
    );
    const classId = created.classId!;
    await enrollStudent(classId, TEST_STUDENT_UID, 'Student 1', 'student1@test.com', { approvalMode: 'active' });
    await enrollAsStudent(classId, 'student-pending', 'Pending', 'pending@test.com');

    const updateMock = vi.mocked(update);
    const originalUpdate = updateMock.getMockImplementation();
    if (!originalUpdate) {
      throw new Error('Expected mocked firebase update implementation');
    }
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let counterWrites = 0;
    updateMock.mockImplementation(async (target, updates) => {
      if (Object.keys(updates).some((key) => key.endsWith('stats/totalStudents'))) {
        counterWrites += 1;
        throw Object.assign(new Error('PERMISSION_DENIED: Permission denied'), { code: 'PERMISSION_DENIED' });
      }
      return originalUpdate(target, updates);
    });

    try {
      const enrolled = await enrollStudent(classId, TEST_STUDENT_UID_2, 'Student 2', 'student2@test.com', { approvalMode: 'active' });
      expect(enrolled.success).toBe(false);
      expect(counterWrites).toBe(3);

      counterWrites = 0;
      const guest = await addStudent(classId, 'Guest');
      expect(guest.success).toBe(false);
      expect(counterWrites).toBe(3);

      counterWrites = 0;
      const approved = await approveAsTeacher(classId, 'student-pending', TEST_TEACHER_UID);
      expect(approved.success).toBe(false);
      expect(counterWrites).toBe(3);

      counterWrites = 0;
      const removed = await removeStudentFromClass(classId, TEST_STUDENT_UID);
      expect(removed.success).toBe(false);
      expect(counterWrites).toBe(3);
    } finally {
      updateMock.mockImplementation(originalUpdate);
      errorSpy.mockRestore();
    }

    const classData = getValueAtPath(`classes/${classId}`) as {
      students: Record<string, { status?: string }>;
      stats: Record<string, unknown>;
    };
    expect(Object.keys(classData.students).sort()).toEqual([TEST_STUDENT_UID, 'student-pending'].sort());
    expect(classData.students['student-pending'].status).toBe('pending_approval');
    expect(classData.stats).toMatchObject({ totalStudents: 1 });
  });

  it('serializes concurrent student removals so stats/totalStudents reaches 0 and re-opens capacity', async () => {
    const created = await createClass(
      {
        name: 'Two-Seat Removal Class',
        settings: { maxStudents: 2 },
      },
      TEST_TEACHER_UID
    );
    const classId = created.classId!;

    await enrollStudent(classId, TEST_STUDENT_UID, 'Student 1', 'student1@test.com', { approvalMode: 'active' });
    await enrollStudent(classId, TEST_STUDENT_UID_2, 'Student 2', 'student2@test.com', { approvalMode: 'active' });

    const [r1, r2] = await Promise.all([
      removeStudentFromClass(classId, TEST_STUDENT_UID),
      removeStudentFromClass(classId, TEST_STUDENT_UID_2),
    ]);
    expect(r1.success).toBe(true);
    expect(r2.success).toBe(true);

    const storedStats = getValueAtPath(`classes/${classId}/stats`) as Record<string, unknown>;
    expect(storedStats).toMatchObject({
      totalStudents: 0,
      activeStudents: 0,
    });

    // Re-enrolling a new student succeeds immediately after both removals
    const rejoin = await enrollStudent(classId, 'student-3', 'Student 3', 'student3@test.com', { approvalMode: 'active' });
    expect(rejoin.success).toBe(true);
  });

  it('keeps the membership roster authoritative when a student self-joins', async () => {
    const beforeData = await getClass(testClassId);
    const beforeCount = beforeData?.stats.totalStudents || 0;

    await enrollAsStudent(
      testClassId,
      TEST_STUDENT_UID,
      'Test Student',
      'student@test.com'
    );

    const afterData = await getClass(testClassId);
    expect(afterData?.students[TEST_STUDENT_UID]).toMatchObject({ status: 'pending_approval' });
    // These auxiliary counters are owner-written; a student self-join cannot update them.
    expect(afterData?.stats.totalStudents).toBe(beforeCount);
    expect(afterData?.stats.activeStudents).toBe(beforeCount);
  });
});

describe('Class Manager - Student Access Control', () => {
  let class1Id: string;
  let class2Id: string;

  beforeEach(async () => {
    await cleanupTestData();

    // Create two classes
    const result1 = await createClass(
      { name: 'Test Class 1' },
      TEST_TEACHER_UID
    );
    const result2 = await createClass(
      { name: 'Test Class 2' },
      TEST_TEACHER_UID
    );

    class1Id = result1.classId!;
    class2Id = result2.classId!;

    // Approve enrollment in class 1 only
    await enrollAsStudent(class1Id, TEST_STUDENT_UID, 'Test Student', 'student@test.com');
    await approveAsTeacher(class1Id, TEST_STUDENT_UID, TEST_TEACHER_UID);
  });

  afterEach(async () => {
    await cleanupTestData();
  });

  it('should return only classes student is enrolled in', async () => {
    const studentClasses = await getStudentClasses(TEST_STUDENT_UID);

    expect(studentClasses.length).toBeGreaterThanOrEqual(1);
    
    const classIds = studentClasses.map(c => c.id);
    expect(classIds).toContain(class1Id);
    expect(classIds).not.toContain(class2Id);
  });

  it('should return empty array for student with no enrollments', async () => {
    const studentClasses = await getStudentClasses('non-enrolled-student');
    expect(studentClasses).toEqual([]);
  });

  it('should return empty array without scanning root classes when student-owned projection is absent', async () => {
    await set(ref(database, `student_classes/${TEST_STUDENT_UID}`), null);

    const getMock = vi.mocked(get);
    getMock.mockClear();

    const studentClasses = await getStudentClasses(TEST_STUDENT_UID);

    expect(studentClasses).toEqual([]);
    expect(getMock).not.toHaveBeenCalledWith(expect.objectContaining({ path: 'classes' }));
  });

  it('should use the student-owned projection without losing indexed classes when the legacy root scan is denied', async () => {
    await set(ref(database, `student_classes/${TEST_STUDENT_UID}`), {
      [class1Id]: {
        joinedAt: Date.now(),
        status: 'active',
      },
    });

    const getMock = vi.mocked(get);
    const originalGet = getMock.getMockImplementation();
    if (!originalGet) {
      throw new Error('Expected mocked firebase get implementation');
    }

    getMock.mockClear();
    getMock.mockImplementation(async (target) => {
      if ((target as { path: string }).path === 'classes') {
        throw new Error('permission_denied');
      }

      return originalGet(target);
    });

    try {
      const studentClasses = await getStudentClasses(TEST_STUDENT_UID);

      expect(studentClasses.map((cls) => cls.id)).toEqual([class1Id]);
      expect(getMock).not.toHaveBeenCalledWith(expect.objectContaining({ path: 'classes' }));
    } finally {
      getMock.mockImplementation(originalGet);
    }
  });

  it('should verify student can only access enrolled classes', async () => {
    const class1Data = await getClass(class1Id);
    const class2Data = await getClass(class2Id);

    // Student should be in class 1
    expect(class1Data?.students[TEST_STUDENT_UID]).toBeDefined();

    // Student should NOT be in class 2
    expect(class2Data?.students[TEST_STUDENT_UID]).toBeUndefined();
  });
});

describe('Class Manager - Guest Students', () => {
  let testClassId: string;

  beforeEach(async () => {
    await cleanupTestData();

    const result = await createClass(
      { name: 'Test Class - Guests' },
      TEST_TEACHER_UID
    );
    testClassId = result.classId!;
  });

  afterEach(async () => {
    await cleanupTestData();
  });

  it('should add guest student without UID', async () => {
    const result = await addStudent(
      testClassId,
      'Guest Student',
      'guest@test.com'
    );

    expect(result.success).toBe(true);
    expect(result.studentId).toBeDefined();

    // Verify guest was added
    const classData = await getClass(testClassId);
    const guestStudent = classData?.students[result.studentId!];
    expect(guestStudent).toBeDefined();
    expect(guestStudent?.name).toBe('Guest Student');
    expect(guestStudent?.uid).toBeUndefined(); // Guests don't have UID
  });

  it('should distinguish between authenticated and guest students', async () => {
    // Add authenticated student
    await enrollAsStudent(
      testClassId,
      TEST_STUDENT_UID,
      'Auth Student',
      'auth@test.com'
    );

    // Add guest student
    const guestResult = await addStudent(
      testClassId,
      'Guest Student'
    );

    const classData = await getClass(testClassId);
    
    // Authenticated student should have UID
    expect(classData?.students[TEST_STUDENT_UID].uid).toBe(TEST_STUDENT_UID);
    
    // Guest student should NOT have UID
    expect(classData?.students[guestResult.studentId!].uid).toBeUndefined();
  });

  it('should write student class projection for authenticated enrollments', async () => {
    await enrollAsStudent(
      testClassId,
      TEST_STUDENT_UID,
      'Auth Student',
      'auth@test.com'
    );

    const projectionSnapshot = await get(ref(database, `student_classes/${TEST_STUDENT_UID}/${testClassId}`));
    expect(projectionSnapshot.exists()).toBe(true);
    expect(projectionSnapshot.val()).toMatchObject({
      status: 'pending_approval',
    });
  });
});

describe('Class Manager - Student Membership Projection', () => {
  let testClassId: string;

  beforeEach(async () => {
    await cleanupTestData();

    const result = await createClass(
      { name: 'Projected Class' },
      TEST_TEACHER_UID
    );
    testClassId = result.classId!;
  });

  afterEach(async () => {
    await cleanupTestData();
  });

  it('should promote projection status when a student is approved', async () => {
    await enrollAsStudent(testClassId, TEST_STUDENT_UID, 'Projected Student', 'student@test.com');

    const result = await approveAsTeacher(testClassId, TEST_STUDENT_UID, TEST_TEACHER_UID);

    expect(result.success).toBe(true);
    const projectionSnapshot = await get(ref(database, `student_classes/${TEST_STUDENT_UID}/${testClassId}`));
    expect(projectionSnapshot.val()).toMatchObject({
      status: 'active',
    });
  });

  it('should keep pending self-joins out of student-visible class lists', async () => {
    await enrollAsStudent(testClassId, TEST_STUDENT_UID, 'Projected Student', 'student@test.com');

    const studentClasses = await getStudentClasses(TEST_STUDENT_UID);

    expect(studentClasses).toEqual([]);
  });

  it('should defer class-linked course auto-enrollment until approval', async () => {
    await set(ref(database, 'class_course_links/link-1'), {
      id: 'link-1',
      classId: testClassId,
      courseId: 'course-1',
      linkedAt: Date.now(),
      expiresAt: 0,
      isAutoEnroll: true,
    });

    await enrollAsStudent(testClassId, TEST_STUDENT_UID, 'Projected Student', 'student@test.com');

    expect((await get(ref(database, 'course_enrollments'))).exists()).toBe(false);

    const approved = await approveAsTeacher(testClassId, TEST_STUDENT_UID, TEST_TEACHER_UID);
    expect(approved.success).toBe(true);

    const enrollments = (await get(ref(database, 'course_enrollments'))).val() as Record<string, Record<string, unknown>>;
    expect(Object.values(enrollments)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          studentId: TEST_STUDENT_UID,
          courseId: 'course-1',
          sourceClassId: testClassId,
          status: 'active',
        }),
      ]),
    );
  });

  it('should clean up stale class-based enrollments when a pending student is rejected', async () => {
    await enrollAsStudent(testClassId, TEST_STUDENT_UID, 'Projected Student', 'student@test.com');
    await set(ref(database, 'course_enrollments/enrollment-pending'), {
      id: 'enrollment-pending',
      studentId: TEST_STUDENT_UID,
      courseId: 'course-1',
      sourceClassId: testClassId,
      status: 'active',
    });

    const rejected = await rejectAsTeacher(testClassId, TEST_STUDENT_UID);
    expect(rejected.success).toBe(true);

    expect((await get(ref(database, `student_classes/${TEST_STUDENT_UID}/${testClassId}`))).exists()).toBe(false);
    expect((await get(ref(database, 'course_enrollments/enrollment-pending'))).exists()).toBe(false);
  });

  it('should remove student projection when a student is removed from class', async () => {
    await enrollAsStudent(testClassId, TEST_STUDENT_UID, 'Projected Student', 'student@test.com');

    const result = await removeAsTeacher(testClassId, TEST_STUDENT_UID);

    expect(result.success).toBe(true);
    const projectionSnapshot = await get(ref(database, `student_classes/${TEST_STUDENT_UID}/${testClassId}`));
    expect(projectionSnapshot.exists()).toBe(false);
  });

  it('should remove student projections when a class is deleted', async () => {
    await enrollAsStudent(testClassId, TEST_STUDENT_UID, 'Projected Student', 'student@test.com');
    await enrollAsStudent(testClassId, TEST_STUDENT_UID_2, 'Projected Student 2', 'student2@test.com');

    const deleted = await deleteClass(testClassId);

    expect(deleted).toBe(true);
    expect((await get(ref(database, `student_classes/${TEST_STUDENT_UID}/${testClassId}`))).exists()).toBe(false);
    expect((await get(ref(database, `student_classes/${TEST_STUDENT_UID_2}/${testClassId}`))).exists()).toBe(false);
  });

  it('should not touch legacy game-session rows when a class is deleted', async () => {
    await enrollAsStudent(testClassId, TEST_STUDENT_UID, 'Projected Student', 'student@test.com');

    const updateMock = vi.mocked(update);
    const originalUpdate = updateMock.getMockImplementation();

    if (!originalUpdate) {
      throw new Error('Expected mocked firebase update implementation');
    }

    const touchedPaths: string[] = [];

    updateMock.mockImplementation(async (target, updates) => {
      const targetPath = (target as { path: string }).path;
      touchedPaths.push(...Object.keys(updates).map((key) => (
        [targetPath, normalizePath(key)].filter(Boolean).join('/')
      )));

      return originalUpdate(target, updates);
    });

    try {
      const deleted = await deleteClass(testClassId);

      expect(deleted).toBe(true);
      expect((await get(ref(database, `classes/${testClassId}/status`))).val()).toBe('deleted');
      expect((await get(ref(database, `student_classes/${TEST_STUDENT_UID}/${testClassId}`))).exists()).toBe(false);
      expect(touchedPaths.some((path) => path.startsWith(`game_sessions/${testClassId}`))).toBe(false);
    } finally {
      updateMock.mockImplementation(originalUpdate);
    }
  });

  it('should still delete the class when student membership projection cleanup is denied', async () => {
    await enrollAsStudent(testClassId, TEST_STUDENT_UID, 'Projected Student', 'student@test.com');

    const updateMock = vi.mocked(update);
    const originalUpdate = updateMock.getMockImplementation();

    if (!originalUpdate) {
      throw new Error('Expected mocked firebase update implementation');
    }

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    updateMock.mockImplementation(async (target, updates) => {
      const targetPath = (target as { path: string }).path;
      const touchedPaths = Object.keys(updates).map((key) => (
        [targetPath, normalizePath(key)].filter(Boolean).join('/')
      ));

      if (touchedPaths.includes(`student_classes/${TEST_STUDENT_UID}/${testClassId}`)) {
        throw new Error('permission_denied');
      }

      return originalUpdate(target, updates);
    });

    try {
      const deleted = await deleteClass(testClassId);

      expect(deleted).toBe(true);
      expect((await get(ref(database, `classes/${testClassId}/status`))).val()).toBe('deleted');
      expect((await get(ref(database, `student_classes/${TEST_STUDENT_UID}/${testClassId}`))).exists()).toBe(true);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining(`Failed to clean up student class projections for deleted class ${testClassId}`),
        expect.any(Error),
      );
    } finally {
      updateMock.mockImplementation(originalUpdate);
      warnSpy.mockRestore();
    }
  });
});

describe('Class Manager - Assignment Integration', () => {
  let testClassId: string;

  beforeEach(async () => {
    await cleanupTestData();

    const result = await createClass(
      { name: 'Test Class - Assignments' },
      TEST_TEACHER_UID
    );
    testClassId = result.classId!;
  });

  afterEach(async () => {
    await cleanupTestData();
  });

  it('should assign test to class and update stats', async () => {
    const result = await assignTestToClass({
      classId: testClassId,
      testId: 'test-123',
      testType: 'test',
      testTitle: 'Math Test 1',
      maxAttempts: 2,
      showAnswers: true,
      showScores: true,
    });

    expect(result.success).toBe(true);
    expect(result.assignmentId).toBeDefined();

    // Verify assignment was added
    const classData = await getClass(testClassId);
    expect(classData?.assignments[result.assignmentId!]).toBeDefined();
    expect(classData?.assignments[result.assignmentId!].testTitle).toBe('Math Test 1');
    expect(classData?.stats.totalAssignments).toBe(1);
  });

  it('should track assignment in class summary', async () => {
    // Assign a test
    await assignTestToClass({
      classId: testClassId,
      testId: 'test-123',
      testType: 'test',
      testTitle: 'Math Test 1',
    });

    const classes = await getClasses(TEST_TEACHER_UID);
    const testClass = classes.find(c => c.id === testClassId);

    expect(testClass).toBeDefined();
    expect(testClass?.activeAssignments).toBeGreaterThanOrEqual(1);
  });
});
