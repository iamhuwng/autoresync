import { beforeEach, expect, it, vi } from 'vitest';
import { clearTeacherGlobalSearchCache, loadTeacherGlobalSearchIndex, rankTeacherSearchResults } from './teacherGlobalSearch.service';
import type { SecurityAuthContext } from '../types/security.types';

const m = vi.hoisted(()=>({classes:vi.fn(),pages:vi.fn(),assignments:vi.fn(),profile:vi.fn(),homework:vi.fn()}));
vi.mock('./firebase',()=>({auth:{currentUser:{uid:'teacher'}},firestore:{},database:{}}));
vi.mock('firebase/auth',()=>({onAuthStateChanged:vi.fn()}));
vi.mock('firebase/database',()=>({ref:vi.fn(),query:vi.fn(),orderByChild:vi.fn(),equalTo:vi.fn(),get:async()=>({val:()=>null})}));
vi.mock('firebase/firestore',()=>({getDocsFromServer:m.homework,collection:vi.fn(),query:vi.fn(),where:vi.fn()}));
vi.mock('./classManager',()=>({getTeacherClassesWithMembers:m.classes}));
vi.mock('./assignmentManager',()=>({getAssignmentsByTeacher:m.assignments}));
vi.mock('./userService',()=>({getUserById:m.profile}));
vi.mock('./materialCatalog/materialSummaryPort.service',()=>({listMaterialSummaryPage:m.pages}));
const actor:SecurityAuthContext={userId:'teacher',userRole:'teacher',activeRole:'teacher',roles:['teacher'],isActive:true};
const load=(force=false)=>loadTeacherGlobalSearchIndex('teacher',actor,force);
beforeEach(()=>{
  vi.resetAllMocks();
  clearTeacherGlobalSearchCache();
  m.pages.mockResolvedValue({rows:[]});
  m.classes.mockResolvedValue([{id:'c',status:'active',name:'Morning',classCode:'ABC',studentIds:['s']}]);
  m.assignments.mockResolvedValue([{teacherId:'teacher',studentId:'s',status:'active'}]);
  m.profile.mockResolvedValue({uid:'s',role:'student',displayName:'Đặng Nguyễn',email:'a@example.test'});
  m.homework.mockResolvedValue({docs:[]});
});
it('rejects inactive, wrong role and mismatched users before cache access',async()=>{
  await load();
  for(const patch of [{isActive:false},{activeRole:'student' as const},{userId:'another'}]){
    await expect(loadTeacherGlobalSearchIndex('teacher',{...actor,...patch})).rejects.toThrow('PERMISSION_DENIED');
  }
});
it('joins authorized class names, clears denied terms and supports accent folding',async()=>{
  const {results}=await load();
  for(const q of ['dang nguyen','ĐẶNG','ABC','Morning']) expect(rankTeacherSearchResults(results,q,'Students')).toHaveLength(1);
  m.classes.mockRejectedValueOnce({code:'permission-denied'});
  const next=await load(true);
  expect(next.deniedSources).toEqual(['Classes']);
  expect(rankTeacherSearchResults(next.results,'ABC','All')).toEqual([]);
  expect(next.results.map(x=>x.id)).toEqual(['s']);
});
it('keeps transient rows without resurrecting a student removed during partial refresh',async()=>{
  await load();
  m.assignments.mockResolvedValueOnce([]);
  m.homework.mockRejectedValueOnce(new Error('offline'));
  await load(true);
  m.assignments.mockRejectedValueOnce(new Error('offline'));
  m.classes.mockRejectedValueOnce(new Error('offline'));
  expect((await load(true)).results.map(x=>x.id)).toEqual(['c']);
});
it('reads older pages, deduplicates owned public rows and puts work first',async()=>{
  const material={materialId:'a',materialKind:'book',title:'Reading 1',tags:[],testTypeIds:[],ownerId:'teacher',visibility:'public',lifecycleState:'active'};
  m.pages.mockImplementation(async (scope,_,opts)=>scope.scope==='public'
    ? {rows:[material,{...material,materialId:'b',ownerId:'other',title:'Reading'}]}
    : opts.cursor ? {rows:[material]} : {rows:[],hasMore:true,cursor:{materialId:'older'}});
  const {results}=await load();
  const rows=rankTeacherSearchResults(results,'reading','All');
  expect(rows.map(x=>x.id)).toEqual(['a','b']);
  expect(rows[0].destination.route).toBe('TEACHER_MATERIAL_BOOK');
  expect(m.pages).toHaveBeenCalledTimes(3);
});
it('shares in-flight reads, expires after 90 seconds and drops denied cache',async()=>{
  const now=vi.spyOn(Date,'now').mockReturnValue(1000);
  try {
    await Promise.all([load(),load()]);
    now.mockReturnValue(90999);await load();expect(m.classes).toHaveBeenCalledTimes(1);
    now.mockReturnValue(91000);m.assignments.mockRejectedValueOnce({code:'PERMISSION_DENIED'});
    expect((await load()).results.map(x=>x.id)).toEqual(['c']);
    expect((await load()).results.map(x=>x.id)).toEqual(['c']);
  } finally {now.mockRestore();}
});
