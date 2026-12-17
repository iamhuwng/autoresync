import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AgendaApiError,
  checkAgendaCapability,
  clearStudentAgendaCache,
  createEmptyStudentAgendaPayload,
  fetchAgenda,
  formatVietnamShortDate,
  getCachedStudentAgenda,
  subscribeStudentAgendaChanges,
  type AgendaCapabilityState,
  type AssignedAgendaOccurrence,
  type StudentAgendaPayload,
} from '../services/studentAgenda.service';
import {
  fetchAssignedSchedule,
  type ScheduleTarget,
  type TeacherScheduleClassMeta,
} from '../services/teacherSchedule.service';

export interface StudentAssignedScheduleOccurrence extends AssignedAgendaOccurrence {
  target?: ScheduleTarget;
  classSchedule?: TeacherScheduleClassMeta;
  exceptionKind?: 'off' | 'moved';
  exceptionReason?: string;
  originalDate?: string;
  isPast?: boolean;
}

export interface AssignedOccurrenceBadge {
  kind: 'makeup' | 'extra' | 'moved';
  label: 'Make-up' | 'Extra' | 'Moved';
  pillClass: string;
}

export interface AssignedOccurrenceMeta {
  classId?: string;
  isClassSession: boolean;
  badge: AssignedOccurrenceBadge | null;
  movedFromLabel: string | null;
  kindLabel: string;
  subtitle: string;
}

export function getAssignedOccurrenceMeta(
  occ: StudentAssignedScheduleOccurrence,
): AssignedOccurrenceMeta {
  const classId =
    occ.classSchedule?.classId
    ?? (occ.target?.kind === 'class' ? occ.target.id : undefined);
  const isClassSession = Boolean(classId || occ.classSchedule);

  let badge: AssignedOccurrenceBadge | null = null;
  if (occ.classSchedule?.occurrenceKind === 'makeup') {
    badge = {
      kind: 'makeup',
      label: 'Make-up',
      pillClass: 'student-pill student-pill--honey',
    };
  } else if (occ.classSchedule?.occurrenceKind === 'extra') {
    badge = {
      kind: 'extra',
      label: 'Extra',
      pillClass: 'student-pill student-pill--lavender',
    };
  } else if (occ.exceptionKind === 'moved') {
    badge = {
      kind: 'moved',
      label: 'Moved',
      pillClass: 'student-pill student-pill--lavender',
    };
  }

  const movedFromLabel =
    occ.exceptionKind === 'moved' && occ.originalDate
      ? `Moved from ${formatVietnamShortDate(occ.originalDate)}`
      : null;

  const kindLabel = isClassSession ? 'Class session' : 'Teacher event';
  const parts: string[] = [kindLabel, occ.teacherName ?? 'Teacher'];
  if (movedFromLabel) {
    parts.push(movedFromLabel);
  }
  if (occ.conflictTeacherName) {
    parts.push(`Overlap with ${occ.conflictTeacherName}`);
  }

  return {
    classId,
    isClassSession,
    badge,
    movedFromLabel,
    kindLabel,
    subtitle: parts.join(' · '),
  };
}

export type ResolvedStudentAgendaPayload = Omit<StudentAgendaPayload, 'assignedOccurrences'> & {
  assignedOccurrences: StudentAssignedScheduleOccurrence[];
};

export interface UseStudentAgendaResult {
  capability: AgendaCapabilityState;
  capabilityChecked: boolean;
  agenda: ResolvedStudentAgendaPayload;
  isLoading: boolean;
  error: string | null;
  accessRevoked: boolean;
  refresh: (options?: { forceCapability?: boolean }) => Promise<void>;
}

const DEFAULT_CAPABILITY: AgendaCapabilityState = {
  agendaAvailable: false,
  remindersEnabled: false,
};

/**
 * Shared React hook for Student Personal Agenda & Study Reminders (PRD 0064 Stream P).
 *
 * - Fail-closed capability probe (`PR-4`, `ST-4`): starts at `{ agendaAvailable: false, remindersEnabled: false }`.
 * - Fetches `/agenda` only when `studentId` is signed in and `capability.agendaAvailable === true`.
 * - Clears state immediately on auth loss or `401`/`403`/`PERMISSION_DENIED` (`CJ-5`).
 * - Syncs across Home, Agenda, Homework, and Settings via `subscribeStudentAgendaChanges`.
 */
