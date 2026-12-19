/**
 * Typed Route Query Schemas
 *
 * Explicit separation between write-input (`RouteQueryInputMap`) and parsed
 * read-output (`RouteQueryParsedMap`) so read-only derived fields (such as
 * `TEACHER_INVITE.normalizedCode`) can never be passed as write inputs, and
 * `<AppLink>`, `useAppNavigate()`, and `useRouteQuery()` share one serializer.
 */

import type { RouteName, RouteQueryValue } from './routes.ts';
import {
  TEACHER_INVITE_CODE_PATTERN,
  normalizeTeacherInviteCode,
} from './teacherInviteCode.ts';
import {
  parseBookPlacementLaunchQuery,
  type BookPlacementLaunchQuery,
} from '../services/book-delivery/bookPlacementLaunch.browser';

// ---------------------------------------------------------------------------
// STUDENT_PRACTICE (Discriminated Book surfaces vs Non-Book practice query)
// ---------------------------------------------------------------------------

export const BOOK_LAUNCH_QUERY_KEYS = [
  'bookSurface',
  'courseMaterialId',
  'bindingId',
  'classId',
  'copyId',
  'classPlacementId',
  'classCourseMaterialId',
  'homeworkId',
  'bookId',
  'contextId',
] as const;

type ForbiddenNonBookKeys = {
  readonly courseId?: never;
  readonly moduleId?: never;
  readonly placementId?: never;
};

type ForbiddenBookKeys = {
  readonly courseMaterialId?: never;
  readonly bindingId?: never;
  readonly classId?: never;
  readonly copyId?: never;
  readonly classPlacementId?: never;
  readonly classCourseMaterialId?: never;
  readonly homeworkId?: never;
  readonly bookId?: never;
  readonly contextId?: never;
};

export type StudentPracticeCourseBookQueryInput = {
  readonly bookSurface: 'course';
  readonly courseMaterialId: string;
  readonly bindingId: string;
};

export type StudentPracticeClassBookQueryInput = {
  readonly bookSurface: 'class';
  readonly classId: string;
  readonly copyId: string;
  readonly classPlacementId: string;
  readonly classCourseMaterialId: string;
  readonly bindingId: string;
};

export type StudentPracticeHomeworkBookQueryInput = {
  readonly bookSurface: 'homework';
  readonly homeworkId: string;
};

export type StudentPracticePublicBookQueryInput = {
  readonly bookSurface: 'public';
  readonly bookId: string;
};

export type StudentPracticeSoloBookQueryInput = {
  readonly bookSurface: 'solo';
  readonly contextId: string;
};

export type StudentPracticeBookQueryInput =
  | StudentPracticeCourseBookQueryInput
  | StudentPracticeClassBookQueryInput
  | StudentPracticeHomeworkBookQueryInput
  | StudentPracticePublicBookQueryInput
  | StudentPracticeSoloBookQueryInput;

export type StudentPracticeNonBookQueryInput = {
  readonly bookSurface?: undefined;
  readonly courseId?: string;
  readonly moduleId?: string;
  readonly placementId?: string;
};

export type StudentPracticeQueryInput =
  | (StudentPracticeBookQueryInput & ForbiddenNonBookKeys)
  | (StudentPracticeNonBookQueryInput & ForbiddenBookKeys);

export type AdminSettingsTab = 'ai' | 'notifications' | 'maintenance';

export type TeacherSearchKindQuery =
  | 'Materials'
  | 'Homework'
  | 'Classes'
  | 'Courses'
  | 'Students';

export type TeacherSearchSourceQuery = 'Your work' | 'Public Library';

// ---------------------------------------------------------------------------
// Write-Input & Read-Output Maps
// ---------------------------------------------------------------------------

export interface RouteQueryInputMap {
  STUDENT_PRACTICE: StudentPracticeQueryInput;
  TEACHER_SEARCH: {
    readonly q?: string;
    readonly type?: TeacherSearchKindQuery;
    readonly types?: readonly TeacherSearchKindQuery[];
    readonly source?: readonly TeacherSearchSourceQuery[];
  };
  TEACHER_CLASS_DETAIL: {
    readonly tab?: string;
    readonly view?: string;
    readonly occurrence?: string;
  };
  TEACHER_INVITE: {
    readonly code?: string;
    readonly invite?: string;
  };
  ADMIN_SETTINGS: {
    readonly tab?: AdminSettingsTab;
  };
}

