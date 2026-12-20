/**
 * Compile-time type contract assertions for PR 4 router-native primitives:
 * `<AppLink>`, `useAppNavigate()`, and `useRouteQuery()`.
 *
 * Included in `tsconfig.json` ("src/**\/*"), excluded from Vitest and app bundles,
 * and exempted from `luyentap/no-hardcoded-route-path`.
 */

import React from 'react';
import { AppLink } from './AppLink';
import { useAppNavigate } from '../../hooks/useAppNavigate';
import { useRouteQuery } from '../../hooks/useRouteQuery';
import type { RouteName, RouteParams } from '../../constants/routes';

declare const cond: boolean;
declare const dynamicRoute: RouteName;
declare const dynParams: RouteParams;
declare const mixedNarrow: 'TEACHER_HOME' | 'TEACHER_CLASS_DETAIL';
declare const studentReturnUnion: 'STUDENT_DASHBOARD' | 'STUDENT_COURSE_DETAIL';
declare const anchorRef: React.RefObject<HTMLAnchorElement | null>;

// ---------------------------------------------------------------------------
// 1. <AppLink> Positive & Negative Type Contracts
// ---------------------------------------------------------------------------
export function AppLinkTypecheckCases() {
  // Positive cases
  const ok1 = <AppLink to="LOGIN_PAGE" ref={anchorRef}>Sign in</AppLink>;
  const ok2 = (
    <AppLink to="LOGIN_PAGE" query={{ invite: 'ABC123' }} hash="signin">
      Invite Sign In
    </AppLink>
  );
  const ok3 = (
    <AppLink
      to="MATERIAL_PROFILE"
      params={{ materialId: 'mat-1' }}
      state={{ from: 'course' }}
    >
      Open full page
    </AppLink>
  );
  const ok4 = (
    <AppLink
      to="TEACHER_SEARCH"
      query={{ q: 'ielts', types: ['Materials', 'Homework'], source: ['Your work'] }}
    >
      Search
    </AppLink>
  );
  const ok5 = (
    <AppLink
      to="STUDENT_PRACTICE"
      params={{ materialId: 'book-1' }}
      query={{ bookSurface: 'public', bookId: 'book-1' }}
    >
      Open Book
    </AppLink>
  );
  const ok6 = (
    <AppLink
      to="STUDENT_PRACTICE"
      params={{ materialId: 'mat-1' }}
      query={{ courseId: 'c1', moduleId: 'm1', placementId: 'p1' }}
    >
      Practice
    </AppLink>
  );
  const ok7 = <AppLink to={dynamicRoute} params={dynParams}>Dynamic</AppLink>;
  const ok8 = (
    <AppLink
      to="TEACHER_CLASS_DETAIL"
      params={{ classId: 'cls-1' }}
      query={{ tab: 'schedule', view: 'week', occurrence: 'occ-1' }}
    >
      Class Detail
    </AppLink>
  );

  // Negative cases
  // @ts-expect-error STUDENT_TEST requires params={{ sessionCode: string }}
  const err1 = <AppLink to="STUDENT_TEST">Missing params</AppLink>;

  // @ts-expect-error STUDENT_TEST rejects wrong param key
  const err2 = <AppLink to="STUDENT_TEST" params={{ classId: 'c1' }}>Wrong key</AppLink>;

  // @ts-expect-error STUDENT_TEST rejects params={undefined}
  const err3 = <AppLink to="STUDENT_TEST" params={undefined}>Undefined params</AppLink>;

  // @ts-expect-error mixed union requires classId
  const err4 = <AppLink to={mixedNarrow}>Mixed union missing classId</AppLink>;

  // @ts-expect-error ref must NOT erase generic narrowing on AppLink
  const err5 = <AppLink to="STUDENT_PRACTICE" ref={anchorRef}>Missing params with ref</AppLink>;

  // @ts-expect-error TEACHER_CLASS_DETAIL rejects unknown query key occurrenceId
  const err6 = <AppLink to="TEACHER_CLASS_DETAIL" params={{ classId: 'c1' }} query={{ occurrenceId: 'x' }}>Bad query key</AppLink>;

  // @ts-expect-error TEACHER_INVITE rejects read-only normalizedCode in write input
  const err7 = <AppLink to="TEACHER_INVITE" query={{ normalizedCode: 'ABC123' }}>Read-only field</AppLink>;

  // @ts-expect-error STUDENT_PRACTICE rejects invalid Book/non-Book mix (missing bookId + courseId)
  const err8 = <AppLink to="STUDENT_PRACTICE" params={{ materialId: 'm1' }} query={{ bookSurface: 'public', courseId: 'x' }}>Invalid mix 1</AppLink>;

  // @ts-expect-error STUDENT_PRACTICE rejects Book query carrying non-Book courseId
  const err9 = <AppLink to="STUDENT_PRACTICE" params={{ materialId: 'm1' }} query={{ bookSurface: 'public', bookId: 'b1', courseId: 'x' }}>Invalid mix 2</AppLink>;

  // @ts-expect-error TEACHER_SEARCH rejects unknown kind literal in types
  const err10 = <AppLink to="TEACHER_SEARCH" query={{ types: ['NotAKind'] }}>Invalid kind</AppLink>;

  void [ok1, ok2, ok3, ok4, ok5, ok6, ok7, ok8, err1, err2, err3, err4, err5, err6, err7, err8, err9, err10];
  return null;
}