export function useStudentAgenda(studentId: string): UseStudentAgendaResult {
  const trimmedId = studentId.trim();
  const [capability, setCapability] = useState<AgendaCapabilityState>(DEFAULT_CAPABILITY);
  const [capabilityChecked, setCapabilityChecked] = useState(false);
  const [projection, setProjection] = useState<{
    uid: string;
    rows: StudentAssignedScheduleOccurrence[];
    error?: string;
  }>({ uid: '', rows: [] });
  const [agenda, setAgenda] = useState<StudentAgendaPayload>(() =>
    getCachedStudentAgenda(trimmedId) ?? createEmptyStudentAgendaPayload(trimmedId),
  );
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accessRevoked, setAccessRevoked] = useState(false);
  const requestSeqRef = useRef(0);

  const loadAgenda = useCallback(
    async (options?: { forceCapability?: boolean }) => {
      const seq = ++requestSeqRef.current;

      if (!trimmedId) {
        setCapability(DEFAULT_CAPABILITY);
        setCapabilityChecked(true);
        setProjection({ uid: '', rows: [] });
        setAgenda(createEmptyStudentAgendaPayload(''));
        setIsLoading(false);
        setError(null);
        setAccessRevoked(false);
        return;
      }

      setIsLoading(true);
      setError(null);

      try {
        // Assigned teacher events are an independent read-time projection. They must
        // continue to load when the student's personal agenda capability is off.
        const assignedRequest = fetchAssignedSchedule(trimmedId).then((result) => {
          if (seq !== requestSeqRef.current || result.studentId !== trimmedId) return;
          const rows: StudentAssignedScheduleOccurrence[] = [];
          for (const occ of result.occurrences) {
            if (occ.target.kind === 'private') continue;
            if (occ.canceled || occ.exceptionKind === 'off') continue;
            rows.push({
              ...occ,
              audienceLabel:
                occ.target.label || (occ.classSchedule ? 'Class session' : 'Assigned event'),
              reminderLeadMinutes:
                occ.reminderLeadMinutes === undefined ? 15 : occ.reminderLeadMinutes,
              canceled: false,
            });
          }
          setProjection({ uid: trimmedId, rows });
        }).catch((err) => {
          if (seq !== requestSeqRef.current) return;
          const denied = [401, 403].includes(err?.status);
          setProjection((prev) => ({
            uid: trimmedId,
            rows: !denied && prev.uid === trimmedId ? prev.rows : [],
            error: 'Could not load teacher events. Please retry.',
          }));
        });
        await assignedRequest;
        const cap = await checkAgendaCapability({ forceRefresh: options?.forceCapability });
        if (seq !== requestSeqRef.current) return;
        setCapability(cap);
        setCapabilityChecked(true);

        if (!cap.agendaAvailable) {
          const empty = createEmptyStudentAgendaPayload(trimmedId);
          setAccessRevoked(false);
          setAgenda(empty);
          setIsLoading(false);
          return;
        }

        const data = await fetchAgenda(trimmedId, { allowRtdbFallback: true });
        if (seq !== requestSeqRef.current) return;

        setAgenda(data);
        setAccessRevoked(false);
        setError(null);
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        if (err instanceof AgendaApiError && err.isPermissionDenied) {
          setProjection({ uid: trimmedId, rows: [] });
          clearStudentAgendaCache(trimmedId);
          setAgenda(createEmptyStudentAgendaPayload(trimmedId));
          setCapability(DEFAULT_CAPABILITY);
          setAccessRevoked(true);
          setError(err.message);
        } else {
          setError(
            err instanceof Error && err.message
              ? err.message
              : 'Could not load personal agenda events right now.',
          );
        }
      } finally {
        if (seq === requestSeqRef.current) {
          setIsLoading(false);
        }
      }
    },
    [trimmedId],
  );

  useEffect(() => {
    if (!trimmedId) {
      setProjection({ uid: '', rows: [] });
      setAgenda(createEmptyStudentAgendaPayload(''));
      setCapability(DEFAULT_CAPABILITY);
      setCapabilityChecked(true);
      setError(null);
      setAccessRevoked(false);
      return undefined;
    }

    const cached = getCachedStudentAgenda(trimmedId);
    if (cached) {
      setAgenda(cached);
    } else {
      setAgenda(createEmptyStudentAgendaPayload(trimmedId));
    }

    void loadAgenda();

    const unsubscribe = subscribeStudentAgendaChanges(trimmedId, () => {
      const latest = getCachedStudentAgenda(trimmedId);
      if (latest) {
        setAgenda(latest);
      } else {
        setAgenda(createEmptyStudentAgendaPayload(trimmedId));
      }
    });

    return () => {
      requestSeqRef.current += 1;
      unsubscribe();
    };
  }, [loadAgenda, trimmedId]);

  return {
    capability,
    capabilityChecked,
    agenda: {
      ...(agenda.studentId === trimmedId ? agenda : createEmptyStudentAgendaPayload(trimmedId)),
      assignedOccurrences:
        projection.uid === trimmedId && !accessRevoked
          ? projection.rows
              .filter((row) => !row.canceled && row.exceptionKind !== 'off')
              .map((row) => ({
                ...row,
                conflictTeacherName:
                  row.conflictTeacherName
                  ?? (agenda.studentId === trimmedId
                    && agenda.occurrences.some(
                      (personal) =>
                        !personal.canceled
                        && personal.startAtMs < row.endAtMs
                        && row.startAtMs < personal.endAtMs,
                    )
                    ? 'your study block'
                    : undefined),
              }))
          : [],
    },
    isLoading,
    error: error ?? (projection.uid === trimmedId ? projection.error ?? null : null),
    accessRevoked,
    refresh: loadAgenda,
  };
}
