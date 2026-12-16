import {
  addVietnamDays, buildScheduleOccurrences, findTeacherOverlap, intervalsOverlap,
  SCHEDULE_RECURRENCE_SCOPES, type ScheduleTarget, type ScheduleRecurrence,
  type TeacherScheduleEvent, type TeacherScheduleOccurrence,
} from '../src/services/teacherSchedule.domain.ts';
import { createFirebaseVerifier } from './src/upload-worker/firebase-verification.js';
import { active, createFirebaseTeacherScheduleStore, validId, type Audience, type ScheduleEnv, type ScheduleStore } from './teacher-schedule-store.ts';
import { buildCanonicalNotification } from '../src/services/notificationTemplates.ts';
import { buildRoute } from '../src/constants/routes.ts';

export interface TeacherScheduleWorkerEnv extends ScheduleEnv {
  SCHEDULE_STORE?: ScheduleStore;
  TEACHER_SCHEDULE_ALLOWED_ORIGINS?: string;
  verifyTeacherToken?: (token:string)=>Promise<{uid:string} | null>;
}

const SPARE_FIREBASE_PROJECT_ID = 'luyentap-pdf-qa-20261021';
const LOCALHOST_ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:5175',
  'http://localhost:5176',
  'http://localhost:5177',
  'http://localhost:5178',
  'http://localhost:5179',
  'http://localhost:5180',
  'http://localhost:5181',
  'http://localhost:5182',
] as const;
const DEFAULT_PRODUCTION_ALLOWED_ORIGINS = new Set<string>([
  'https://kahut1.web.app',
  'https://hocthem.net',
  ...LOCALHOST_ALLOWED_ORIGINS,
]);
const DEFAULT_SPARE_ALLOWED_ORIGINS = new Set<string>(LOCALHOST_ALLOWED_ORIGINS);

function getAllowedOrigins(env: TeacherScheduleWorkerEnv): Set<string> {
  const origins = new Set(
    env.FIREBASE_PROJECT_ID === SPARE_FIREBASE_PROJECT_ID
      ? DEFAULT_SPARE_ALLOWED_ORIGINS
      : DEFAULT_PRODUCTION_ALLOWED_ORIGINS,
  );
  if (typeof env.TEACHER_SCHEDULE_ALLOWED_ORIGINS === 'string') {
    for (const entry of env.TEACHER_SCHEDULE_ALLOWED_ORIGINS.split(',')) {
      const trimmed = entry.trim();
      if (trimmed) origins.add(trimmed);
    }
  }
  return origins;
}

function applyCorsHeaders(response: Response, origin: string | null, allowedOrigins: Set<string>): Response {
  response.headers.set('Vary', 'Origin');
  response.headers.set('Cache-Control', 'no-store');
  if (origin && allowedOrigins.has(origin)) {
    response.headers.set('Access-Control-Allow-Origin', origin);
    response.headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    response.headers.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, OPTIONS');
  }
  return response;
}
const verifier = createFirebaseVerifier();
const json = (data:unknown,status=200) => Response.json(data,{status});
const error = (status:number,code:string,message:string) => json({code,message},status);
const invalid = () => error(400,'INVALID_EVENT','Check the title, dates, repeat rule and time.');
const stale = () => error(409,'STALE_EVENT','The schedule changed. Refresh and try again.');
const denied = () => error(403,'FORBIDDEN','This schedule or audience is unavailable.');
const validDate = (s:string) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(s) && addVietnamDays(s,0) === s;
const sameTarget = (a:ScheduleTarget,b:ScheduleTarget) => a.kind !== 'private' && b.kind === a.kind && a.id === b.id;
const overlaps = (a:TeacherScheduleOccurrence,b:TeacherScheduleOccurrence) => intervalsOverlap(a.startAtMs,a.endAtMs,b.startAtMs,b.endAtMs);
const membersOf = (rows:Audience[],target:ScheduleTarget) => rows.find(r=>sameTarget(r.target,target))?.members ?? [];

