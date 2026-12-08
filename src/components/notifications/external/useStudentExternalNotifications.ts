import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  externalNotificationClient,
  isStudentMuted,
  type ClientLookupResult,
  type ClientStudentTeacherLink,
  type StudentNotificationPreferences,
  type StudentPrivateConnection,
} from '@/services/externalNotifications';
import { toast } from '@/components/modern/ToastNotification';

const TEN_YEARS_MS = 10 * 365 * 24 * 60 * 60 * 1000;

export interface StudentPrefsFormState {
  readonly zaloOptOut: boolean;
  readonly emailOptOut: boolean;
  readonly muted: boolean;
}

export interface UseStudentExternalNotificationsResult {
  readonly links: SectionState<readonly ClientStudentTeacherLink[]>;
  readonly preferences: SectionState<StudentNotificationPreferences | null>;
  readonly prefs: StudentPrefsFormState;
  readonly disconnectingBotIds: ReadonlySet<string>;
  readonly savingPrefs: boolean;
  readonly retryLinks: () => void;
  readonly retryPreferences: () => void;
  readonly markTeacherLinked: (teacherId: string, connection: StudentPrivateConnection) => void;
  readonly disconnectTeacherLink: (teacherBotConnectionId: string, teacherLabel?: string) => Promise<boolean>;
  readonly savePreferences: (next: StudentPrefsFormState) => Promise<boolean>;
}