// ---------------------------------------------------------------------------
// 2. useAppNavigate() Positive & Negative Type Contracts
// ---------------------------------------------------------------------------
export function UseAppNavigateTypecheckCases() {
  const { navigateTo, goBack } = useAppNavigate();

  // Positive cases
  navigateTo('LOGIN_PAGE');
  navigateTo('LOGIN_PAGE', undefined, { query: { invite: 'ABC123' }, replace: true, state: null });
  navigateTo('STUDENT_TEST_RESULTS', { sessionCode: 'S1' });
  navigateTo('TEACHER_SEARCH', undefined, { query: { q: 'grammar', types: ['Materials'] } });
  navigateTo('STUDENT_PRACTICE', { materialId: 'm1' }, { query: { bookSurface: 'homework', homeworkId: 'hw1' } });
  navigateTo(cond ? 'TEACHER_HOMEWORK_DETAIL' : 'STUDENT_HOMEWORK_DETAIL', { homeworkId: 'hw1' });
  navigateTo(studentReturnUnion);
  navigateTo(studentReturnUnion, dynParams);
  navigateTo(mixedNarrow, dynParams);
  goBack('STUDENT_DASHBOARD');
  goBack('TEACHER_CLASS_DETAIL', { classId: 'c1' }, { query: { tab: 'students' } });
  goBack(mixedNarrow);
  goBack(studentReturnUnion);

  // Negative cases
  // @ts-expect-error navigateTo requires sessionCode for STUDENT_TEST_RESULTS
  navigateTo('STUDENT_TEST_RESULTS');

  // @ts-expect-error navigateTo requires courseId for single-literal STUDENT_COURSE_DETAIL
  navigateTo('STUDENT_COURSE_DETAIL');

  // @ts-expect-error navigateTo rejects wrong param key
  navigateTo('STUDENT_TEST_RESULTS', { classId: 'c1' });

  // @ts-expect-error navigateTo rejects read-only normalizedCode on TEACHER_INVITE
  navigateTo('TEACHER_INVITE', undefined, { query: { normalizedCode: 'ABC123' } });

  // @ts-expect-error navigateTo rejects unknown query key occurrenceId on TEACHER_CLASS_DETAIL
  navigateTo('TEACHER_CLASS_DETAIL', { classId: 'c1' }, { query: { occurrenceId: 'o1' } });

  // @ts-expect-error navigateTo rejects unknown kind literal in TEACHER_SEARCH.types
  navigateTo('TEACHER_SEARCH', undefined, { query: { types: ['NotAKind'] } });

  // @ts-expect-error goBack requires materialId for single-literal STUDENT_PRACTICE
  goBack('STUDENT_PRACTICE');

  // @ts-expect-error goBack requires courseId for single-literal STUDENT_COURSE_DETAIL
  goBack('STUDENT_COURSE_DETAIL');
}

// ---------------------------------------------------------------------------
// 3. useRouteQuery() Positive & Negative Type Contracts
// ---------------------------------------------------------------------------
export function UseRouteQueryTypecheckCases() {
  const [inviteQuery, setInviteQuery] = useRouteQuery('TEACHER_INVITE');
  const normalized: string = inviteQuery.normalizedCode;
  setInviteQuery({ code: 'ABC123' });

  // @ts-expect-error setQuery rejects read-only normalizedCode
  setInviteQuery({ normalizedCode: 'ABC123' });

  const [practiceQuery, setPracticeQuery] = useRouteQuery('STUDENT_PRACTICE');
  if (practiceQuery.kind === 'book') {
    const launchKind = practiceQuery.launch.kind;
    void launchKind;
  } else {
    const cId: string | undefined = practiceQuery.courseId;
    void cId;
  }
  setPracticeQuery({ bookSurface: 'public', bookId: 'b1' });
  setPracticeQuery({ courseId: 'c1', moduleId: 'm1' });

  // @ts-expect-error setPracticeQuery rejects invalid Book/non-Book mix
  setPracticeQuery({ bookSurface: 'public', bookId: 'b1', courseId: 'c1' });

  const [settingsQuery, setSettingsQuery] = useRouteQuery('ADMIN_SETTINGS');
  const activeTab: 'ai' | 'notifications' | 'maintenance' = settingsQuery.tab;
  setSettingsQuery({ tab: 'maintenance' });

  // @ts-expect-error setSettingsQuery rejects invalid tab value
  setSettingsQuery({ tab: 'invalid-tab' });

  void [normalized, activeTab];
}