function recurrence(rule:ScheduleRecurrence | undefined, date:string): ScheduleRecurrence | null {
  if (rule === undefined || rule?.frequency === 'none') return {frequency:'none'};
  if (!rule || !['weekly','daily','weekdays'].includes(rule.frequency)) return null;
  const {frequency,weekdays,maxOccurrences,endDate} = rule;
  const result: ScheduleRecurrence = {frequency};
  if (frequency === 'weekdays') {
    if (!Array.isArray(weekdays) || !weekdays.length || weekdays.length > 7 || weekdays.some(n=>!Number.isInteger(n)||n<0||n>6)) return null;
    result.weekdays=weekdays;
  }
  if (maxOccurrences !== undefined && Number.isInteger(maxOccurrences) && maxOccurrences>=2 && maxOccurrences<=180 && !endDate) result.maxOccurrences=maxOccurrences;
  else if (endDate && validDate(endDate) && endDate >= date && !maxOccurrences) result.endDate=endDate;
  else return null;
  return result;
}

async function* assigned(db:ScheduleStore,now:number,exclude?:string) {
  for (const [uid,calendar] of Object.entries(await db.all())) {
    if (uid === exclude || !validId(uid)) continue;
    const events = Object.values(calendar).filter(e=>e.teacherId === uid && e.target.kind !== 'private');
    if (!events.length) continue;
    const teacher = await db.profile(uid);
    const rows = active(teacher) && ['teacher','super_admin'].includes(teacher!.role) ? await db.audiences(uid) : [];
    for (const item of buildScheduleOccurrences(events,now)) {
      yield {item:{...item,teacherName:teacher?.displayName || 'Teacher'},members:membersOf(rows,item.target)};
    }
  }
}

const historyPath = (id:string) => 'teacher_schedules/history/' + id;
const leadsPath = (uid:string) => 'teacher_schedules/reminders/' + uid;
type Leads = Record<string, number | false>;
function lead(leads:Leads | null,id:string) {
  const value = leads?.[id];
  return value === false ? null : value ?? 15;
}
async function projection(db:ScheduleStore,uid:string,now:number) {
  const history = await db.read<Record<string,string[]>>('teacher_schedules/history');
  const leads = await db.read<Leads>(leadsPath(uid));
  const visible:TeacherScheduleOccurrence[] = [];
  for await (const {item,members} of assigned(db,now)) {
    const allowed = item.isPast ? history?.[item.occurrenceId] : members;
    if (!allowed?.includes(uid)) continue;
    visible.push({...item,reminderLeadMinutes:lead(leads,item.occurrenceId)});
  }
  return visible.map(item=>{
    const conflict=visible.find(other=>other.teacherId!==item.teacherId && overlaps(other,item));
    return {...item,conflictTeacherName:conflict?.teacherName,conflictTitle:conflict?.title};
  });
}

async function notify(db:ScheduleStore,uid:string,item:TeacherScheduleOccurrence,action:'created'|'updated'|'canceled'|'reminder',time:number) {
  const student=await db.profile(uid);
  if (!active(student) || student?.role!=='student' || student.preferences?.notifications?.teacherAlerts===false) return;
  const id='ts_'+item.occurrenceId+'_'+action+'_'+time;
  const notice=buildCanonicalNotification({id,createdAt:time,link:buildRoute('STUDENT_AGENDA'),
    template:{kind:'teacher-schedule',action,eventTitle:item.title,startAtMs:item.startAtMs}});
  if (!notice) throw Error('schedule_notice');
  await db.put('notifications/'+uid+'/'+id,notice,'null_etag');
}

async function writable(db:ScheduleStore) {
  const flag=await db.read<{active?:boolean}|boolean|null>('system_flags/restore_in_progress');
  return flag===null || flag===false || (typeof flag==='object' && flag.active===false);
}

// Only started occurrences acquire a roster. Future dates always use live membership.
export async function tick(db:ScheduleStore,now:number) {
  if (!await writable(db)) return;
  const history=await db.read<Record<string,string[]>>('teacher_schedules/history');
  const leads=await db.read<Record<string,Leads>>('teacher_schedules/reminders');
  for await (const {item,members} of assigned(db,now)) {
    if (item.isPast) {
      if (!history?.[item.occurrenceId]) await db.put(historyPath(item.occurrenceId),members.length?members:['!'],'null_etag');
      continue;
    }
    if (item.startAtMs-now>30*60000) continue;
    for (const uid of members) {
      const minutes=lead(leads?.[uid],item.occurrenceId);
      if (minutes===null) continue;
      const fire=item.startAtMs-minutes*60000;
      if (fire<=now && fire>now-120000) await notify(db,uid,item,'reminder',fire);
    }
  }
}

