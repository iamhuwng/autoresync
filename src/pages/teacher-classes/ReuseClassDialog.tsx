import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  IconAlertCircle,
  IconAlertTriangle,
  IconArrowRight,
  IconCheck,
  IconLoader2,
  IconRefresh,
} from '@tabler/icons-react';
import { NativeDialog, setNativeDialogAutofocus } from '../../components/assignment/NativeDialog';
import { classManager } from '../../services/classManager';
import { getLinkedCourses, linkCourseToClass } from '../../services/enrollmentManager';
import { getCourse } from '../../services/courseManager';
import { externalNotificationClient } from '../../services/externalNotifications';
import { isTeacherScheduleWorkerConfigured } from '../../services/teacherSchedule.service';
import {
  checkClassStudentConflicts,
  createClassWithSchedule,
  createOperationId,
  getClassScheduleDetail,
  isClassScheduleWorkerError,
  type StudentConflictItem,
} from '../../services/classScheduleAttendance.service';
import { addVietnamDays, vietnamDateKeyFromMs } from '../../services/teacherSchedule.domain';
import { toast } from '../../components/modern/ToastNotification';
import type { ClassScheduleSlot, ClassSession } from '../../types/class.types';
import {
  ClassScheduleSlotEditor,
  createDefaultScheduleSlot,
  createDefaultTermEditorState,
  resolveTermPreview,
  type ClassTermEditorState,
} from './ClassScheduleSlotEditor';
import '../../components/teacher-ui/TeacherConfirmDialog.css';

interface ReuseStudentCandidate {
  readonly key: string;
  readonly uid: string | null;
  readonly name: string;
  readonly email?: string;
  readonly isGuest: boolean;
}

interface ReuseCourseCandidate {
  readonly linkId: string;
  readonly originalCourseId: string;
  readonly name: string;
  readonly expiresAt: number;
}

type ReuseItemStatus =
  | 'pending'
  | 'running'
  | 'done'
  | 'skipped_deleted_course'
  | 'skipped_guest'
  | 'failed';

interface ReuseCourseProgress {
  readonly originalCourseId: string;
  readonly name: string;
  readonly expiresAt: number;
  readonly status: ReuseItemStatus;
  readonly detail?: string;
}

interface ReuseStudentProgress {
  readonly key: string;
  readonly uid: string | null;
  readonly name: string;
  readonly email?: string;
  readonly status: ReuseItemStatus;
  readonly detail?: string;
}

interface PersistedReuseSession {
  readonly sourceClassId: string;
  readonly newClassId: string;
  readonly newClassCode: string;
  readonly newClassName: string;
  readonly newTermEndAtMs: number | null;
  readonly courses: ReuseCourseProgress[];
  readonly students: ReuseStudentProgress[];
  readonly conflicts: StudentConflictItem[];
}

export interface ReuseClassDialogProps {
  readonly open: boolean;
  readonly sourceClassId: string | null;
  readonly userId?: string;
  readonly onClose: () => void;
  readonly onCompleted: (created: { classId: string; classCode: string }) => void;
  readonly onOpenClassSchedule: (classId: string) => void;
  readonly onOpenClass: (classId: string) => void;
}

function storageKeyForSource(sourceClassId: string): string {
  return `luyentap:reuse-class:${sourceClassId}`;
}

