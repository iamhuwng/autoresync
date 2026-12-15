import { token } from './notification-firestore-auth.ts';
import type { ScheduleTarget, TeacherScheduleEvent } from '../src/services/teacherSchedule.domain.ts';

export interface ScheduleEnv {
  FIREBASE_DB_URL: string;
  FIREBASE_PROJECT_ID: string;
  TEACHER_SCHEDULE_SERVICE_IDENTITY: string;
  TEACHER_SCHEDULE_GOOGLE_SA_KEY: string;
}
export type Audience = { target: ScheduleTarget; members: string[] };
export type Profile = { role: string; status?: string; deletionRequested?: boolean; displayName?: string; preferences?: {notifications?: {teacherAlerts?: boolean}} };
export type Calendar = Record<string, TeacherScheduleEvent>;
export const validId = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(id);
export const active = (p?: Profile | null) => p && !p.deletionRequested && (p.status === undefined || p.status === 'active');

type Classroom = { name: string; createdBy: string; status: string; students?: Record<string, {uid?: string; name: string; status?: string}> };
type Assignment = { teacherId: string; studentId: string; status: string };
type GroupDoc = {name: string; fields: {teacherId?: {stringValue: string}; name?: {stringValue: string}; studentIds?: {arrayValue: {values?: {stringValue: string}[]}}}};

export function createFirebaseTeacherScheduleStore(env: ScheduleEnv, fetcher: typeof fetch = fetch) {
  const base = env.FIREBASE_DB_URL.replace(/\/$/u, '');
  const headers = async () => ({
    Authorization: 'Bearer ' + await token({
      FIREBASE_PROJECT_ID: env.FIREBASE_PROJECT_ID, FIREBASE_DB_URL: base,
      NOTIFICATION_COMMAND_SERVICE_IDENTITY: env.TEACHER_SCHEDULE_SERVICE_IDENTITY,
      NOTIFICATION_COMMAND_GOOGLE_SA_KEY: env.TEACHER_SCHEDULE_GOOGLE_SA_KEY,
    }, fetcher, null),
  });
  async function get(path: string, query = '', versioned = false) {
    const response = await fetcher(base + '/' + path + '.json' + query, {
      headers: {...await headers(), ...(versioned ? {'X-Firebase-ETag':'true'} : {})},
    });
    if (!response.ok) throw Error('schedule_read');
    return response;
  }
  async function read<T>(path: string, query = '') {
    return (await get(path, query)).json() as Promise<T>;
  }
  async function put(path: string, value: unknown, etag?: string) {
    const response = await fetcher(base + '/' + path + '.json', {
      method:'PUT', body:JSON.stringify(value),
      headers:{...await headers(), 'Content-Type':'application/json', ...(etag ? {'If-Match':etag} : {})},
    });
    if (response.status === 412) return false;
    if (!response.ok) throw Error('schedule_write');
    return true;
  }
  const profile = (uid:string) => read<Profile | null>('users/' + uid);
  async function audiences(uid:string, names = false) {
    const query = (field:string) => '?' + new URLSearchParams({orderBy:JSON.stringify(field), equalTo:JSON.stringify(uid)});
    const [classes, assignments, response] = await Promise.all([
      read<Record<string, Classroom>>('classes',query('createdBy')),
      read<Record<string, Assignment>>('student_teacher_assignments',query('teacherId')),
      fetcher('https://firestore.googleapis.com/v1/projects/' + env.FIREBASE_PROJECT_ID + '/databases/(default)/documents:runQuery', {
        method:'POST', headers:{...await headers(),'Content-Type':'application/json'},
        body:JSON.stringify({structuredQuery:{from:[{collectionId:'student_groups'}],where:{fieldFilter:{
          field:{fieldPath:'teacherId'}, op:'EQUAL', value:{stringValue:uid},
        }}}}),
      }),
    ]);
    if (!response.ok) throw Error('schedule_groups');
    const result: Audience[] = [];
    const students = new Map<string,string>();
    for (const [id,cls] of Object.entries(classes ?? {})) {
      if (cls.createdBy !== uid || cls.status !== 'active') continue;
      const members = new Set<string>();
      for (const [key,row] of Object.entries(cls.students ?? {})) {
        const sid = row.uid || key;
        if (!validId(sid) || (row.status !== undefined && row.status !== 'active')) continue;
        members.add(sid);
        students.set(sid,row.name);
      }
      result.push({target:{kind:'class',id,label:cls.name},members:[...members]});
    }
    for (const row of Object.values(assignments ?? {})) {
      if (row.teacherId !== uid || row.status !== 'active' || !validId(row.studentId) || students.has(row.studentId)) continue;
      const student = names ? await profile(row.studentId) : null;
      if (names && (!active(student) || student?.role !== 'student')) continue;
      students.set(row.studentId,student?.displayName || 'Student');
    }
    for (const {document} of await response.json() as {document?:GroupDoc}[]) {
      if (document?.fields.teacherId?.stringValue !== uid) continue;
      const id = document.name.split('/').pop();
      if (!validId(id)) continue;
      const members = (document.fields.studentIds?.arrayValue.values ?? []).map(v=>v.stringValue).filter(sid=>students.has(sid));
      result.push({target:{kind:'saved_group',id,label:document.fields.name?.stringValue},members:[...new Set(members)]});
    }
    for (const [id,label] of students) result.push({target:{kind:'student',id,label},members:[id]});
    return result;
  }
  return {
    profile, audiences, read, put,
    async snapshot(uid:string) {
      const response = await get('teacher_schedules/events/' + uid,'',true);
      const etag = response.headers.get('etag');
      if (!etag) throw Error('schedule_version');
      return {events: (await response.json() as Calendar | null) ?? {}, etag};
    },
    async all() {
      return await read<Record<string, Calendar>>('teacher_schedules/events') ?? {};
    },
  };
}
export type ScheduleStore = ReturnType<typeof createFirebaseTeacherScheduleStore>;