export interface RouteQueryParsedMap {
  STUDENT_PRACTICE:
    | { readonly kind: 'book'; readonly launch: BookPlacementLaunchQuery }
    | {
        readonly kind: 'practice';
        readonly courseId?: string;
        readonly moduleId?: string;
        readonly placementId?: string;
      };
  TEACHER_SEARCH: {
    readonly q: string;
    readonly type?: TeacherSearchKindQuery;
    readonly types: readonly TeacherSearchKindQuery[];
    readonly source: readonly TeacherSearchSourceQuery[];
  };
  TEACHER_CLASS_DETAIL: {
    readonly tab?: string;
    readonly view?: string;
    readonly occurrence?: string;
  };
  TEACHER_INVITE: {
    readonly code?: string;
    readonly invite?: string;
    readonly normalizedCode: string;
  };
  ADMIN_SETTINGS: {
    readonly tab: AdminSettingsTab;
  };
}

export type RouteQuerySchemaKey = keyof RouteQueryParsedMap;

export type RouteQueryInputFor<R extends RouteName> =
  [RouteName] extends [R]
    ? Record<string, RouteQueryValue> | RouteQueryInputMap[RouteQuerySchemaKey]
    : R extends keyof RouteQueryInputMap
      ? RouteQueryInputMap[R]
      : Record<string, RouteQueryValue>;

// ---------------------------------------------------------------------------
// Schema Constants & Helpers
// ---------------------------------------------------------------------------

export { TEACHER_INVITE_CODE_PATTERN, normalizeTeacherInviteCode };

const VALID_TEACHER_SEARCH_TYPES = new Set<TeacherSearchKindQuery>([
  'Materials',
  'Homework',
  'Classes',
  'Courses',
  'Students',
]);

const VALID_TEACHER_SEARCH_SOURCES = new Set<TeacherSearchSourceQuery>([
  'Your work',
  'Public Library',
]);

const VALID_ADMIN_SETTINGS_TABS = new Set<AdminSettingsTab>([
  'ai',
  'notifications',
  'maintenance',
]);

function readOptionalNonEmpty(params: URLSearchParams, key: string): string | undefined {
  const value = params.get(key);
  return value && value.length > 0 ? value : undefined;
}

function parseCommaTokenList<T extends string>(
  raw: string | null | undefined,
  allowlist: ReadonlySet<T>,
): T[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item): item is T => item.length > 0 && allowlist.has(item as T));
}

export function parseTeacherSearchTypes(
  raw: string | null | undefined,
): TeacherSearchKindQuery[] {
  return parseCommaTokenList(raw, VALID_TEACHER_SEARCH_TYPES);
}

export function parseTeacherSearchSources(
  raw: string | null | undefined,
): TeacherSearchSourceQuery[] {
  return parseCommaTokenList(raw, VALID_TEACHER_SEARCH_SOURCES);
}

function serializeCommaList(values: readonly string[] | undefined): string | undefined {
  if (!values || values.length === 0) return undefined;
  const cleaned = values.map((item) => item.trim()).filter((item) => item.length > 0);
  return cleaned.length > 0 ? cleaned.join(',') : undefined;
}

function serializeBookQueryInput(
  input: StudentPracticeBookQueryInput,
): Record<string, RouteQueryValue> {
  switch (input.bookSurface) {
    case 'course':
      return {
        bookSurface: 'course',
        courseMaterialId: input.courseMaterialId,
        bindingId: input.bindingId,
      };
    case 'class':
      return {
        bookSurface: 'class',
        classId: input.classId,
        copyId: input.copyId,
        classPlacementId: input.classPlacementId,
        classCourseMaterialId: input.classCourseMaterialId,
        bindingId: input.bindingId,
      };
    case 'homework':
      return {
        bookSurface: 'homework',
        homeworkId: input.homeworkId,
      };
    case 'public':
      return {
        bookSurface: 'public',
        bookId: input.bookId,
      };
    case 'solo':
      return {
        bookSurface: 'solo',
        contextId: input.contextId,
      };
  }
}

function setOrDelete(params: URLSearchParams, key: string, value: RouteQueryValue): void {
  if (value === undefined || value === null) {
    params.delete(key);
    return;
  }
  const str = String(value);
  if (str.length === 0) {
    params.delete(key);
  } else {
    params.set(key, str);
  }
}