async function handle(request:Request,env:TeacherScheduleWorkerEnv) {
  const auth=request.headers.get('Authorization');
  if (!auth?.startsWith('Bearer ')) return denied();
  const identity=env.verifyTeacherToken ? await env.verifyTeacherToken(auth.slice(7)) : await verifier.verifyAuthorizationHeader(auth,env);
  if (!identity || ('valid' in identity && !identity.valid) || !validId(identity.uid)) return error(401,'UNAUTHORIZED','Sign in again.');
  const uid=identity.uid;
  const db=env.SCHEDULE_STORE ?? createFirebaseTeacherScheduleStore(env);
  const actor=await db.profile(uid);
  if (!actor || !active(actor)) return denied();
  const path=new URL(request.url).pathname;
  const now=Date.now();
  const method=request.method;
  if (actor.role==='student') {
    const own='/schedule/student/'+uid;
    if (method==='GET' && path===own) return json({studentId:uid,occurrences:await projection(db,uid,now),updatedAtMs:now});
    if (method!=='PUT' || path!==own+'/reminders') return denied();
    const input=await request.json<{occurrenceId:string;leadMinutes:number|null}>().catch(()=>null);
    if (!input || ![null,5,15,30].includes(input.leadMinutes)) return invalid();
    const item=(await projection(db,uid,now)).find(o=>o.occurrenceId===input.occurrenceId && !o.isPast);
    if (!item || !await writable(db)) return denied();
    await db.put(leadsPath(uid)+'/'+item.occurrenceId,input.leadMinutes ?? false);
    return json({occurrenceId:item.occurrenceId,reminderLeadMinutes:input.leadMinutes});
  }
  if (!['teacher','super_admin'].includes(actor.role)) return denied();
  const {events,etag}=await db.snapshot(uid);
  const existing=Object.values(events);
  if (method==='GET' && path==='/schedule') {
    const targets=(await db.audiences(uid,true)).map(row=>row.target);
    return json({teacherId:uid,events:existing,occurrences:buildScheduleOccurrences(existing,now),targets,updatedAtMs:now});
  }
  const match=method==='PATCH' && /^\/schedule\/events\/([\w-]+)$/u.exec(path);
  if (!match && !(method==='POST' && path==='/schedule/events')) return error(404,'NOT_FOUND','Unknown schedule endpoint.');
  const previous=match && Object.hasOwn(events,match[1]) ? events[match[1]] : undefined;
  if (match && previous?.teacherId!==uid) return denied();
  const input=await request.json<Partial<TeacherScheduleEvent> & {override?:boolean;scope?:typeof SCHEDULE_RECURRENCE_SCOPES[number];occurrenceId?:string;expectedUpdatedAtMs?:number}>().catch(()=>null);
  if (!input || typeof input!=='object') return invalid();
  if (previous && input.expectedUpdatedAtMs!==previous.updatedAtMs) return stale();
  const canceled=!!previous && input.canceled===true;
  const target=previous?.target ?? input.target;
  if (!target) return invalid();
  const audience:Audience|undefined=target.kind==='private' ? {target:{kind:'private'},members:[]} :
    (await db.audiences(uid)).find(row=>sameTarget(row.target,target));
  if (!audience && !canceled) return denied();
  const notifyStudents=target.kind!=='private' && input.notifyStudents!==false;
  const {title,localDate,startMinute,durationMinutes}=input;
  if (!canceled && (typeof title!=='string' || !title.trim() || title.length>140 || !localDate || !validDate(localDate)
    || !Number.isInteger(startMinute) || startMinute!<0 || !Number.isInteger(durationMinutes) || durationMinutes!<1
    || durationMinutes!>720 || startMinute!+durationMinutes!>1440)) return invalid();
  const revision=Math.max(now,(previous?.updatedAtMs ?? 0)+1);
  let event:TeacherScheduleEvent;
  let affected:TeacherScheduleOccurrence[];
  if (previous) {
    const upcoming=buildScheduleOccurrences([previous],now).filter(o=>!o.isPast);
    const selected=upcoming.find(o=>o.occurrenceId===input.occurrenceId);
    if (!selected || !input.scope || !SCHEDULE_RECURRENCE_SCOPES.includes(input.scope)) return invalid();
    affected=upcoming.filter(o=>input.scope==='all_upcoming' || (input.scope==='this_occurrence'?o===selected:o.localDate>=selected.localDate));
    const shift=canceled?0:(Date.parse(localDate!)-Date.parse(selected.localDate))/86400000;
    const exceptions={...previous.exceptions};
    for (const o of affected) {
      exceptions[o.occurrenceId.slice(-10)]=canceled?{canceled:true}:{title:title!.trim(),localDate:addVietnamDays(o.localDate,shift),startMinute,durationMinutes};
    }
    event={...previous,exceptions,notifyStudents,updatedAtMs:revision};
  } else {
    const rule=recurrence(input.recurrence,localDate!);
    if (!rule) return invalid();
    event={eventId:crypto.randomUUID(),teacherId:uid,title:title!.trim(),localDate:localDate!,startMinute:startMinute!,durationMinutes:durationMinutes!,
      target:audience!.target,recurrence:rule,canceled:false,notifyStudents,createdAtMs:now,updatedAtMs:revision};
    affected=buildScheduleOccurrences([event],now);
  }
  if (!affected.length) return invalid();
  const ids=new Set(affected.map(o=>o.occurrenceId));
  const next=buildScheduleOccurrences([event],now);
  const changed=next.filter(o=>ids.has(o.occurrenceId));
  if (changed.some(o=>o.isPast)) return error(400,'PAST_EVENT','Choose a future time for every affected date.');
  const calendar=next.concat(buildScheduleOccurrences(existing.filter(e=>e.eventId!==event.eventId),now));
  for (const item of changed) {
    const conflict=findTeacherOverlap(item,calendar);
    if (conflict) return error(409,'OVERLAP_CONFLICT','This overlaps with “'+conflict.title+'” on '+conflict.localDate+'.');
  }
  const members=new Set(audience?.members);
  if (changed.length && members.size && input.override!==true) {
    for await (const other of assigned(db,now,uid)) {
      if (other.members.some(id=>members.has(id)) && changed.some(o=>overlaps(o,other.item))) {
        return error(409,'SHARED_CONFLICT','A student also has “'+other.item.title+'” with '+other.item.teacherName+' on '+other.item.localDate+'.');
      }
    }
  }
  if (!await writable(db)) return error(503,'RESTORING','Schedule changes are temporarily paused.');
  if (!await db.put('teacher_schedules/events/'+uid,{...events,[event.eventId]:event},etag)) return stale();
  let notificationFailed=false;
  if (notifyStudents) {
    const first=(canceled?affected:changed).sort((a,b)=>a.startAtMs-b.startAtMs)[0];
    for (const student of members) {
      try { await notify(db,student,first,canceled?'canceled':previous?'updated':'created',revision); }
      catch { notificationFailed=true; }
    }
  }
  return json({event,notificationFailed},previous?200:201);
}

export function createTeacherScheduleWorker(env:TeacherScheduleWorkerEnv) {
  return {async fetch(request:Request) {
    const origin=request.headers.get('Origin');
    const allowedOrigins=getAllowedOrigins(env);
    if (origin && !allowedOrigins.has(origin)) {
      return applyCorsHeaders(error(403,'ORIGIN_DENIED','Origin is not allowed.'),null,allowedOrigins);
    }
    const response=request.method==='OPTIONS'?new Response(null,{status:204}):await handle(request,env).catch(()=>error(503,'UNAVAILABLE','Could not sync the schedule. Please retry.'));
    return applyCorsHeaders(response,origin,allowedOrigins);
  }};
}
export default {
  fetch:(request:Request,env:TeacherScheduleWorkerEnv)=>createTeacherScheduleWorker(env).fetch(request),
  scheduled:(_controller:unknown,env:TeacherScheduleWorkerEnv)=>tick(createFirebaseTeacherScheduleStore(env),Date.now()),
};