function toPrefsFormState(pref: StudentNotificationPreferences | null): StudentPrefsFormState {
  return {
    zaloOptOut: Boolean(pref?.zaloOptOut),
    emailOptOut: Boolean(pref?.emailOptOut),
    muted: isStudentMuted(pref ?? undefined, Date.now()),
  };
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

type SectionState<T> =
  | { status: 'loading' }
  | { status: 'denied' | 'error'; error: string }
  | { status: 'ready'; data: T };

const EMPTY_LINKS: readonly ClientStudentTeacherLink[] = [];

function useStudentSettingsSection<T>(
  studentId: string,
  lookup: (studentId: string) => Promise<ClientLookupResult<T>>,
  empty: T,
  fallback: string,
) {
  const [loaded, setLoaded] = useState<{ studentId: string; state: SectionState<T> }>({
    studentId,
    state: { status: 'loading' },
  });
  const reqIdRef = useRef(0);

  const load = useCallback(async () => {
    const reqId = ++reqIdRef.current;
    const apply = (state: SectionState<T>) => {
      if (reqId === reqIdRef.current) setLoaded({ studentId, state });
    };
    apply({ status: 'loading' });

    try {
      const result = await lookup(studentId);
      if (result.status === 'ok' || result.status === 'empty') {
        apply({ status: 'ready', data: result.status === 'ok' ? result.data : empty });
      } else {
        apply({ status: result.status === 'denied' ? 'denied' : 'error', error: result.error });
      }
    } catch (err) {
      apply({ status: 'error', error: errorMessage(err, fallback) });
    }
  }, [empty, fallback, lookup, studentId]);

  useEffect(() => {
    void load();
    return () => {
      reqIdRef.current += 1;
    };
  }, [load]);

  const updateReady = useCallback(
    (updater: (current: T) => T) => {
      setLoaded((prior) =>
        prior.studentId === studentId && prior.state.status === 'ready'
          ? { studentId, state: { status: 'ready', data: updater(prior.state.data) } }
          : prior,
      );
    },
    [studentId],
  );

  const state: SectionState<T> = loaded.studentId === studentId ? loaded.state : { status: 'loading' };
  return { state, updateReady, retry: () => void load() };
}

function useStudentMutation(studentId: string) {
  const sessionRef = useRef<{ studentId: string; inFlight: boolean } | null>(null);
  const [saving, setSaving] = useState(false);

  useLayoutEffect(() => {
    sessionRef.current = { studentId, inFlight: false };
    setSaving(false);
    return () => {
      sessionRef.current = null;
    };
  }, [studentId]);

  async function run<T>(write: (isCurrent: () => boolean) => Promise<T>): Promise<T | undefined> {
    const session = sessionRef.current;
    if (!session || session.studentId !== studentId || session.inFlight) return;
    const isCurrent = () => sessionRef.current === session;
    session.inFlight = true;
    setSaving(true);
    try {
      return await write(isCurrent);
    } finally {
      session.inFlight = false;
      if (isCurrent()) setSaving(false);
    }
  }
  return { saving, run };
}

function useKeyedStudentMutation(studentId: string) {
  const sessionRef = useRef<{ studentId: string; inFlight: Set<string> } | null>(null);
  const [inFlightKeys, setInFlightKeys] = useState<ReadonlySet<string>>(() => new Set());

  useLayoutEffect(() => {
    sessionRef.current = { studentId, inFlight: new Set() };
    setInFlightKeys(new Set());
    return () => {
      sessionRef.current = null;
    };
  }, [studentId]);

  async function run<T>(key: string, write: (isCurrent: () => boolean) => Promise<T>): Promise<T | undefined> {
    const session = sessionRef.current;
    if (!session || session.studentId !== studentId || session.inFlight.has(key)) return;
    const isCurrent = () => sessionRef.current === session;
    session.inFlight.add(key);
    setInFlightKeys(new Set(session.inFlight));
    try {
      return await write(isCurrent);
    } finally {
      session.inFlight.delete(key);
      if (isCurrent()) setInFlightKeys(new Set(session.inFlight));
    }
  }

  return { inFlightKeys, run };
}

export function useStudentExternalNotifications(studentId: string): UseStudentExternalNotificationsResult {
  const {
    state: links,
    updateReady: updateLinks,
    retry: retryLinks,
  } = useStudentSettingsSection(
    studentId,
    externalNotificationClient.listStudentTeacherLinks,
    EMPTY_LINKS,
    'Could not load private Zalo connections.',
  );
  const {
    state: preferences,
    updateReady: updatePreferences,
    retry: retryPreferences,
  } = useStudentSettingsSection(
    studentId,
    externalNotificationClient.getStudentPreferenceResult,
    null,
    'Could not load personal notification preferences.',
  );
  const disconnectMutation = useKeyedStudentMutation(studentId);
  const preferenceMutation = useStudentMutation(studentId);
  const preference = preferences.status === 'ready' ? preferences.data : null;

  const markTeacherLinked = useCallback(
    (teacherId: string, connection: StudentPrivateConnection) => {
      updateLinks((current) => {
        const hasBotMatch = Boolean(
          connection.teacherBotConnectionId &&
            current.some((row) => row.teacherBotConnectionId === connection.teacherBotConnectionId),
        );
        return current.map((row) => {
          const isTarget = hasBotMatch
            ? row.teacherBotConnectionId === connection.teacherBotConnectionId
            : row.teacherId === teacherId && row.currentlyEnrolled;
          return isTarget
            ? {
                ...row,
                status: connection.status,
                teacherBotConnectionId: connection.teacherBotConnectionId ?? row.teacherBotConnectionId,
                destinationRevision: connection.destinationRevision ?? row.destinationRevision,
                confirmedByStudentAt: connection.confirmedByStudentAt ?? Date.now(),
                updatedAt: Date.now(),
              }
            : row;
        });
      });
    },
    [updateLinks],
  );

  async function disconnectTeacherLink(teacherBotConnectionId: string, teacherLabel?: string): Promise<boolean> {
    if (links.status !== 'ready' || !teacherBotConnectionId) return false;
    const fallback = 'Could not disconnect your private Zalo connection.';
    return (
      (await disconnectMutation.run(teacherBotConnectionId, async (isCurrent) => {
        try {
          const res = await externalNotificationClient.disconnectConnection({
            targetKind: 'student',
            studentId,
            teacherBotConnectionId,
            status: 'revoked',
          });
          if (!isCurrent()) return false;
          if (!res.ok) {
            toast.error(res.error || fallback);
            return false;
          }
          const nextStatus = res.connection?.status ?? 'revoked';
          updateLinks((current) =>
            current.map((row) =>
              row.teacherBotConnectionId === teacherBotConnectionId
                ? {
                    ...row,
                    status: nextStatus,
                    confirmedByStudentAt: undefined,
                    updatedAt: Date.now(),
                  }
                : row,
            ),
          );
          toast.success(
            teacherLabel
              ? `Disconnected private Zalo notifications for ${teacherLabel}.`
              : 'Disconnected private Zalo notification connection.',
          );
          return true;
        } catch (err) {
          if (isCurrent()) toast.error(errorMessage(err, fallback));
          return false;
        }
      })) ?? false
    );
  }

  async function savePreferences(next: StudentPrefsFormState): Promise<boolean> {
    if (preferences.status !== 'ready') return false;
    const fallback = 'Could not save notification preferences.';
    return (
      (await preferenceMutation.run(async (isCurrent) => {
        try {
          const now = Date.now();
          const payload: StudentNotificationPreferences = {
            zaloOptOut: next.zaloOptOut,
            emailOptOut: next.emailOptOut,
            ...(next.muted
              ? {
                  mutedUntil: isStudentMuted(preference ?? undefined, now)
                    ? preference?.mutedUntil
                    : now + TEN_YEARS_MS,
                }
              : {}),
          };
          const res = await externalNotificationClient.saveStudentPreference(payload, studentId);
          if (!isCurrent()) return false;
          if (!res.ok) {
            toast.error(res.error || fallback);
            return false;
          }
          updatePreferences(() => res.preference);
          toast.success('Saved your external notification preferences.');
          return true;
        } catch (err) {
          if (isCurrent()) toast.error(errorMessage(err, fallback));
          return false;
        }
      })) ?? false
    );
  }

  return {
    links,
    preferences,
    prefs: toPrefsFormState(preference),
    disconnectingBotIds: disconnectMutation.inFlightKeys,
    savingPrefs: preferenceMutation.saving,
    retryLinks,
    retryPreferences,
    markTeacherLinked,
    disconnectTeacherLink,
    savePreferences,
  };
}