// ---------------------------------------------------------------------------
// Schema Definitions
// ---------------------------------------------------------------------------

export interface RouteQuerySchema<K extends RouteQuerySchemaKey> {
  readonly parse: (params: URLSearchParams) => RouteQueryParsedMap[K];
  readonly serialize: (input: RouteQueryInputMap[K]) => Record<string, RouteQueryValue>;
  readonly apply: (
    current: URLSearchParams,
    patch: RouteQueryInputMap[K],
    options?: { readonly preserveUnknown?: boolean },
  ) => URLSearchParams;
}

export const ROUTE_QUERY_SCHEMAS: { readonly [K in RouteQuerySchemaKey]: RouteQuerySchema<K> } = {
  STUDENT_PRACTICE: {
    parse(params) {
      if (params.has('bookSurface')) {
        return {
          kind: 'book',
          launch: parseBookPlacementLaunchQuery(params),
        };
      }
      const courseId = readOptionalNonEmpty(params, 'courseId');
      const moduleId = readOptionalNonEmpty(params, 'moduleId');
      const placementId = readOptionalNonEmpty(params, 'placementId');
      return {
        kind: 'practice',
        ...(courseId !== undefined ? { courseId } : {}),
        ...(moduleId !== undefined ? { moduleId } : {}),
        ...(placementId !== undefined ? { placementId } : {}),
      };
    },
    serialize(input) {
      if ('bookSurface' in input && input.bookSurface !== undefined) {
        return serializeBookQueryInput(input);
      }
      const out: Record<string, RouteQueryValue> = {};
      if (input.courseId) out.courseId = input.courseId;
      if (input.moduleId) out.moduleId = input.moduleId;
      if (input.placementId) out.placementId = input.placementId;
      return out;
    },
    apply(current, patch, options) {
      if ('bookSurface' in patch && patch.bookSurface !== undefined) {
        // Non-Book -> Book (or Book surface switch): always start from empty URLSearchParams
        // so parseBookPlacementLaunchQuery never triggers `unexpected-parameter`.
        const next = new URLSearchParams();
        const serialized = serializeBookQueryInput(patch);
        for (const [key, value] of Object.entries(serialized)) {
          setOrDelete(next, key, value);
        }
        return next;
      }

      // Book -> Non-Book (or Non-Book patch): explicitly remove all 10 BOOK_LAUNCH_QUERY_KEYS
      // even when preserveUnknown is true so stale Book params cannot hijack non-Book reads.
      const next =
        options?.preserveUnknown === false
          ? new URLSearchParams()
          : new URLSearchParams(current.toString());

      for (const bookKey of BOOK_LAUNCH_QUERY_KEYS) {
        next.delete(bookKey);
      }

      if ('courseId' in patch) setOrDelete(next, 'courseId', patch.courseId);
      if ('moduleId' in patch) setOrDelete(next, 'moduleId', patch.moduleId);
      if ('placementId' in patch) setOrDelete(next, 'placementId', patch.placementId);
      return next;
    },
  },

  TEACHER_SEARCH: {
    parse(params) {
      const q = params.get('q') ?? '';
      const rawType = readOptionalNonEmpty(params, 'type');
      const type: TeacherSearchKindQuery | undefined =
        rawType && VALID_TEACHER_SEARCH_TYPES.has(rawType as TeacherSearchKindQuery)
          ? (rawType as TeacherSearchKindQuery)
          : undefined;
      const types = parseTeacherSearchTypes(params.get('types'));
      const source = parseTeacherSearchSources(params.get('source'));
      return {
        q,
        ...(type !== undefined ? { type } : {}),
        types,
        source,
      };
    },
    serialize(input) {
      const out: Record<string, RouteQueryValue> = {};
      if (input.q !== undefined && input.q.length > 0) out.q = input.q;
      if (input.type !== undefined && input.type.length > 0) out.type = input.type;
      const typesJoined = serializeCommaList(input.types);
      if (typesJoined) out.types = typesJoined;
      const sourceJoined = serializeCommaList(input.source);
      if (sourceJoined) out.source = sourceJoined;
      return out;
    },
    apply(current, patch, options) {
      const next =
        options?.preserveUnknown === false
          ? new URLSearchParams()
          : new URLSearchParams(current.toString());

      if ('q' in patch) setOrDelete(next, 'q', patch.q);
      if ('type' in patch) setOrDelete(next, 'type', patch.type);
      if ('types' in patch) setOrDelete(next, 'types', serializeCommaList(patch.types));
      if ('source' in patch) setOrDelete(next, 'source', serializeCommaList(patch.source));
      return next;
    },
  },

  TEACHER_CLASS_DETAIL: {
    parse(params) {
      const tab = readOptionalNonEmpty(params, 'tab');
      const view = readOptionalNonEmpty(params, 'view');
      const occurrence = readOptionalNonEmpty(params, 'occurrence');
      return {
        ...(tab !== undefined ? { tab } : {}),
        ...(view !== undefined ? { view } : {}),
        ...(occurrence !== undefined ? { occurrence } : {}),
      };
    },
    serialize(input) {
      const out: Record<string, RouteQueryValue> = {};
      if (input.tab) out.tab = input.tab;
      if (input.view) out.view = input.view;
      if (input.occurrence) out.occurrence = input.occurrence;
      return out;
    },
    apply(current, patch, options) {
      const next =
        options?.preserveUnknown === false
          ? new URLSearchParams()
          : new URLSearchParams(current.toString());

      if ('tab' in patch) setOrDelete(next, 'tab', patch.tab);
      if ('view' in patch) setOrDelete(next, 'view', patch.view);
      if ('occurrence' in patch) setOrDelete(next, 'occurrence', patch.occurrence);
      return next;
    },
  },

  TEACHER_INVITE: {
    parse(params) {
      const code = readOptionalNonEmpty(params, 'code');
      const invite = readOptionalNonEmpty(params, 'invite');
      const raw = code?.trim() || invite?.trim() || '';
      const normalizedCode = normalizeTeacherInviteCode(raw) ?? '';
      return {
        ...(code !== undefined ? { code } : {}),
        ...(invite !== undefined ? { invite } : {}),
        normalizedCode,
      };
    },
    serialize(input) {
      const out: Record<string, RouteQueryValue> = {};
      if (input.code) out.code = input.code;
      if (input.invite) out.invite = input.invite;
      return out;
    },
    apply(current, patch, options) {
      const next =
        options?.preserveUnknown === false
          ? new URLSearchParams()
          : new URLSearchParams(current.toString());

      if ('code' in patch) setOrDelete(next, 'code', patch.code);
      if ('invite' in patch) setOrDelete(next, 'invite', patch.invite);
      return next;
    },
  },

  ADMIN_SETTINGS: {
    parse(params) {
      const raw = params.get('tab');
      const tab: AdminSettingsTab =
        raw && VALID_ADMIN_SETTINGS_TABS.has(raw as AdminSettingsTab)
          ? (raw as AdminSettingsTab)
          : 'ai';
      return { tab };
    },
    serialize(input) {
      const out: Record<string, RouteQueryValue> = {};
      if (input.tab) out.tab = input.tab;
      return out;
    },
    apply(current, patch, options) {
      const next =
        options?.preserveUnknown === false
          ? new URLSearchParams()
          : new URLSearchParams(current.toString());

      if ('tab' in patch) setOrDelete(next, 'tab', patch.tab);
      return next;
    },
  },
};

function isSchemaKey(route: string): route is RouteQuerySchemaKey {
  return Object.prototype.hasOwnProperty.call(ROUTE_QUERY_SCHEMAS, route);
}

/**
 * Shared serializer used by both `<AppLink>` and `useAppNavigate()` before calling `buildRoute()`.
 */
export function serializeRouteQuery<R extends RouteName>(
  route: R,
  input?: RouteQueryInputFor<R>,
): Record<string, RouteQueryValue> | undefined {
  if (!input) {
    return undefined;
  }

  if (isSchemaKey(route)) {
    const schema = ROUTE_QUERY_SCHEMAS[route] as RouteQuerySchema<typeof route>;
    return schema.serialize(input as RouteQueryInputMap[typeof route]);
  }

  const out: Record<string, RouteQueryValue> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (Array.isArray(value)) {
      const joined = serializeCommaList(value.map((item) => String(item)));
      if (joined) out[key] = joined;
    } else {
      out[key] = value as RouteQueryValue;
    }
  }
  return out;
}
