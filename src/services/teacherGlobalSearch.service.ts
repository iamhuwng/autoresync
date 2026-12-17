import { onAuthStateChanged } from 'firebase/auth';
import { endBefore, equalTo, get, limitToLast, orderByChild, query, ref } from 'firebase/database';
import { collection, getDocsFromServer, query as firestoreQuery, where } from 'firebase/firestore';
import type { RouteName, RouteParams } from '../constants/routes';
import type { Course } from '../types/course.types';
import type { HomeworkAssignment } from '../types/homework.types';
import type { SecurityAuthContext } from '../types/security.types';
import { auth, database, firestore } from './firebase';
import { getAssignmentsByTeacher } from './assignmentManager';
import { getTeacherClassesWithMembers } from './classManager';
import { getUserById } from './userService';
import {
  listMaterialSummaryPage, type MaterialSummaryListQuery, type MaterialSummaryPageCursor,
  type MaterialSummaryPageReader,
} from './materialCatalog/materialSummaryPort.service';

export type TeacherSearchKind = 'Materials' | 'Homework' | 'Classes' | 'Courses' | 'Students';
export type TeacherSearchGroup = 'Your work' | 'Public Library';
type Source = TeacherSearchKind | 'Public Library';

export interface TeacherSearchResult {
  readonly id: string;
  readonly kind: TeacherSearchKind;
  readonly group: TeacherSearchGroup;
  readonly title: string;
  readonly context: string;
  readonly updatedAt: number;
  readonly public?: boolean;
  readonly destination: { readonly route: RouteName; readonly params: RouteParams };
  readonly searchText: string;
  readonly primary: readonly string[];
}

export interface TeacherSearchIndex {
  readonly results: readonly TeacherSearchResult[];
  readonly unavailableSources: readonly Source[];
  readonly deniedSources: readonly Source[];
  readonly loadedAt: number;
}

const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/đ/g, 'd').trim().replace(/\s+/g, ' ');

type Field = string | number | undefined | null;
function indexRow(row: Omit<TeacherSearchResult, 'searchText' | 'primary' | 'group'>,
  metadata: Field[], identifiers: Field[] = [], group: TeacherSearchGroup = 'Your work'): TeacherSearchResult {
  const primary = [row.title, ...identifiers].filter(Boolean).map(field => normalize(String(field)));
  return { ...row, group, primary, searchText: normalize([...primary, ...metadata].join(' ')) };
}

const reader: MaterialSummaryPageReader = {
  async readPage(path, limit, cursor) {
    const page = query(ref(database, path), orderByChild('updatedAt'),
      ...(cursor ? [endBefore(cursor.updatedAt, cursor.materialId)] : []), limitToLast(limit));
    return (await get(page)).val();
  },
};

async function readMaterials(scope: MaterialSummaryListQuery, uid: string) {
  const rows: TeacherSearchResult[] = [];
  let cursor: MaterialSummaryPageCursor | undefined;
  for (;;) {
    const page = await listMaterialSummaryPage(scope, reader, { limit: 100, cursor });
    for (const item of page.rows) {
      const book = item.materialKind === 'book';
      if (item.lifecycleState !== 'active' || item.bookStatus === 'archived') continue;
      if (scope.scope === 'public' && (item.visibility !== 'public' || item.ownerId === uid)) continue;
      if (scope.scope === 'owned' && item.ownerId !== uid) continue;
      const family = item.materialKind.replace(/-/g, ' ');
      rows.push(indexRow({
        id: item.materialId, title: item.title, kind: 'Materials', public: item.visibility === 'public',
        context: [item.skillId, family].filter(Boolean).join(' · '),
        updatedAt: Date.parse(item.updatedAt) || 0,
        destination: book
          ? { route: 'TEACHER_MATERIAL_BOOK', params: { bookId: item.materialId } }
          : { route: 'MATERIAL_PROFILE', params: { materialId: item.materialId } },
      }, [item.description, item.skillId, family, item.materialKind, ...item.testTypeIds, ...item.tags,
        item.sourceFullTestTitle, item.subtitle, ...(item.authors ?? []), item.series, item.publisher,
        item.gradeLevel, item.examType], [], scope.scope === 'owned' ? 'Your work' : 'Public Library'));
    }
    if (!page.hasMore) return rows;
    if (!page.cursor || page.cursor.materialId === cursor?.materialId) throw new Error('Invalid search cursor');
    cursor = page.cursor;
  }
}

