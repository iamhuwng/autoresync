import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTeacherScheduleWorker, tick, type TeacherScheduleWorkerEnv } from '../teacher-schedule-worker.ts';
import { createFirebaseTeacherScheduleStore, type ScheduleStore } from '../teacher-schedule-store.ts';

vi.mock('../notification-firestore-auth.ts',()=>({token:async()=> 'test'}));
const target={kind:'saved_group',id:'g',label:'Math'};
const lesson={title:'Review',target,localDate:'2030-01-01',startMinute:600,durationMinutes:60,recurrence:{frequency:'weekly',maxOccurrences:3}};
function setup(){
  const data:Record<string,unknown>={};
  const members=['s'];
  const db={
    profile:async(uid:string)=>({role:uid==='s'?'student':'teacher',displayName:uid==='a'?'Ms Linh':'Mr Nam',status:uid==='disabled'?'disabled':'active'}),
    audiences:async()=>[{target,members}],
    read:async(path:string)=>data[path]??null,
    all:async()=>Object.fromEntries(['a','b'].map(id=>[id,data['teacher_schedules/events/'+id]??{}])),
    snapshot:async(uid:string)=>({events:data['teacher_schedules/events/'+uid]??{},etag:'v1'}),
    put:async(path:string,value:unknown,etag?:string)=>{
      if(etag==='null_etag' && data[path])return false;
      data[path]=structuredClone(value);
      if(path.startsWith('teacher_schedules/history/'))data['teacher_schedules/history']={[path.split('/').pop()!]:data[path]};
      return true;
    },
  } as unknown as ScheduleStore;
  const worker=createTeacherScheduleWorker({SCHEDULE_STORE:db,verifyTeacherToken:async(uid:string)=>({uid})} as TeacherScheduleWorkerEnv);
  const call=async(uid:string,path:string,body?:unknown,method=body?'POST':'GET')=>{
    const response=await worker.fetch(new Request('https://test/schedule'+path,{method,headers:{Authorization:'Bearer '+uid},body:JSON.stringify(body)}));
    return {status:response.status,...await response.json() as Record<string,any>};
  };
  return {call,members,data,db};
}
describe('schedule boundary',()=>{
 beforeEach(()=>vi.useFakeTimers().setSystemTime(new Date('2029-12-30T00:00:00Z')));
 afterEach(()=>vi.useRealTimers());
 it('rejects unowned audiences, invalid dates, inactive profiles and student writes',async()=>{
   const {call}=setup();
   expect((await call('a','/events',{...lesson,target:{kind:'class',id:'foreign'}})).status).toBe(403);
   expect((await call('a','/events',{...lesson,localDate:'2030-02-30'})).status).toBe(400);
   expect((await call('disabled','')).status).toBe(403);
   expect((await call('s','/events',lesson)).status).toBe(403);
   expect((await call('s','/student/other')).status).toBe(403);
 });
 it('blocks later collisions even with override and keeps private events hidden',async()=>{
   const {call}=setup();
   expect((await call('a','/events',{...lesson,localDate:'2030-01-15',target:{kind:'private'}})).status).toBe(201);
   expect((await call('a','/events',{...lesson,override:true})).code).toBe('OVERLAP_CONFLICT');
   expect((await call('s','/student/s')).occurrences).toEqual([]);
   expect((await call('b','/events',lesson)).status).toBe(201);
 });
 it('warns only for shared assigned students and marks both affected rows',async()=>{
   const {call,data}=setup();
   await call('a','/events',lesson);
   expect(Object.keys(data).filter(k=>k.startsWith('notifications/s/'))).toHaveLength(1);
   expect(await call('b','/events',lesson)).toMatchObject({code:'SHARED_CONFLICT',message:expect.stringContaining('Ms Linh')});
   expect((await call('b','/events',{...lesson,override:true})).status).toBe(201);
   expect((await call('s','/student/s')).occurrences.filter(o=>o.conflictTeacherName)).toHaveLength(6);
 });
 it('keeps stable IDs after a move, rejects stale changes, freezes started rosters and cancels remaining dates',async()=>{
   const {call,db,members}=setup();
   const {event}=await call('a','/events',lesson);
   const path='/events/'+event.eventId;
   const rows=(await call('a','')).occurrences;
   const change={...lesson,localDate:'2030-01-09',title:'Moved',scope:'this_occurrence',occurrenceId:rows[1].occurrenceId,expectedUpdatedAtMs:event.updatedAtMs};
   const edited=await call('a',path,change,'PATCH');
   expect((await call('a',path,change,'PATCH')).code).toBe('STALE_EVENT');
   expect((await call('a','')).occurrences[1]).toMatchObject({localDate:'2030-01-09',title:'Moved',occurrenceId:rows[1].occurrenceId});
   vi.setSystemTime(rows[0].startAtMs+1000);
   await tick(db,Date.now());
   members.pop();
   expect((await call('s','/student/s')).occurrences.map(o=>o.localDate)).toEqual(['2030-01-01']);
   expect((await call('a',path,{...change,canceled:true,scope:'this_and_future',expectedUpdatedAtMs:edited.event.updatedAtMs},'PATCH')).status).toBe(200);
   expect((await call('a','')).occurrences).toHaveLength(1);
 });
 it('dispatches a default reminder once and restricts preference writes to current recipients',async()=>{
   const {call,db,data,members}=setup();
   await call('a','/events',{...lesson,notifyStudents:false});
   const [row]=(await call('s','/student/s')).occurrences;
   expect(row.reminderLeadMinutes).toBe(15);
   await tick(db,row.startAtMs-900000);
   await tick(db,row.startAtMs-890000);
   expect(Object.keys(data).filter(k=>k.startsWith('notifications/s/'))).toHaveLength(1);
   const body={occurrenceId:row.occurrenceId,leadMinutes:null};
   expect((await call('s','/student/s/reminders',body,'PUT')).status).toBe(200);
   members.pop();
   expect((await call('s','/student/s/reminders',body,'PUT')).status).toBe(403);
 });
 it('uses authenticated versioned REST writes and Firestore group membership',async()=>{
   const fetcher=vi.fn(async(url:string,init:RequestInit)=>{
     expect(init.headers).toMatchObject({Authorization:'Bearer test'});
     if(url.includes('runQuery'))return Response.json([{document:{name:'student_groups/g',fields:{teacherId:{stringValue:'a'},name:{stringValue:'Math'},studentIds:{arrayValue:{values:[{stringValue:'s'}]}}}}}]);
     if(url.includes('/classes.json'))return Response.json({c:{createdBy:'a',status:'active',name:'8A',students:{s:{name:'Mai'},removed:{status:'removed'}}}});
     if(init.method==='PUT'){expect(init.headers).toMatchObject({'If-Match':'v1'});return new Response(null,{status:412});}
     return Response.json(null,{headers:{etag:'v1'}});
   });
   const store=createFirebaseTeacherScheduleStore({FIREBASE_DB_URL:'https://example.test',FIREBASE_PROJECT_ID:'test'} as TeacherScheduleWorkerEnv,fetcher as typeof fetch);
   expect(await store.audiences('a')).toContainEqual({target,members:['s']});
   const {etag}=await store.snapshot('a');
   expect(await store.put('teacher_schedules/events/a',{},etag)).toBe(false);
 });
 it('enforces strict spare vs production CORS isolation for next.hocthem.net', async () => {
   const spareWorker = createTeacherScheduleWorker({
     FIREBASE_PROJECT_ID: 'luyentap-pdf-qa-20261021',
     FIREBASE_DB_URL: 'https://luyentap-pdf-qa-20261021-default-rtdb.asia-southeast1.firebasedatabase.app',
     TEACHER_SCHEDULE_ALLOWED_ORIGINS: 'https://luyentap-pdf-qa-20261021.web.app,https://next.hocthem.net',
   } as TeacherScheduleWorkerEnv);
   const prodWorker = createTeacherScheduleWorker({
     FIREBASE_PROJECT_ID: 'temp-a1437',
     FIREBASE_DB_URL: 'https://temp-a1437-default-rtdb.firebaseio.com',
   } as TeacherScheduleWorkerEnv);

   for (const origin of ['https://next.hocthem.net', 'https://luyentap-pdf-qa-20261021.web.app']) {
     const sparePreflight = await spareWorker.fetch(new Request('https://test/schedule', { method: 'OPTIONS', headers: { Origin: origin } }));
     expect(sparePreflight.status).toBe(204);
     expect(sparePreflight.headers.get('Access-Control-Allow-Origin')).toBe(origin);

     const prodPreflight = await prodWorker.fetch(new Request('https://test/schedule', { method: 'OPTIONS', headers: { Origin: origin } }));
     expect(prodPreflight.status).toBe(403);
     expect(prodPreflight.headers.get('Access-Control-Allow-Origin')).toBeNull();
   }
   for (const origin of ['https://hocthem.net', 'https://kahut1.web.app']) {
     const sparePreflight = await spareWorker.fetch(new Request('https://test/schedule', { method: 'OPTIONS', headers: { Origin: origin } }));
     expect(sparePreflight.status).toBe(403);
     expect(sparePreflight.headers.get('Access-Control-Allow-Origin')).toBeNull();

     const prodPreflight = await prodWorker.fetch(new Request('https://test/schedule', { method: 'OPTIONS', headers: { Origin: origin } }));
     expect(prodPreflight.status).toBe(204);
     expect(prodPreflight.headers.get('Access-Control-Allow-Origin')).toBe(origin);
   }
 });
});
