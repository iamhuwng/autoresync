import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AgendaApiError,
  checkAgendaCapability,
  clearStudentAgendaCache,
  createEmptyStudentAgendaPayload,
  fetchAgenda,
  getCachedStudentAgenda,
  subscribeStudentAgendaChanges,
  type AgendaCapabilityState,
  type StudentAgendaPayload,
} from '../services/studentAgenda.service';
import { fetchAssignedSchedule } from '../services/teacherSchedule.service';

export interface UseStudentAgendaResult {
  capability: AgendaCapabilityState;
  capabilityChecked: boolean;
  agenda: StudentAgendaPayload;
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
  const [projection, setProjection] = useState<{uid:string; rows:StudentAgendaPayload['assignedOccurrences']; error?:string}>({uid:'',rows:[]});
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
        const assignedRequest = fetchAssignedSchedule(trimmedId).then(result => {
          if (seq !== requestSeqRef.current || result.studentId !== trimmedId) return;
          const rows = result.occurrences.flatMap(occ => occ.target.kind === 'private' ? [] : [{
            ...occ, audienceLabel: occ.target.label || 'Assigned event',
            reminderLeadMinutes: occ.reminderLeadMinutes === undefined ? 15 : occ.reminderLeadMinutes,
            canceled: false,
          }]);
          setProjection({uid:trimmedId,rows});
        }).catch(err => {
          if (seq !== requestSeqRef.current) return;
          const denied = [401,403].includes(err?.status);
          setProjection(prev => ({uid:trimmedId, rows: !denied && prev.uid === trimmedId ? prev.rows : [],
            error:'Could not load teacher events. Please retry.'}));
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
          setProjection({uid:trimmedId,rows:[]});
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
      assignedOccurrences: projection.uid === trimmedId && !accessRevoked ? projection.rows.map(row => ({
        ...row, conflictTeacherName: row.conflictTeacherName ?? (agenda.studentId === trimmedId && agenda.occurrences.some(personal =>
          personal.startAtMs < row.endAtMs && row.startAtMs < personal.endAtMs) ? 'your study block' : undefined),
      })) : [],
    },
    isLoading,
    error: error ?? (projection.uid === trimmedId ? projection.error ?? null : null),
    accessRevoked,
    refresh: loadAgenda,
  };
}
