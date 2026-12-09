import { sessionStore } from '../core/platform/storage';

export type StudentViewStateScope =
  | 'homework'
  | 'library'
  | 'library-books'
  | 'academic-record'
  | 'academic-record-history'
  | 'agenda'
  | 'courses';

export interface StudentViewStatePayload {
  query?: string;
  filters?: Record<string, string | string[] | boolean>;
  sort?: string;
  expandedGroups?: string[];
  scrollY?: number;
  lens?: string;
  period?: string;
  loadedCount?: number;
  updatedAt?: number;
}

const STORAGE_KEY_PREFIX = 'luyentap:student-view-state:v1';

const ALLOWED_TOP_LEVEL_KEYS = new Set<keyof StudentViewStatePayload>([
  'query',
  'filters',
  'sort',
  'expandedGroups',
  'scrollY',
  'lens',
  'period',
  'loadedCount',
  'updatedAt',
]);

const FORBIDDEN_ACADEMIC_KEYS = new Set([
  'answers',
  'answer',
  'score',
  'scores',
  'band',
  'grade',
  'grades',
  'feedback',
  'essay',
  'essays',
  'submission',
  'submissions',
  'transcript',
  'protectedTitle',
  'protectedTitles',
]);

function buildStorageKey(studentId: string, scope: StudentViewStateScope): string {
  return `${STORAGE_KEY_PREFIX}:${studentId.trim()}:${scope}`;
}

function isPlainFilterValue(value: unknown): value is string | string[] | boolean {
  if (typeof value === 'string' || typeof value === 'boolean') return true;
  if (Array.isArray(value)) {
    return value.every((entry) => typeof entry === 'string');
  }
  return false;
}

/**
 * Validates and sanitizes a view-state payload so only lightweight UI parameters
 * are persisted and sensitive academic fields are strictly rejected (CJ-6).
 */
export function sanitizeStudentViewState(
  raw: Record<string, unknown>,
): StudentViewStatePayload {
  const sanitized: StudentViewStatePayload = {};

  for (const [key, value] of Object.entries(raw)) {
    if (FORBIDDEN_ACADEMIC_KEYS.has(key)) {
      throw new Error(`Refusing to persist sensitive academic field "${key}" in student view state.`);
    }
    if (!ALLOWED_TOP_LEVEL_KEYS.has(key as keyof StudentViewStatePayload)) {
      continue;
    }

    switch (key) {
      case 'query':
      case 'sort':
      case 'lens':
      case 'period':
        if (typeof value === 'string') {
          sanitized[key] = value.slice(0, 200);
        }
        break;
      case 'scrollY':
      case 'loadedCount':
      case 'updatedAt':
        if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
          sanitized[key] = value;
        }
        break;
      case 'expandedGroups':
        if (Array.isArray(value)) {
          sanitized.expandedGroups = value
            .filter((item): item is string => typeof item === 'string')
            .slice(0, 100);
        }
        break;
      case 'filters':
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          const cleanFilters: Record<string, string | string[] | boolean> = {};
          for (const [filterKey, filterVal] of Object.entries(value as Record<string, unknown>)) {
            if (FORBIDDEN_ACADEMIC_KEYS.has(filterKey)) {
              throw new Error(
                `Refusing to persist sensitive academic field "${filterKey}" in student view state filters.`,
              );
            }
            if (isPlainFilterValue(filterVal)) {
              cleanFilters[filterKey] = filterVal;
            }
          }
          sanitized.filters = cleanFilters;
        }
        break;
      default:
        break;
    }
  }

  return sanitized;
}

export async function saveStudentViewState(
  studentId: string,
  scope: StudentViewStateScope,
  state: Record<string, unknown>,
): Promise<void> {
  if (!studentId.trim()) return;
  const sanitized = sanitizeStudentViewState(state);
  sanitized.updatedAt = Date.now();
  await sessionStore.set(buildStorageKey(studentId, scope), sanitized);
}

export async function loadStudentViewState(
  studentId: string,
  scope: StudentViewStateScope,
): Promise<StudentViewStatePayload | null> {
  if (!studentId.trim()) return null;
  const stored = await sessionStore.get<Record<string, unknown>>(buildStorageKey(studentId, scope));
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
    return null;
  }
  try {
    return sanitizeStudentViewState(stored);
  } catch {
    await sessionStore.remove(buildStorageKey(studentId, scope));
    return null;
  }
}

export async function clearStudentViewState(
  studentId: string,
  scope: StudentViewStateScope,
): Promise<void> {
  if (!studentId.trim()) return;
  await sessionStore.remove(buildStorageKey(studentId, scope));
}
