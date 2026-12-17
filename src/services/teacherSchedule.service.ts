import { getAuth } from 'firebase/auth';

export * from './teacherSchedule.domain';
import type { TeacherScheduleEvent, TeacherScheduleOccurrence, TeacherSchedulePayload, CreateTeacherScheduleEventInput, ScheduleEditScope } from './teacherSchedule.domain';

export function getTeacherScheduleWorkerBaseUrl(): string {
  return String(import.meta.env?.VITE_TEACHER_SCHEDULE_WORKER_URL ?? '').trim().replace(/\/+$/u, '');
}

export function isTeacherScheduleWorkerConfigured(): boolean {
  const base = getTeacherScheduleWorkerBaseUrl();
  if (!base) return false;
  try {
    const parsed = new URL(base);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

async function callScheduleWorker<T>(path: string, init: RequestInit = {}, fetcher = fetch): Promise<T> {
  const base = getTeacherScheduleWorkerBaseUrl();
  if (!base || !isTeacherScheduleWorkerConfigured()) {
    throw new Error('Teacher schedule is unavailable until its Worker is configured.');
  }
  const user = getAuth().currentUser;
  if (!user) throw new Error('You must be signed in to view the teacher schedule.');
  const token = await user.getIdToken();
  const response = await fetcher(`${base}${path}`, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(typeof body?.message === 'string' ? body.message : 'Could not load the teacher schedule.'), { code: body?.code, status: response.status });
  return body as T;
}

export function fetchTeacherSchedule(options?: { fetcher?: typeof fetch }): Promise<TeacherSchedulePayload> {
  return callScheduleWorker<TeacherSchedulePayload>('/schedule', {}, options?.fetcher);
}

export function fetchAssignedSchedule(studentId: string, options?: { fetcher?: typeof fetch }): Promise<{ studentId: string; occurrences: TeacherScheduleOccurrence[]; updatedAtMs: number }> {
  return callScheduleWorker(`/schedule/student/${encodeURIComponent(studentId)}`, {}, options?.fetcher);
}

export function saveAssignedReminder(studentId: string, occurrenceId: string, leadMinutes: number | null, options?: { fetcher?: typeof fetch }): Promise<{ occurrenceId: string; reminderLeadMinutes: number | null }> {
  return callScheduleWorker(`/schedule/student/${encodeURIComponent(studentId)}/reminders`, {
    method: 'PUT',
    body: JSON.stringify({ occurrenceId, leadMinutes }),
  }, options?.fetcher);
}

export function createTeacherScheduleEvent(input: CreateTeacherScheduleEventInput, options?: { fetcher?: typeof fetch }): Promise<{ event: TeacherScheduleEvent }> {
  return callScheduleWorker<{ event: TeacherScheduleEvent }>('/schedule/events', { method: 'POST', body: JSON.stringify(input) }, options?.fetcher);
}

export function updateTeacherScheduleEvent(eventId: string, input: Record<string, unknown>, options?: { fetcher?: typeof fetch }): Promise<{ event: TeacherScheduleEvent; warnings?: string[] }> {
  return callScheduleWorker<{ event: TeacherScheduleEvent; warnings?: string[] }>(`/schedule/events/${encodeURIComponent(eventId)}`, { method: 'PATCH', body: JSON.stringify(input) }, options?.fetcher);
}

export function cancelTeacherScheduleEvent(eventId: string, scope: ScheduleEditScope, occurrenceDate?: string, options?: { fetcher?: typeof fetch }): Promise<{ event: TeacherScheduleEvent }> {
  return updateTeacherScheduleEvent(eventId, { canceled: true, scope, occurrenceDate }, options);
}