// The list-page wrappers convert failures into [] or a generic Error. Preserve
// the SDK error codes here using the same owner constraints as those readers.
async function readCourses(uid: string) {
  const snapshot = await get(query(ref(database, 'courses'), orderByChild('ownerId'), equalTo(uid)));
  return Object.entries<Course>(snapshot.val() ?? {}).flatMap(([id, course]) => {
    if (course.ownerId !== uid || course.isClassInstance || course.archivedAt || course.id !== id) return [];
    return [indexRow({
      id, kind: 'Courses', title: course.name, context: course.code,
      updatedAt: course.updatedAt ?? course.createdAt,
      destination: { route: 'TEACHER_COURSE_DETAIL', params: { courseId: id } },
    }, [course.type, course.description], [course.code])];
  });
}

async function readHomework(uid: string) {
  const snapshot = await getDocsFromServer(firestoreQuery(
    collection(firestore, 'homework_assignments'), where('createdBy', '==', uid),
  ));
  return snapshot.docs.flatMap(doc => {
    const hw = doc.data() as HomeworkAssignment;
    if (hw.createdBy !== uid || hw.archived || hw.archivedAt) return [];
    const target = hw.target;
    const label = target?.type === 'class' ? target.className : target?.type === 'course' ? target.courseName
      : target?.type === 'group' ? target.groupName : undefined;
    return [indexRow({
      id: doc.id, kind: 'Homework', title: hw.title || hw.materialTitle, context: label || hw.status,
      updatedAt: hw.updatedAt ?? hw.createdAt,
      destination: { route: 'TEACHER_HOMEWORK_DETAIL', params: { homeworkId: doc.id } },
    }, [hw.description, hw.materialSkill, hw.materialType, label, ...(hw.tags ?? []),
      ...(target?.type === 'students' ? target.studentNames ?? [] : [])], [hw.materialTitle])];
  });
}

async function readClasses(uid: string) {
  const classes = await getTeacherClassesWithMembers(uid);
  return classes.filter(c => c.status === 'active' || c.status === 'paused' || c.status === 'completed').map(c => ({
    members: c.studentIds,
    row: indexRow({
      id: c.id, kind: 'Classes', title: c.name, context: c.classCode, updatedAt: c.createdAt,
      destination: { route: 'TEACHER_CLASS_DETAIL', params: { classId: c.id } },
    }, [], [c.classCode]),
  }));
}

async function readStudents(uid: string) {
  const assignments = await getAssignmentsByTeacher(uid);
  const ids = [...new Set(assignments.filter(a => a.teacherId === uid && a.status === 'active' && a.studentId)
    .map(a => a.studentId))];
  const rows: TeacherSearchResult[] = [];
  for (let i = 0; i < ids.length; i += 16) {
    const batch = ids.slice(i, i + 16);
    const profiles = await Promise.allSettled(batch.map(id => getUserById(id)));
    const failed = profiles.filter(p => p.status === 'rejected');
    if (failed.length) throw (failed.find(p => denied(p.reason)) ?? failed[0]).reason;
    profiles.forEach((profile, index) => {
      if (profile.status !== 'fulfilled') return;
      const p = profile.value;
      if (!p || p.uid !== batch[index] || p.role !== 'student' || p.status === 'blocked') return;
      rows.push(indexRow({
        id: p.uid, kind: 'Students', title: p.displayName || p.email, context: p.displayName ? p.email : '',
        updatedAt: p.updatedAt ?? p.createdAt ?? 0,
        destination: { route: 'TEACHER_STUDENT_HISTORY', params: { studentId: p.uid } },
      }, [p.studentGroup], [p.email]));
    });
  }
  return rows;
}

function denied(error: unknown) {
  const code = (error as { code?: string })?.code;
  return /permission[-_ ]denied|unauthenticated|auth\/|insufficient permissions/i.test([code, error].join(' '));
}

type Sources = {
  Materials: TeacherSearchResult[];
  'Public Library': TeacherSearchResult[];
  Homework: TeacherSearchResult[];
  Classes: Awaited<ReturnType<typeof readClasses>>;
  Courses: TeacherSearchResult[];
  Students: TeacherSearchResult[];
};