function readPersistedReuse(sourceClassId: string): PersistedReuseSession | null {
  try {
    const raw = window.sessionStorage.getItem(storageKeyForSource(sourceClassId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedReuseSession>;
    if (
      !parsed
      || typeof parsed !== 'object'
      || parsed.sourceClassId !== sourceClassId
      || typeof parsed.newClassId !== 'string'
      || !parsed.newClassId
      || typeof parsed.newClassCode !== 'string'
    ) {
      return null;
    }
    return {
      sourceClassId,
      newClassId: parsed.newClassId,
      newClassCode: parsed.newClassCode,
      newClassName: typeof parsed.newClassName === 'string' ? parsed.newClassName : parsed.newClassCode,
      newTermEndAtMs: typeof parsed.newTermEndAtMs === 'number' ? parsed.newTermEndAtMs : null,
      courses: Array.isArray(parsed.courses) ? parsed.courses : [],
      students: Array.isArray(parsed.students) ? parsed.students : [],
      conflicts: Array.isArray(parsed.conflicts) ? parsed.conflicts : [],
    };
  } catch {
    return null;
  }
}

function writePersistedReuse(session: PersistedReuseSession): void {
  try {
    window.sessionStorage.setItem(
      storageKeyForSource(session.sourceClassId),
      JSON.stringify(session),
    );
  } catch {
    // sessionStorage may be unavailable in restricted contexts
  }
}

function clearPersistedReuse(sourceClassId: string): void {
  try {
    window.sessionStorage.removeItem(storageKeyForSource(sourceClassId));
  } catch {
    // ignore
  }
}

function isPermanentMissingCourseError(message?: string): boolean {
  return Boolean(message && /original course not found/i.test(message));
}

function isAlreadyEnrolledError(message?: string): boolean {
  return Boolean(message && /already enrolled/i.test(message));
}

export const ReuseClassDialog: React.FC<ReuseClassDialogProps> = ({
  open,
  sourceClassId,
  userId,
  onClose,
  onCompleted,
  onOpenClassSchedule,
  onOpenClass,
}) => {
  const formId = useId();
  const nameId = useId();
  const alertRef = useRef<HTMLDivElement | null>(null);
  const operationIdRef = useRef<string>(createOperationId('reuse'));

  const workerConfigured = isTeacherScheduleWorkerConfigured();

  const [phase, setPhase] = useState<'configure' | 'progress'>('configure');
  const [loadingSource, setLoadingSource] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [sourceClass, setSourceClass] = useState<ClassSession | null>(null);
  const [sourceHasZaloLink, setSourceHasZaloLink] = useState(false);

  const [className, setClassName] = useState('');
  const [studentCandidates, setStudentCandidates] = useState<ReuseStudentCandidate[]>([]);
  const [selectedStudentKeys, setSelectedStudentKeys] = useState<string[]>([]);
  const [courseCandidates, setCourseCandidates] = useState<ReuseCourseCandidate[]>([]);
  const [selectedCourseIds, setSelectedCourseIds] = useState<string[]>([]);

  const [slots, setSlots] = useState<ClassScheduleSlot[]>(() => [createDefaultScheduleSlot(1)]);
  const [termState, setTermState] = useState<ClassTermEditorState>(() =>
    createDefaultTermEditorState(),
  );

  const [formError, setFormError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  // Phase 2 state
  const [createdClassId, setCreatedClassId] = useState<string | null>(null);
  const [createdClassCode, setCreatedClassCode] = useState<string | null>(null);
  const [createdTermEndAtMs, setCreatedTermEndAtMs] = useState<number | null>(null);
  const [courseProgress, setCourseProgress] = useState<ReuseCourseProgress[]>([]);
  const [studentProgress, setStudentProgress] = useState<ReuseStudentProgress[]>([]);
  const [conflicts, setConflicts] = useState<StudentConflictItem[]>([]);
  const [conflictCheckError, setConflictCheckError] = useState<string | null>(null);

  const loadSourceData = useCallback(async () => {
    if (!open || !sourceClassId) return;
    setLoadingSource(true);
    setSourceError(null);
    setFormError(null);
    setConflictCheckError(null);
    operationIdRef.current = createOperationId('reuse');

    // Check for an unfinished persisted reuse session first
    const persisted = readPersistedReuse(sourceClassId);
    const hasPendingOrFailed = persisted
      ? persisted.courses.some((c) => c.status === 'failed' || c.status === 'pending')
        || persisted.students.some((s) => s.status === 'failed' || s.status === 'pending')
      : false;

    if (persisted && hasPendingOrFailed) {
      setClassName(persisted.newClassName);
      setCreatedClassId(persisted.newClassId);
      setCreatedClassCode(persisted.newClassCode);
      setCreatedTermEndAtMs(persisted.newTermEndAtMs);
      setCourseProgress(persisted.courses);
      setStudentProgress(persisted.students);
      setConflicts(persisted.conflicts);
      setPhase('progress');
      setLoadingSource(false);
      return;
    }

    setPhase('configure');
    setCreatedClassId(null);
    setCreatedClassCode(null);
    setCreatedTermEndAtMs(null);
    setCourseProgress([]);
    setStudentProgress([]);
    setConflicts([]);

    try {
      const [cls, rawLinks, detailResult, zaloStatus] = await Promise.all([
        classManager.getClass(sourceClassId),
        getLinkedCourses(sourceClassId),
        workerConfigured
          ? getClassScheduleDetail(sourceClassId).catch(() => null)
          : Promise.resolve(null),
        externalNotificationClient.isEnabled()
          ? externalNotificationClient.checkConnection('class', sourceClassId).catch(() => 'unlinked')
          : Promise.resolve('unlinked'),
      ]);

      if (!cls) {
        setSourceError('Could not load the source class.');
        setLoadingSource(false);
        return;
      }

      setSourceClass(cls);
      setClassName(`${cls.name} (Next Term)`);
      setSourceHasZaloLink(zaloStatus === 'connected');

      // Build student candidates (exclude removed & pending_approval)
      const students: ReuseStudentCandidate[] = Object.entries(cls.students ?? {})
        .filter(([, student]) => student && student.status !== 'removed' && student.status !== 'pending_approval')
        .map(([key, student]) => {
          const uid = typeof student.uid === 'string' && student.uid.trim() ? student.uid.trim() : null;
          return {
            key,
            uid,
            name: student.name || student.email || key,
            email: student.email,
            isGuest: !uid,
          };
        })
        .sort((a, b) => Number(a.isGuest) - Number(b.isGuest) || a.name.localeCompare(b.name));

      setStudentCandidates(students);
      setSelectedStudentKeys(students.filter((s) => !s.isGuest).map((s) => s.key));

      // Deduplicate source course links by originalCourseId
      const seenOriginalIds = new Set<string>();
      const uniqueLinks = rawLinks.filter((link) => {
        if (!link.originalCourseId || seenOriginalIds.has(link.originalCourseId)) return false;
        seenOriginalIds.add(link.originalCourseId);
        return true;
      });

      const resolvedCourses: ReuseCourseCandidate[] = await Promise.all(
        uniqueLinks.map(async (link) => {
          const course = (await getCourse(link.originalCourseId).catch(() => null))
            ?? (await getCourse(link.courseId).catch(() => null));
          const displayName = course?.originalName || course?.name || link.originalCourseId;
          return {
            linkId: link.id,
            originalCourseId: link.originalCourseId,
            name: displayName,
            expiresAt: typeof link.expiresAt === 'number' && Number.isFinite(link.expiresAt) ? link.expiresAt : 0,
          };
        }),
      );
      setCourseCandidates(resolvedCourses);
      setSelectedCourseIds(resolvedCourses.map((c) => c.originalCourseId));

      // Prefill slots & term window
      const sourceSlots = detailResult?.slots?.length
        ? detailResult.slots
        : [createDefaultScheduleSlot(1)];
      setSlots(sourceSlots);

      const todayKey = vietnamDateKeyFromMs(Date.now());
      const nextTermStart =
        cls.term?.endDate && addVietnamDays(cls.term.endDate, 1) > todayKey
          ? addVietnamDays(cls.term.endDate, 1)
          : todayKey;
      setTermState({
        ...createDefaultTermEditorState(),
        startDate: nextTermStart,
        presetKind: '3_months',
      });
    } catch (err) {
      console.error('Error loading class for reuse:', err);
      setSourceError('Could not load source class details.');
    } finally {
      setLoadingSource(false);
    }
  }, [open, sourceClassId, workerConfigured]);

  useEffect(() => {
    void loadSourceData();
  }, [loadSourceData]);

  const registeredCount = useMemo(
    () => studentCandidates.filter((s) => !s.isGuest).length,
    [studentCandidates],
  );
  const guestStudents = useMemo(
    () => studentCandidates.filter((s) => s.isGuest),
    [studentCandidates],
  );

  const retryableCount = useMemo(() => {
    const failedCourses = courseProgress.filter(
      (c) => c.status === 'failed' || c.status === 'pending',
    ).length;
    const failedStudents = studentProgress.filter(
      (s) => s.status === 'failed' || s.status === 'pending',
    ).length;
    return failedCourses + failedStudents;
  }, [courseProgress, studentProgress]);

  const executeCopySteps = useCallback(
    async (params: {
      sourceId: string;
      targetClassId: string;
      targetClassCode: string;
      targetClassName: string;
      termEndAtMs: number | null;
      initialCourses: ReuseCourseProgress[];
      initialStudents: ReuseStudentProgress[];
      reconstructFromServer: boolean;
    }) => {
      setRunning(true);
      setConflictCheckError(null);

      let coursesState = [...params.initialCourses];
      let studentsState = [...params.initialStudents];
      let latestConflicts: StudentConflictItem[] = [];

      const persistNow = () => {
        writePersistedReuse({
          sourceClassId: params.sourceId,
          newClassId: params.targetClassId,
          newClassCode: params.targetClassCode,
          newClassName: params.targetClassName,
          newTermEndAtMs: params.termEndAtMs,
          courses: coursesState,
          students: studentsState,
          conflicts: latestConflicts,
        });
      };

      try {
        // On retry, reconstruct already-linked courses & already-enrolled students from server
        const alreadyLinkedCourseIds = new Set<string>();
        const alreadyEnrolledUids = new Set<string>();

        if (params.reconstructFromServer) {
          if (workerConfigured) {
            const detail = await getClassScheduleDetail(params.targetClassId).catch(() => null);
            if (detail) {
              for (const origId of detail.linkedOriginalCourseIds) {
                alreadyLinkedCourseIds.add(origId);
              }
              for (const uid of detail.enrolledStudentUids) {
                alreadyEnrolledUids.add(uid);
              }
            }
          } else {
            const [links, cls] = await Promise.all([
              getLinkedCourses(params.targetClassId).catch(() => []),
              classManager.getClass(params.targetClassId).catch(() => null),
            ]);
            for (const link of links) {
              if (link.originalCourseId) alreadyLinkedCourseIds.add(link.originalCourseId);
            }
            for (const [key, student] of Object.entries(cls?.students ?? {})) {
              if (student && student.status !== 'removed') {
                alreadyEnrolledUids.add(student.uid || key);
              }
            }
          }
        }

        // Step 2: Link courses sequentially (retry ONLY pending/failed, skip permanent skipped_deleted_course)
        for (let i = 0; i < coursesState.length; i += 1) {
          const item = coursesState[i];
          if (item.status !== 'pending' && item.status !== 'failed') continue;

          if (alreadyLinkedCourseIds.has(item.originalCourseId)) {
            coursesState = coursesState.map((c, idx) =>
              idx === i ? { ...c, status: 'done', detail: 'Linked' } : c,
            );
            setCourseProgress(coursesState);
            persistNow();
            continue;
          }

          coursesState = coursesState.map((c, idx) =>
            idx === i ? { ...c, status: 'running', detail: 'Linking...' } : c,
          );
          setCourseProgress(coursesState);

          const durationArg =
            item.expiresAt === 0
              ? null
              : params.termEndAtMs
                ? { expiresAtMs: params.termEndAtMs }
                : undefined;

          const res = await linkCourseToClass(
            params.targetClassId,
            item.originalCourseId,
            durationArg,
            true,
          );

          if (res.success) {
            alreadyLinkedCourseIds.add(item.originalCourseId);
            coursesState = coursesState.map((c, idx) =>
              idx === i ? { ...c, status: 'done', detail: 'Linked' } : c,
            );
          } else if (isPermanentMissingCourseError(res.error)) {
            coursesState = coursesState.map((c, idx) =>
              idx === i
                ? {
                    ...c,
                    status: 'skipped_deleted_course',
                    detail: 'Skipped — original course deleted',
                  }
                : c,
            );
          } else {
            coursesState = coursesState.map((c, idx) =>
              idx === i
                ? { ...c, status: 'failed', detail: res.error || 'Could not link course' }
                : c,
            );
          }
          setCourseProgress(coursesState);
          persistNow();
        }

        // Step 3: Enroll selected registered students sequentially (honors RTDB +1 seat CAS)
        for (let i = 0; i < studentsState.length; i += 1) {
          const item = studentsState[i];
          if (item.status !== 'pending' && item.status !== 'failed') continue;

          if (!item.uid) {
            studentsState = studentsState.map((s, idx) =>
              idx === i ? { ...s, status: 'skipped_guest', detail: 'Guest — not copied' } : s,
            );
            setStudentProgress(studentsState);
            persistNow();
            continue;
          }

          if (alreadyEnrolledUids.has(item.uid)) {
            studentsState = studentsState.map((s, idx) =>
              idx === i ? { ...s, status: 'done', detail: 'Enrolled' } : s,
            );
            setStudentProgress(studentsState);
            persistNow();
            continue;
          }

          studentsState = studentsState.map((s, idx) =>
            idx === i ? { ...s, status: 'running', detail: 'Enrolling...' } : s,
          );
          setStudentProgress(studentsState);

          const res = await classManager.enrollStudent(
            params.targetClassCode,
            item.uid,
            item.name,
            item.email,
            { approvalMode: 'active' },
          );

          if (res.success || isAlreadyEnrolledError(res.error)) {
            alreadyEnrolledUids.add(item.uid);
            studentsState = studentsState.map((s, idx) =>
              idx === i ? { ...s, status: 'done', detail: 'Enrolled' } : s,
            );
          } else {
            studentsState = studentsState.map((s, idx) =>
              idx === i
                ? { ...s, status: 'failed', detail: res.error || 'Could not enroll student' }
                : s,
            );
          }
          setStudentProgress(studentsState);
          persistNow();
        }

        // Step 4: Non-blocking student conflict check (Worker configured only)
        if (workerConfigured) {
          try {
            const checkRes = await checkClassStudentConflicts(params.targetClassId);
            latestConflicts = checkRes.conflicts ?? [];
            setConflicts(latestConflicts);
          } catch (err) {
            setConflictCheckError(
              err instanceof Error && err.message
                ? err.message
                : 'Could not verify student timetable conflicts.',
            );
          }
        }

        const remainingTransient =
          coursesState.filter((c) => c.status === 'failed' || c.status === 'pending').length
          + studentsState.filter((s) => s.status === 'failed' || s.status === 'pending').length;

        if (remainingTransient === 0) {
          clearPersistedReuse(params.sourceId);
          toast.success(
            `Created next-term class "${params.targetClassName}" (${params.targetClassCode}).`,
          );
        } else {
          persistNow();
          toast.warning(
            `Created "${params.targetClassName}" with ${remainingTransient} item(s) still needing retry.`,
          );
        }

        onCompleted({ classId: params.targetClassId, classCode: params.targetClassCode });
      } finally {
        setRunning(false);
      }
    },
    [onCompleted, workerConfigured],
  );

  const handleStartReuse = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!sourceClass || !sourceClassId) return;
    setFormError(null);

    const trimmedName = className.trim();
    if (trimmedName.length < 3) {
      setFormError('Class name must be at least 3 characters.');
      requestAnimationFrame(() => alertRef.current?.scrollIntoView({ block: 'nearest' }));
      return;
    }

    const selectedStudents = studentCandidates.filter(
      (s) => !s.isGuest && selectedStudentKeys.includes(s.key),
    );
    const selectedCourses = courseCandidates.filter((c) =>
      selectedCourseIds.includes(c.originalCourseId),
    );
    const effectiveMaxStudents = Math.max(
      sourceClass.settings?.maxStudents ?? 50,
      selectedStudents.length,
    );

    let newClassId = '';
    let newClassCode = '';
    let newTermEndAtMs: number | null = null;

    if (workerConfigured) {
      const preview = resolveTermPreview(termState, slots, {
        requireFutureOrTodayStart: true,
      });
      if (!preview.ok) {
        setFormError(preview.message);
        requestAnimationFrame(() => alertRef.current?.scrollIntoView({ block: 'nearest' }));
        return;
      }

      setRunning(true);
      try {
        const created = await createClassWithSchedule({
          operationId: operationIdRef.current,
          name: trimmedName,
          description: sourceClass.description,
          term: {
            startDate: preview.term.startDate,
            endDate: preview.term.endDate,
            plannedSessionCount: preview.term.plannedSessionCount,
          },
          schedule: {
            slots,
            timezone: 'Asia/Ho_Chi_Minh',
          },
          settings: {
            maxStudents: effectiveMaxStudents,
            allowLateJoin: sourceClass.settings?.allowLateJoin ?? true,
            requireEmail: sourceClass.settings?.requireEmail ?? false,
          },
          reusedFromClassId: sourceClass.id,
          notifyStudents: false,
        });
        newClassId = created.classId;
        newClassCode = created.classCode;
        newTermEndAtMs = created.term.endAtMs;
      } catch (err) {
        if (isClassScheduleWorkerError(err) && err.status === 409) {
          operationIdRef.current = createOperationId('reuse');
        }
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Could not create the next-term class.';
        setFormError(message);
        toast.error(message);
        setRunning(false);
        requestAnimationFrame(() => alertRef.current?.scrollIntoView({ block: 'nearest' }));
        return;
      }
    } else {
      if (!userId) {
        setFormError('Teacher authentication is required.');
        return;
      }
      setRunning(true);
      try {
        const created = await classManager.createClass(
          {
            name: trimmedName,
            description: sourceClass.description,
            settings: {
              maxStudents: effectiveMaxStudents,
              allowLateJoin: sourceClass.settings?.allowLateJoin ?? true,
              requireEmail: sourceClass.settings?.requireEmail ?? false,
            },
          },
          userId,
        );
        if (!created.success || !created.classId || !created.classCode) {
          const message = created.error || 'Could not create the next-term class.';
          setFormError(message);
          toast.error(message);
          setRunning(false);
          return;
        }
        newClassId = created.classId;
        newClassCode = created.classCode;
      } catch (err) {
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Could not create the next-term class.';
        setFormError(message);
        toast.error(message);
        setRunning(false);
        return;
      }
    }

    const initialCourses: ReuseCourseProgress[] = selectedCourses.map((c) => ({
      originalCourseId: c.originalCourseId,
      name: c.name,
      expiresAt: c.expiresAt,
      status: 'pending',
    }));

    const initialStudents: ReuseStudentProgress[] = [
      ...selectedStudents.map<ReuseStudentProgress>((s) => ({
        key: s.key,
        uid: s.uid,
        name: s.name,
        email: s.email,
        status: 'pending',
      })),
      ...guestStudents.map<ReuseStudentProgress>((g) => ({
        key: g.key,
        uid: null,
        name: g.name,
        email: g.email,
        status: 'skipped_guest',
        detail: 'Guest — not copied',
      })),
    ];

    setCreatedClassId(newClassId);
    setCreatedClassCode(newClassCode);
    setCreatedTermEndAtMs(newTermEndAtMs);
    setCourseProgress(initialCourses);
    setStudentProgress(initialStudents);
    setConflicts([]);
    setPhase('progress');

    writePersistedReuse({
      sourceClassId,
      newClassId,
      newClassCode,
      newClassName: trimmedName,
      newTermEndAtMs,
      courses: initialCourses,
      students: initialStudents,
      conflicts: [],
    });

    await executeCopySteps({
      sourceId: sourceClassId,
      targetClassId: newClassId,
      targetClassCode: newClassCode,
      targetClassName: trimmedName,
      termEndAtMs: newTermEndAtMs,
      initialCourses,
      initialStudents,
      reconstructFromServer: false,
    });
  };

  const handleRetryRemaining = async () => {
    if (!sourceClassId || !createdClassId || !createdClassCode) return;
    await executeCopySteps({
      sourceId: sourceClassId,
      targetClassId: createdClassId,
      targetClassCode: createdClassCode,
      targetClassName: className || createdClassCode,
      termEndAtMs: createdTermEndAtMs,
      initialCourses: courseProgress,
      initialStudents: studentProgress,
      reconstructFromServer: true,
    });
  };

  const handleClose = useCallback(() => {
    if (running) return;
    onClose();
  }, [onClose, running]);

  const toggleStudent = (key: string) => {
    setSelectedStudentKeys((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
    );
  };

  const toggleCourse = (originalCourseId: string) => {
    setSelectedCourseIds((prev) =>
      prev.includes(originalCourseId)
        ? prev.filter((item) => item !== originalCourseId)
        : [...prev, originalCourseId],
    );
  };

  const renderStatusBadge = (status: ReuseItemStatus, detail?: string) => {
    switch (status) {
      case 'done':
        return (
          <span className="tc-reuse-status is-done">
            <IconCheck size={13} stroke={2.2} aria-hidden="true" />
            <span>{detail || 'Done'}</span>
          </span>
        );
      case 'running':
        return (
          <span className="tc-reuse-status is-running">
            <IconLoader2 size={13} stroke={2} className="tc-spin" aria-hidden="true" />
            <span>{detail || 'Working...'}</span>
          </span>
        );
      case 'skipped_deleted_course':
      case 'skipped_guest':
        return (
          <span className="tc-reuse-status is-skipped">
            <span>{detail || 'Skipped'}</span>
          </span>
        );
      case 'failed':
        return (
          <span className="tc-reuse-status is-failed">
            <IconAlertCircle size={13} stroke={2} aria-hidden="true" />
            <span>{detail || 'Failed'}</span>
          </span>
        );
      case 'pending':
      default:
        return <span className="tc-reuse-status is-pending">Queued</span>;
    }
  };

  return (
    <NativeDialog
      opened={open}
      onClose={handleClose}
      title={phase === 'configure' ? 'Reuse for Next Term' : 'Creating Next-Term Class'}
      subtitle={
        phase === 'configure' && sourceClass
          ? `From ${sourceClass.name} (${sourceClass.classCode})`
          : createdClassCode
            ? `${className} · Code ${createdClassCode}`
            : undefined
      }
      size="md"
      busy={running}
      closeOnBackdropClick={phase === 'configure' && !running}
      className="teacher-modal-dialog"
      footerEndAligned
      footer={
        phase === 'configure' ? (
          <div className="teacher-confirm-dialog__actions">
            <button
              type="button"
              className="teacher-confirm-dialog__btn"
              disabled={running}
              onClick={handleClose}
            >
              Cancel
            </button>
            <button
              type="submit"
              form={formId}
              className="teacher-confirm-dialog__btn is-primary"
              disabled={loadingSource || Boolean(sourceError) || running}
            >
              {running ? 'Creating...' : 'Create Next Term'}
            </button>
          </div>
        ) : (
          <div className="teacher-confirm-dialog__actions">
            {retryableCount > 0 ? (
              <button
                type="button"
                className="teacher-confirm-dialog__btn is-primary"
                disabled={running}
                onClick={() => void handleRetryRemaining()}
              >
                <IconRefresh size={14} stroke={2} aria-hidden="true" />
                <span>Retry remaining ({retryableCount})</span>
              </button>
            ) : null}
            {createdClassId && conflicts.length > 0 ? (
              <button
                type="button"
                className="teacher-confirm-dialog__btn is-primary"
                disabled={running}
                onClick={() => {
                  if (sourceClassId && retryableCount === 0) clearPersistedReuse(sourceClassId);
                  onClose();
                  onOpenClassSchedule(createdClassId);
                }}
              >
                <span>Adjust timetable</span>
                <IconArrowRight size={14} stroke={2} aria-hidden="true" />
              </button>
            ) : createdClassId && retryableCount === 0 ? (
              <button
                type="button"
                className="teacher-confirm-dialog__btn is-primary"
                disabled={running}
                onClick={() => {
                  if (sourceClassId) clearPersistedReuse(sourceClassId);
                  onClose();
                  onOpenClass(createdClassId);
                }}
              >
                <span>Open Class</span>
                <IconArrowRight size={14} stroke={2} aria-hidden="true" />
              </button>
            ) : null}
            <button
              type="button"
              className="teacher-confirm-dialog__btn"
              disabled={running}
              onClick={handleClose}
            >
              Close
            </button>
          </div>
        )
      }
    >
      {loadingSource ? (
        <div className="tc-reuse-loading">Loading source class details...</div>
      ) : sourceError ? (
        <div className="tc-dialog-alert" role="alert">
          <IconAlertCircle size={15} stroke={1.8} aria-hidden="true" />
          <span>{sourceError}</span>
        </div>
      ) : phase === 'configure' ? (
        <form id={formId} className="tc-create-form" onSubmit={handleStartReuse} noValidate>
          {formError ? (
            <div ref={alertRef} className="tc-dialog-alert" role="alert">
              <IconAlertCircle size={15} stroke={1.8} aria-hidden="true" />
              <span>{formError}</span>
            </div>
          ) : null}

          <div className="tc-field">
            <label htmlFor={nameId}>New Class Name *</label>
            <input
              id={nameId}
              type="text"
              value={className}
              disabled={running}
              ref={setNativeDialogAutofocus}
              onChange={(event) => {
                setClassName(event.currentTarget.value);
                operationIdRef.current = createOperationId('reuse');
                if (formError) setFormError(null);
              }}
              required
            />
          </div>

          {workerConfigured ? (
            <ClassScheduleSlotEditor
              slots={slots}
              onSlotsChange={(next) => {
                setSlots(next);
                operationIdRef.current = createOperationId('reuse');
              }}
              termState={termState}
              onTermStateChange={(next) => {
                setTermState(next);
                operationIdRef.current = createOperationId('reuse');
              }}
              disabled={running}
              requireFutureOrTodayStart
            />
          ) : null}

          <div className="tc-reuse-section">
            <div className="tc-reuse-section__head">
              <span>
                Students ({selectedStudentKeys.length}/{registeredCount} selected)
              </span>
              {registeredCount > 0 ? (
                <button
                  type="button"
                  className="tc-quiet-btn"
                  disabled={running}
                  onClick={() =>
                    setSelectedStudentKeys(
                      selectedStudentKeys.length === registeredCount
                        ? []
                        : studentCandidates.filter((s) => !s.isGuest).map((s) => s.key),
                    )
                  }
                >
                  {selectedStudentKeys.length === registeredCount ? 'Deselect all' : 'Select all'}
                </button>
              ) : null}
            </div>

            {studentCandidates.length === 0 ? (
              <div className="tc-reuse-empty">No active students in source class.</div>
            ) : (
              <div className="tc-reuse-list">
                {studentCandidates.map((student) => {
                  const checked = !student.isGuest && selectedStudentKeys.includes(student.key);
                  return (
                    <label
                      key={student.key}
                      className={`tc-reuse-check-row${student.isGuest ? ' is-guest' : ''}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={running || student.isGuest}
                        onChange={() => toggleStudent(student.key)}
                      />
                      <span className="tc-reuse-check-row__name">{student.name}</span>
                      {student.isGuest ? (
                        <span className="tc-reuse-guest-tag">Guest — not copied</span>
                      ) : student.email ? (
                        <span className="tc-reuse-check-row__meta">{student.email}</span>
                      ) : null}
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          <div className="tc-reuse-section">
            <div className="tc-reuse-section__head">
              <span>
                Linked courses ({selectedCourseIds.length}/{courseCandidates.length} selected)
              </span>
            </div>

            {courseCandidates.length === 0 ? (
              <div className="tc-reuse-empty">No linked courses in source class.</div>
            ) : (
              <div className="tc-reuse-list">
                {courseCandidates.map((course) => {
                  const checked = selectedCourseIds.includes(course.originalCourseId);
                  return (
                    <label key={course.originalCourseId} className="tc-reuse-check-row">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={running}
                        onChange={() => toggleCourse(course.originalCourseId)}
                      />
                      <span className="tc-reuse-check-row__name">{course.name}</span>
                      <span className="tc-reuse-check-row__meta">
                        {course.expiresAt === 0 ? 'No expiry' : 'Matches new term'}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {sourceHasZaloLink ? (
            <div className="tc-reuse-note">
              Zalo group link from the previous class is left unlinked by default. Connect a Zalo
              group in Class Settings after creation.
            </div>
          ) : null}
        </form>
      ) : (
        <div className="tc-reuse-progress" data-testid="tc-reuse-progress">
          <div className="tc-reuse-step-row">
            <strong>Class created</strong>
            <span className="tc-reuse-status is-done">
              <IconCheck size={13} stroke={2.2} aria-hidden="true" />
              <span>Code {createdClassCode}</span>
            </span>
          </div>

          {courseProgress.length > 0 ? (
            <div className="tc-reuse-section">
              <div className="tc-reuse-section__head">
                <span>Courses</span>
              </div>
              <ul className="tc-reuse-result-list" role="list">
                {courseProgress.map((course) => (
                  <li key={course.originalCourseId} className="tc-reuse-result-row">
                    <span className="tc-reuse-result-row__name">{course.name}</span>
                    {renderStatusBadge(course.status, course.detail)}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {studentProgress.length > 0 ? (
            <div className="tc-reuse-section">
              <div className="tc-reuse-section__head">
                <span>Students</span>
              </div>
              <ul className="tc-reuse-result-list" role="list">
                {studentProgress.map((student) => (
                  <li key={student.key} className="tc-reuse-result-row">
                    <span className="tc-reuse-result-row__name">{student.name}</span>
                    {renderStatusBadge(student.status, student.detail)}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {conflicts.length > 0 ? (
            <div className="tc-reuse-conflict-banner" role="alert">
              <div className="tc-reuse-conflict-banner__head">
                <IconAlertTriangle size={15} stroke={1.9} aria-hidden="true" />
                <strong>
                  {conflicts.length === 1
                    ? '1 student timetable conflict found'
                    : `${conflicts.length} student timetable conflicts found`}
                </strong>
              </div>
              <p className="tc-reuse-conflict-banner__detail">
                {conflicts[0].otherTitle} with {conflicts[0].otherTeacherName} on{' '}
                {conflicts[0].localDate}
                {conflicts.length > 1 ? ` (+${conflicts.length - 1} more)` : ''}.
              </p>
            </div>
          ) : null}

          {conflictCheckError ? (
            <div className="tc-reuse-note">{conflictCheckError}</div>
          ) : null}
        </div>
      )}
    </NativeDialog>
  );
};
