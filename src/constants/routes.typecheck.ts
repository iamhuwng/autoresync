/**
 * Compile-time type contract assertions for `buildRoute()`.
 *
 * Included in `tsconfig.json` ("src/**\/*"), excluded from Vitest and app bundles.
 * Every `@ts-expect-error` below MUST remain an active TypeScript error under `npm run typecheck`.
 */

import { buildRoute, ROUTES, type RouteName, type RouteParams } from './routes.ts';

declare const cond: boolean;
declare const dynamicRoute: RouteName;
declare const dynParams: RouteParams;
declare const mixedNarrow: 'TEACHER_HOME' | 'TEACHER_CLASS_DETAIL';
declare const paramlessUnion: 'STUDENT_DASHBOARD' | 'TEACHER_HOME' | 'ADMIN_OVERVIEW' | 'LOGIN_PAGE';

// ---------------------------------------------------------------------------
// Positive cases
// ---------------------------------------------------------------------------
const okParamless1: string = buildRoute('LOGIN');
const okParamless2: string = buildRoute('PROFILE', undefined, { hash: 'alert-preferences' });
const okParamless3: string = buildRoute('PROFILE', {});
const okParam1: string = buildRoute('STUDENT_TEST_RESULTS', { sessionCode: 'ABC123' });
const okParam2: string = buildRoute('STUDENT_TEST_RESULTS', { sessionCode: 'ABC123' }, { strict: true });
const okSameParamUnion: string = buildRoute(
  cond ? 'TEACHER_HOMEWORK_DETAIL' : 'STUDENT_HOMEWORK_DETAIL',
  { homeworkId: 'hw-1' },
);
const okParamlessUnion: string = buildRoute(paramlessUnion);
const okDynamicWide1: string = buildRoute(dynamicRoute);
const okDynamicWide2: string = buildRoute(dynamicRoute, dynParams, { strict: true });

// Mirrors of Cloudflare Worker `buildRoute` call shapes
const okCf1: string = buildRoute('STUDENT_DASHBOARD');
const okCf2: string = buildRoute('TEACHER_CLASS_DETAIL', { classId: 'c1' });
const okCf3: string = buildRoute('TEACHER_STUDENTS');
const okCf4: string = buildRoute('TEACHER_COURSES');
const okCf5: string = buildRoute('STUDENT_COURSES');
const okCf6: string = buildRoute('STUDENT_COURSE_DETAIL', { courseId: 'co1' });
const okCf7: string = buildRoute('RESULT_DETAIL', { resultId: 'r1' });
const okCf8: string = buildRoute('STUDENT_AGENDA');
const okCf9: string = buildRoute('STUDENT_HOMEWORK_DETAIL', { homeworkId: 'hw1' });
const okCf10: string = buildRoute('TEACHER_STUDENT_HISTORY', { studentId: 's1' });
const okCf11: string = buildRoute('STUDENT_ACADEMIC_RECORD');
const okCf12: string = ROUTES.PROFILE;

void [
  okParamless1,
  okParamless2,
  okParamless3,
  okParam1,
  okParam2,
  okSameParamUnion,
  okParamlessUnion,
  okDynamicWide1,
  okDynamicWide2,
  okCf1,
  okCf2,
  okCf3,
  okCf4,
  okCf5,
  okCf6,
  okCf7,
  okCf8,
  okCf9,
  okCf10,
  okCf11,
  okCf12,
];

// ---------------------------------------------------------------------------
// Negative cases (all 11 adversarial widening / mixed-union assertions)
// ---------------------------------------------------------------------------

// 1. Missing required param
// @ts-expect-error STUDENT_TEST_RESULTS requires { sessionCode: string }
buildRoute('STUDENT_TEST_RESULTS');

// 2. Undefined params on parameterized route
// @ts-expect-error STUDENT_TEST_RESULTS rejects undefined params
buildRoute('STUDENT_TEST_RESULTS', undefined);

// 3. Undefined params + 3rd options arg (proves R does NOT widen to RouteName)
// @ts-expect-error STUDENT_TEST_RESULTS rejects undefined params even with options arg
buildRoute('STUDENT_TEST_RESULTS', undefined, { hash: 'x' });

// 4. Wrong param key
// @ts-expect-error STUDENT_TEST_RESULTS rejects wrong param key classId
buildRoute('STUDENT_TEST_RESULTS', { classId: 'c1' });

// 5. Wrong param key + 3rd options arg
// @ts-expect-error STUDENT_TEST_RESULTS rejects wrong param key even with options arg
buildRoute('STUDENT_TEST_RESULTS', { classId: 'c1' }, { strict: true });

// 6. Undefined param value
// @ts-expect-error STUDENT_TEST_RESULTS rejects undefined sessionCode value
buildRoute('STUDENT_TEST_RESULTS', { sessionCode: undefined });

// 7. Extra param on paramless route
// @ts-expect-error LOGIN rejects extra unknownParam
buildRoute('LOGIN', { unknownParam: 'x' });

// 8. Extra param + 3rd options arg on paramless route
// @ts-expect-error LOGIN rejects extra param even with options arg
buildRoute('LOGIN', { classId: 'c1' }, { hash: 'x' });

// 9. Mixed paramless + parameterized union omitting required classId
// @ts-expect-error mixed union requires classId
buildRoute(cond ? 'TEACHER_HOME' : 'TEACHER_CLASS_DETAIL');

// 10. Mixed narrow union passing optional RouteParams
// @ts-expect-error mixed narrow union rejects optional RouteParams
buildRoute(mixedNarrow, dynParams);

// 11. Two distinct parameterized routes omitting courseId
// @ts-expect-error union of distinct param routes requires both classId and courseId
buildRoute(cond ? 'TEACHER_CLASS_DETAIL' : 'STUDENT_COURSE_DETAIL', { classId: 'c1' });
