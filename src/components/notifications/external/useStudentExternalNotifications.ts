import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  externalNotificationClient,
  isStudentMuted,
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
  readonly loading: boolean;
  readonly loadError: string | null;
  readonly accessDenied: boolean;
  readonly connection: StudentPrivateConnection | null;
  readonly prefs: StudentPrefsFormState;
  readonly savingConnection: boolean;
  readonly savingPrefs: boolean;
  readonly reload: () => void;
  readonly confirmConnection: (
    destinationId: string,
  ) => Promise<{ ok: boolean; error?: string; code?: string }>;
  readonly revokeConnection: () => Promise<boolean>;
  readonly savePreferences: (next: StudentPrefsFormState) => Promise<boolean>;
}

function toPrefsFormState(pref: StudentNotificationPreferences | null): StudentPrefsFormState {
  return {
    zaloOptOut: Boolean(pref?.zaloOptOut),
    emailOptOut: Boolean(pref?.emailOptOut),
    muted: isStudentMuted(pref ?? undefined, Date.now()),
  };
}

type StudentSettings =
  | { status: 'loading' }
  | { status: 'denied' | 'error'; error: string }
  | {
      status: 'ready';
      connection: StudentPrivateConnection | null;
      preference: StudentNotificationPreferences | null;
    };

function useStudentSettings(studentId: string) {
  const [loaded, setLoaded] = useState<{ studentId: string; settings: StudentSettings }>({
    studentId, settings: { status: 'loading' },
  });
  const reqIdRef = useRef(0);

  const load = useCallback(async () => {
    const reqId = ++reqIdRef.current;
    const apply = (settings: StudentSettings) => {
      if (reqId === reqIdRef.current) setLoaded({ studentId, settings });
    };
    apply({ status: 'loading' });

    try {
      const [connection, preference] = await Promise.all([
        externalNotificationClient.getConnectionResult('student', studentId),
        externalNotificationClient.getStudentPreferenceResult(studentId),
      ]);
      for (const result of [connection, preference]) {
        if (result.status !== 'ok' && result.status !== 'empty') {
          apply({ status: result.status === 'denied' ? 'denied' : 'error', error: result.error });
          return;
        }
      }
      apply({
        status: 'ready',
        connection: connection.status === 'ok' ? connection.data as StudentPrivateConnection : null,
        preference: preference.status === 'ok' ? preference.data : null,
      });
    } catch (err) {
      apply({ status: 'error', error: errorMessage(err, 'Could not load external notification settings.') });
    }
  }, [studentId]);

  useEffect(() => {
    void load();
    return () => {
      reqIdRef.current += 1;
    };
  }, [load]);

  const update = (patch: Partial<Extract<StudentSettings, { status: 'ready' }>>) => {
    setLoaded((prior) => prior.studentId === studentId && prior.settings.status === 'ready'
      ? { studentId, settings: { ...prior.settings, ...patch } }
      : prior);
  };
  const settings: StudentSettings = loaded.studentId === studentId ? loaded.settings : { status: 'loading' };
  return { settings, update, reload: () => void load() };
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function useStudentMutation(studentId: string) {
  const sessionRef = useRef<{ studentId: string; inFlight: boolean } | null>(null);
  const [saving, setSaving] = useState(false);

  useLayoutEffect(() => {
    sessionRef.current = { studentId, inFlight: false };
    setSaving(false);
    return () => { sessionRef.current = null; };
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

export function useStudentExternalNotifications(studentId: string): UseStudentExternalNotificationsResult {
  const { settings, update, reload } = useStudentSettings(studentId);
  const connectionMutation = useStudentMutation(studentId);
  const preferenceMutation = useStudentMutation(studentId);
  const preference = settings.status === 'ready' ? settings.preference : null;

  async function changeConnection(destinationId?: string) {
    if (settings.status !== 'ready') return { ok: false };
    const confirming = destinationId !== undefined;
    const fallback = confirming
      ? 'Could not confirm your private Zalo connection.'
      : 'Could not disconnect your private Zalo connection.';
    return (await connectionMutation.run(async (isCurrent) => {
      try {
        const res = await externalNotificationClient.upsertConnection({
          targetKind: 'student',
          studentId,
          ...(confirming
            ? { status: 'verified', destinationId: destinationId.trim(), confirmedByStudentAt: Date.now() }
            : { status: 'revoked' }),
        });
        if (!isCurrent()) return { ok: false };
        if (!res.ok) {
          const error = res.error || fallback;
          toast.error(error);
          return { ok: false, error, code: res.code };
        }
        update({ connection: res.connection as StudentPrivateConnection });
        toast.success(confirming
          ? 'Confirmed your private Zalo notification connection.'
          : 'Disconnected your private Zalo notification connection.');
        return { ok: true };
      } catch (err) {
        const error = errorMessage(err, fallback);
        if (isCurrent()) toast.error(error);
        return { ok: false, error };
      }
    })) ?? { ok: false };
  }

  async function savePreferences(next: StudentPrefsFormState) {
    if (settings.status !== 'ready') return false;
    const fallback = 'Could not save notification preferences.';
    return (await preferenceMutation.run(async (isCurrent) => {
      try {
        const now = Date.now();
        const payload: StudentNotificationPreferences = {
          zaloOptOut: next.zaloOptOut,
          emailOptOut: next.emailOptOut,
          ...(next.muted ? { mutedUntil: isStudentMuted(preference ?? undefined, now)
            ? preference?.mutedUntil
            : now + TEN_YEARS_MS } : {}),
        };
        const res = await externalNotificationClient.saveStudentPreference(payload, studentId);
        if (!isCurrent()) return false;
        if (!res.ok) {
          toast.error(res.error || fallback);
          return false;
        }
        update({ preference: res.preference });
        toast.success('Saved your external notification preferences.');
        return true;
      } catch (err) {
        if (isCurrent()) toast.error(errorMessage(err, fallback));
        return false;
      }
    })) ?? false;
  }

  return {
    loading: settings.status === 'loading',
    loadError: 'error' in settings ? settings.error : null,
    accessDenied: settings.status === 'denied',
    connection: settings.status === 'ready' ? settings.connection : null,
    prefs: toPrefsFormState(preference),
    savingConnection: connectionMutation.saving,
    savingPrefs: preferenceMutation.saving,
    reload,
    confirmConnection: changeConnection,
    revokeConnection: async () => (await changeConnection()).ok,
    savePreferences,
  };
}