function combine(sources: Sources) {
  // Join only after error handling. Losing Classes must also remove class
  // search terms from independently authorized student rows.
  const classNames = new Map<string, string[]>();
  for (const { row, members } of sources.Classes) {
    for (const id of members) {
      const labels = classNames.get(id) ?? [];
      labels.push(row.title, row.context);
      classNames.set(id, labels);
    }
  }
  const students = sources.Students.map(row => {
    const labels = classNames.get(row.id);
    return labels ? { ...row, context: labels[0], searchText: row.searchText + ' ' + normalize(labels.join(' ')) } : row;
  });
  const owned = new Set(sources.Materials.map(row => row.id));
  return [...sources.Materials, ...sources.Homework, ...sources.Classes.map(c => c.row), ...sources.Courses,
    ...students, ...sources['Public Library'].filter(row => !owned.has(row.id))];
}

const TTL_MS = 90_000;
type Session = {
  uid: string;
  cached?: { sources: Sources; index: TeacherSearchIndex };
  pending?: Promise<TeacherSearchIndex>;
};
let session: Session | undefined;
let observing = false;
const listeners = new Set<() => void>();

export function subscribeTeacherSearch(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getTeacherSearchSnapshot(uid?: string) {
  return uid && session?.uid === uid ? session.cached?.index : undefined;
}

export function clearTeacherGlobalSearchCache(uid?: string) {
  if (session && (!uid || uid === session.uid)) {
    session = undefined;
    listeners.forEach(listener => listener());
  }
}

async function refresh(current: Session): Promise<TeacherSearchIndex> {
  const { uid } = current;
  const deniedSources: Source[] = [];
  const unavailableSources: Source[] = [];
  const previous = current.cached?.sources;
  async function read<K extends Source>(source: K, task: Promise<Sources[K]>) {
    try {
      return await task;
    } catch (error) {
      unavailableSources.push(source);
      if (denied(error)) deniedSources.push(source);
      return null;
    }
  }
  const [materials, library, homework, classes, courses, students] = await Promise.all([
    read('Materials', readMaterials({ scope: 'owned', ownerId: uid }, uid)),
    read('Public Library', readMaterials({ scope: 'public' }, uid)),
    read('Homework', readHomework(uid)), read('Classes', readClasses(uid)),
    read('Courses', readCourses(uid)), read('Students', readStudents(uid)),
  ]);
  if (session !== current || auth.currentUser?.uid !== uid) throw new Error('Search account changed');
  const stale = deniedSources.length ? undefined : previous;
  const sources = {
    Materials: materials ?? stale?.Materials ?? [],
    'Public Library': library ?? stale?.['Public Library'] ?? [],
    Homework: homework ?? stale?.Homework ?? [],
    Classes: classes ?? stale?.Classes ?? [],
    Courses: courses ?? stale?.Courses ?? [],
    Students: students ?? stale?.Students ?? [],
  };
  const index = { results: combine(sources), unavailableSources, deniedSources, loadedAt: Date.now() };
  current.cached = { sources, index };
  listeners.forEach(listener => listener());
  return index;
}

export async function loadTeacherGlobalSearchIndex(uid: string, context: SecurityAuthContext | null, force = false) {
  if (!uid || auth.currentUser?.uid !== uid || context?.userId !== uid || !context.isActive ||
    context.activeRole !== 'teacher' || context.userRole !== 'teacher') {
    clearTeacherGlobalSearchCache();
    throw new Error('PERMISSION_DENIED');
  }
  if (!observing) {
    observing = true;
    onAuthStateChanged(auth, user => {
      if (session?.uid !== user?.uid) clearTeacherGlobalSearchCache();
    });
  }
  if (session?.uid !== uid) session = { uid };
  const current = session;
  if (current.pending) return current.pending;
  const index = current.cached?.index;
  if (!force && index && Date.now() - index.loadedAt < TTL_MS) return index;
  current.pending = refresh(current).finally(() => { current.pending = undefined; });
  return current.pending;
}

export function rankTeacherSearchResults(results: readonly TeacherSearchResult[], query: string,
  kind: TeacherSearchKind | 'All'): TeacherSearchResult[] {
  const q = normalize(query);
  const terms = q.split(' ');
  return results.filter(row => (kind === 'All' || row.kind === kind) &&
    terms.every(term => row.searchText.includes(term))).map(row => {
    const primary = row.primary;
    const score = primary.includes(q) ? 3 : primary.some(value => value.startsWith(q)) ? 2
      : row.searchText.split(/\s+/).some(token => token.startsWith(q)) ? 1 : 0;
    return { row, score };
  }).sort((a, b) => Number(a.row.group === 'Public Library') - Number(b.row.group === 'Public Library') ||
    b.score - a.score || b.row.updatedAt - a.row.updatedAt ||
    a.row.kind.localeCompare(b.row.kind) || a.row.id.localeCompare(b.row.id)).map(entry => entry.row);
}
