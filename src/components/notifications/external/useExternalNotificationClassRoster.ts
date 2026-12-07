import { useEffect, useState } from 'react';
import { externalNotificationClient } from '@/services/externalNotifications';

export function useExternalNotificationClassRoster(classId: string | undefined, teacherId?: string) {
  const enabled = externalNotificationClient.isEnabled();
  const [roster, setRoster] = useState<{ key: string; studentIds: string[] } | null>(null);
  const key = enabled && classId && teacherId ? `${teacherId}:${classId}` : null;

  useEffect(() => {
    if (!key || !classId) return;
    let cancelled = false;
    void import('@/services/classManager').then(({ getClass }) => cancelled ? null : getClass(classId)).then((record) => {
      if (cancelled || !record?.students) return;
      const studentIds = Object.entries(record.students)
        .filter(([, student]) => !student.status || student.status === 'active')
        .map(([id, student]) => student.uid || id);
      setRoster({ key, studentIds: [...new Set(studentIds)] });
    }).catch(() => {
      // The Worker resolves the authoritative roster even if the browser cannot read it.
    });
    return () => { cancelled = true; };
  }, [key, classId]);

  return roster?.key === key ? roster.studentIds : undefined;
}
