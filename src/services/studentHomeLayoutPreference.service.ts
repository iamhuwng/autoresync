import { storage } from '../core/platform/storage';

export type StudentHomeLayoutPreference = 'random' | 'beside' | 'above';
export type ResolvedStudentHomeLayout = 'beside' | 'above';

export interface StudentHomeLayoutOption {
  value: StudentHomeLayoutPreference;
  label: string;
  description: string;
}

export const DEFAULT_STUDENT_HOME_LAYOUT_PREFERENCE: StudentHomeLayoutPreference = 'random';

export const STUDENT_HOME_LAYOUT_OPTIONS: ReadonlyArray<StudentHomeLayoutOption> = [
  {
    value: 'random',
    label: 'Surprise me (Random)',
    description: 'Randomly shows Beside Agenda or Above Agenda each time you open Home.',
  },
  {
    value: 'beside',
    label: 'Beside Agenda',
    description: 'Study agenda on the left with Needs your attention centered on the right.',
  },
  {
    value: 'above',
    label: 'Above Agenda',
    description: 'Centered attention pyramid with quiet flourishes above a full-width Study agenda.',
  },
];

const STORAGE_KEY_PREFIX = 'luyentap:student-home-layout:v1:';
const preferenceCache = new Map<string, StudentHomeLayoutPreference>();

export function getStudentHomeLayoutStorageKey(studentId?: string | null): string {
  const normalized = typeof studentId === 'string' && studentId.trim() ? studentId.trim() : 'default';
  return `${STORAGE_KEY_PREFIX}${normalized}`;
}

export function parseStudentHomeLayoutPreference(value: unknown): StudentHomeLayoutPreference {
  if (typeof value === 'string') {
    const trimmed = value.trim().replace(/^"+|"+$/g, '');
    if (trimmed === 'beside' || trimmed === 'above' || trimmed === 'random') {
      return trimmed;
    }
  }
  return DEFAULT_STUDENT_HOME_LAYOUT_PREFERENCE;
}

export function resolveDesktopHomeLayout(
  preference: StudentHomeLayoutPreference,
  randomFn: () => number = Math.random,
): ResolvedStudentHomeLayout {
  if (preference === 'beside' || preference === 'above') {
    return preference;
  }
  return randomFn() < 0.5 ? 'beside' : 'above';
}

export function getCachedStudentHomeLayoutPreference(
  studentId?: string | null,
): StudentHomeLayoutPreference | null {
  return preferenceCache.get(getStudentHomeLayoutStorageKey(studentId)) ?? null;
}

export async function loadStudentHomeLayoutPreference(
  studentId?: string | null,
): Promise<StudentHomeLayoutPreference> {
  const key = getStudentHomeLayoutStorageKey(studentId);
  try {
    const raw = await storage.getString(key);
    const parsed = parseStudentHomeLayoutPreference(raw);
    preferenceCache.set(key, parsed);
    return parsed;
  } catch {
    return DEFAULT_STUDENT_HOME_LAYOUT_PREFERENCE;
  }
}

export async function saveStudentHomeLayoutPreference(
  preference: StudentHomeLayoutPreference,
  studentId?: string | null,
): Promise<StudentHomeLayoutPreference> {
  const key = getStudentHomeLayoutStorageKey(studentId);
  const normalized = parseStudentHomeLayoutPreference(preference);
  await storage.set(key, normalized);
  preferenceCache.set(key, normalized);
  return normalized;
}

export function resetStudentHomeLayoutPreferenceCacheForTest(): void {
  preferenceCache.clear();
}
