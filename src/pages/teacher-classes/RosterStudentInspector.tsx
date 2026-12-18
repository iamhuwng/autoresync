import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
    IconAlertCircle,
    IconArrowRight,
    IconHistory,
    IconRefresh,
    IconTrendingDown,
    IconTrendingUp,
    IconX,
} from '@tabler/icons-react';
import {
    getTeacherStudentResults,
    type TestResultRecord,
} from '../../services/testResults.service';
import {
    classifyTeacherResultVisibility,
    isStrictTeacherVisibleResult,
} from '../../services/resultVisibility.service';
import { getUserById, type UserProfile } from '../../services/userService';
import { getHomeworkByClass } from '../../services/homeworkManager';
import { getStudentSubmissions } from '../../services/homeworkSubmissionService';
import {
    getTeacherStudentAccommodation,
    setTeacherStudentAccommodation,
} from '../../services/homeworkIntegrityTeacherService';
import { toast } from '../../components/modern/ToastNotification';
import type { ClassStudent } from '../../types/class.types';
import type {
    AttendanceClassLedger,
    AttendanceStatus,
} from '../../types/classAttendance.types';
import type { HomeworkAssignment, HomeworkSubmission } from '../../types/homework.types';
import { calculateAge } from '../../types/profile.types';
import { isPermissionDeniedError } from '../../utils/rtdbAccessLost';
import {
    computeRowProgressionMap,
    formatSkillDisplay,
    hasMeasuredAccuracy,
    skillOf,
} from '../teacher-student-history/studentHistoryAnalytics';
import { needsGrading } from '../teacher-student-history/historyContextState';
import {
    formatVietnamDate,
    studentAvatarTone,
    studentRosterInitials,
} from './classPresentation';
import './RosterStudentInspector.css';

interface CachedStudentInspectorData {
    readonly allVisibleResults: readonly TestResultRecord[];
    readonly allAnalyticsResults: readonly TestResultRecord[];
    readonly classVisibleResults: readonly TestResultRecord[];
    readonly classAnalyticsResults: readonly TestResultRecord[];
    readonly studentSubmissions: readonly HomeworkSubmission[];
    readonly fetchedClassHomework: readonly HomeworkAssignment[] | null;
    readonly fetchedAt: number;
}

interface CachedStudentProfileEntry {
    readonly profile: UserProfile | null;
    readonly fetchedAt: number;
}

const INSPECTOR_CACHE_TTL_MS = 30_000;
const PROFILE_CACHE_TTL_MS = 60_000;
const inspectorCache = new Map<string, CachedStudentInspectorData>();
const studentProfileCache = new Map<string, CachedStudentProfileEntry>();

export function clearRosterStudentInspectorCache(): void {
    inspectorCache.clear();
    studentProfileCache.clear();
}

function resolveResultClassId(result: TestResultRecord): string | null {
    const direct = typeof result.classId === 'string' && result.classId.trim() ? result.classId.trim() : null;
    if (direct) return direct;
    const fromVisibility = typeof result.visibility?.classId === 'string' && result.visibility.classId.trim()
        ? result.visibility.classId.trim()
        : null;
    if (fromVisibility) return fromVisibility;
    if (result.visibility?.sourceType === 'class' && typeof result.visibility.sourceId === 'string' && result.visibility.sourceId.trim()) {
        return result.visibility.sourceId.trim();
    }
    const ctxClassId = (result.context as { classId?: unknown } | undefined)?.classId;
    if (typeof ctxClassId === 'string' && ctxClassId.trim()) {
        return ctxClassId.trim();
    }
    return null;
}

function resultMatchesClassScope(result: TestResultRecord, classId?: string): boolean {
    if (!classId) return true;
    const resolved = resolveResultClassId(result);
    return resolved === classId;
}

function readNestedString(obj: unknown, key: string): string | null {
    if (!obj || typeof obj !== 'object') return null;
    const val = (obj as Record<string, unknown>)[key];
    if (typeof val !== 'string') return null;
    const trimmed = val.trim();
    return trimmed.length > 0 ? trimmed : null;
}

function formatProfilePhone(raw: unknown): string | null {
    if (typeof raw === 'string') {
        const trimmed = raw.trim();
        return trimmed.length > 0 ? trimmed : null;
    }
    if (raw && typeof raw === 'object') {
        const rec = raw as { countryCode?: unknown; number?: unknown };
        const num = typeof rec.number === 'string' ? rec.number.trim() : '';
        if (!num) return null;
        const cc = typeof rec.countryCode === 'string' ? rec.countryCode.trim() : '';
        return cc ? `${cc} ${num}` : num;
    }
    return null;
}

function formatProfileAge(
    rawDob: unknown,
): { readonly value: string; readonly title: string } | null {
    if (typeof rawDob !== 'string') return null;
    const dob = rawDob.trim();
    if (!dob) return null;
    const age = calculateAge(dob);
    if (age !== null && Number.isFinite(age) && age >= 0 && age <= 120) {
        return { value: `${age} yrs`, title: dob };
    }
    return null;
}

function formatProfileAddress(raw: unknown): string | null {
    if (typeof raw === 'string') {
        const trimmed = raw.trim();
        return trimmed.length > 0 ? trimmed : null;
    }
    if (raw && typeof raw === 'object') {
        const rec = raw as Record<string, unknown>;
        const city = readNestedString(rec, 'city');
        const province = readNestedString(rec, 'province');
        const parts: string[] = [];
        if (city) parts.push(city);
        if (province && province.toLowerCase() !== city?.toLowerCase()) {
            parts.push(province);
        }
        if (parts.length > 0) {
            return parts.join(', ');
        }
    }
    return null;
}

export interface RosterStudentInspectorProps {
    readonly student: ClassStudent;
    readonly avatarSrc?: string;
    readonly classId?: string;
    readonly classCode?: string;
    readonly className?: string;
    readonly teacherId?: string;
    readonly attendanceLedger?: AttendanceClassLedger | null;
    readonly classHomework?: readonly HomeworkAssignment[];
    readonly onClose: () => void;
    readonly onViewStudentHistory: (student: ClassStudent) => void;
    readonly onOpenResult?: (result: TestResultRecord) => void;
    readonly nowMs?: number;
}

interface ProfileInfoItem {
    readonly key: 'fullName' | 'age' | 'phone' | 'school' | 'address';
    readonly label: string;
    readonly value: string | null;
    readonly title?: string;
    readonly wide?: boolean;
}

interface TrajectoryPoint {
    readonly resultId: string;
    readonly title: string;
    readonly shortDate: string;
    readonly value: number;
    readonly displayValue: string;
}

interface SkillBarDatum {
    readonly skill: string;
    readonly label: string;
    readonly count: number;
    readonly barPercent: number;
    readonly displayValue: string;
    readonly latestAt: number;
}

const VN_TIME_ZONE = 'Asia/Ho_Chi_Minh';
const DAY_MS = 24 * 60 * 60 * 1000;
const RING_RADIUS = 16.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const shortDateFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: VN_TIME_ZONE,
    day: '2-digit',
    month: 'short',
});

function formatShortDate(timestampMs?: number | null): string {
    if (!timestampMs || !Number.isFinite(timestampMs)) return '—';
    const d = new Date(timestampMs);
    return Number.isNaN(d.getTime()) ? '—' : shortDateFormatter.format(d);
}

function formatShortDateKey(localDate: string): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(localDate);
    if (!match) return localDate;
    const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 5, 0, 0));
    return Number.isNaN(d.getTime()) ? localDate : shortDateFormatter.format(d);
}

function formatDayMonthCompact(localDate: string): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(localDate);
    if (!match) return localDate;
    return `${match[3]}/${match[2]}`;
}

function formatRelativeTime(timestampMs?: number | null, nowMs = Date.now()): string {
    if (!timestampMs || !Number.isFinite(timestampMs)) return '—';
    const diffMs = nowMs - timestampMs;
    if (diffMs < 0) return formatShortDate(timestampMs);
    const diffMinutes = Math.floor(diffMs / 60_000);
    if (diffMinutes < 60) return diffMinutes <= 1 ? 'Just now' : `${diffMinutes}m ago`;
    const diffHours = Math.floor(diffMinutes / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    const diffDays = Math.floor(diffMs / DAY_MS);
    if (diffDays <= 6) return `${diffDays}d ago`;
    return formatShortDate(timestampMs);
}

function hasValidBand(result: TestResultRecord): boolean {
    return typeof result.bandScore === 'number' && Number.isFinite(result.bandScore) && result.bandScore > 0;
}

function roundToOne(value: number): number {
    return Math.round((value + Number.EPSILON) * 10) / 10;
}

function formatResultScoreBadge(result: TestResultRecord): string | null {
    if (hasValidBand(result)) {
        return `Band ${result.bandScore.toFixed(1)}`;
    }
    if (hasMeasuredAccuracy(result)) {
        return `${Math.round(result.percentage)}%`;
    }
    return null;
}

function buildSmoothSvgPath(coords: ReadonlyArray<{ x: number; y: number }>): string {
    if (coords.length === 0) return '';
    if (coords.length === 1) return `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;

    let path = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
    for (let i = 1; i < coords.length; i += 1) {
        const prev = coords[i - 1];
        const curr = coords[i];
        const midX = ((prev.x + curr.x) / 2).toFixed(1);
        path += ` C ${midX} ${prev.y.toFixed(1)}, ${midX} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}`;
    }
    return path;
}

const ATTENDANCE_META: Record<AttendanceStatus, { readonly code: string; readonly label: string; readonly cls: string }> = {
    present: { code: 'P', label: 'Present', cls: 'is-present' },
    late: { code: 'L', label: 'Late', cls: 'is-late' },
    absent: { code: 'A', label: 'Absent', cls: 'is-absent' },
    excused: { code: 'E', label: 'Excused', cls: 'is-excused' },
};

export const RosterStudentInspector: React.FC<RosterStudentInspectorProps> = ({
    student,
    avatarSrc,
    classId,
    teacherId,
    attendanceLedger,
    classHomework,
    onClose,
    onViewStudentHistory,
    onOpenResult,
    nowMs,
}) => {
    const [mountedNowMs] = useState(() => Date.now());
    const effectiveNowMs = nowMs ?? mountedNowMs;
    const gradientId = useId();
    const studentUid = (student.uid || student.id || '').trim();
    const normalizedClassId = (classId || '').trim() || undefined;
    const cacheKey = teacherId && studentUid
        ? `${teacherId}::${normalizedClassId ?? '*'}::${studentUid}`
        : '';

    const getFreshCacheEntry = (key: string): CachedStudentInspectorData | undefined => {
        if (!key) return undefined;
        const entry = inspectorCache.get(key);
        if (!entry) return undefined;
        if (Date.now() - entry.fetchedAt >= INSPECTOR_CACHE_TTL_MS) {
            inspectorCache.delete(key);
            return undefined;
        }
        return entry;
    };

    const getFreshProfileEntry = (uid: string): CachedStudentProfileEntry | undefined => {
        if (!uid) return undefined;
        const entry = studentProfileCache.get(uid);
        if (!entry) return undefined;
        if (Date.now() - entry.fetchedAt >= PROFILE_CACHE_TTL_MS) {
            studentProfileCache.delete(uid);
            return undefined;
        }
        return entry;
    };

    const initialCached = getFreshCacheEntry(cacheKey);
    const initialProfile = getFreshProfileEntry(studentUid);

    const [loading, setLoading] = useState<boolean>(() => Boolean(cacheKey && !initialCached));
    const [revalidating, setRevalidating] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [allVisibleResults, setAllVisibleResults] = useState<readonly TestResultRecord[]>(
        () => initialCached?.allVisibleResults ?? [],
    );
    const [allAnalyticsResults, setAllAnalyticsResults] = useState<readonly TestResultRecord[]>(
        () => initialCached?.allAnalyticsResults ?? [],
    );
    const [classVisibleResults, setClassVisibleResults] = useState<readonly TestResultRecord[]>(
        () => initialCached?.classVisibleResults ?? [],
    );
    const [classAnalyticsResults, setClassAnalyticsResults] = useState<readonly TestResultRecord[]>(
        () => initialCached?.classAnalyticsResults ?? [],
    );
    const [studentSubmissions, setStudentSubmissions] = useState<readonly HomeworkSubmission[]>(
        () => initialCached?.studentSubmissions ?? [],
    );
    const [fetchedClassHomework, setFetchedClassHomework] = useState<readonly HomeworkAssignment[] | null>(
        () => initialCached?.fetchedClassHomework ?? null,
    );
    const [studentProfile, setStudentProfile] = useState<UserProfile | null>(
        () => initialProfile?.profile ?? null,
    );
    const [resultScope, setResultScope] = useState<'class' | 'all'>('class');
    const [reloadNonce, setReloadNonce] = useState(0);
    const [activePointIndex, setActivePointIndex] = useState<number | null>(null);
    const [avatarFailed, setAvatarFailed] = useState(false);

    const requestSeqRef = useRef(0);
    const profileSeqRef = useRef(0);
    const hasClassHomeworkProp = classHomework !== undefined;

    useEffect(() => {
        setAvatarFailed(false);
        setActivePointIndex(null);
        setResultScope('class');
    }, [studentUid, normalizedClassId, avatarSrc]);

    // Fetch student profile metadata from users/{uid} with cache + stale-request guard
    useEffect(() => {
        const reqSeq = ++profileSeqRef.current;
        let active = true;

        if (!studentUid) {
            setStudentProfile(null);
            return () => {
                active = false;
            };
        }

        const cached = reloadNonce === 0 ? getFreshProfileEntry(studentUid) : undefined;
        if (cached) {
            setStudentProfile(cached.profile);
            return () => {
                active = false;
            };
        }

        setStudentProfile(null);
        const loadProfile = async () => {
            try {
                const profile = await getUserById(studentUid);
                if (!active || reqSeq !== profileSeqRef.current) return;
                studentProfileCache.set(studentUid, { profile, fetchedAt: Date.now() });
                setStudentProfile(profile);
            } catch {
                if (!active || reqSeq !== profileSeqRef.current) return;
                setStudentProfile(null);
            }
        };

        void loadProfile();
        return () => {
            active = false;
        };
    }, [studentUid, reloadNonce]);

    // Fetch results + homework submissions (and fallback class homework when prop omitted)
    useEffect(() => {
        const reqSeq = ++requestSeqRef.current;
        let active = true;

        if (!teacherId || !studentUid) {
            setAllVisibleResults([]);
            setAllAnalyticsResults([]);
            setClassVisibleResults([]);
            setClassAnalyticsResults([]);
            setStudentSubmissions([]);
            setFetchedClassHomework(null);
            setError(null);
            setLoading(false);
            setRevalidating(false);
            return () => {
                active = false;
            };
        }

        const key = `${teacherId}::${normalizedClassId ?? '*'}::${studentUid}`;
        const rawCached = reloadNonce === 0 ? inspectorCache.get(key) : undefined;
        const freshCached = rawCached && Date.now() - rawCached.fetchedAt < INSPECTOR_CACHE_TTL_MS
            ? rawCached
            : undefined;
        if (rawCached && !freshCached) {
            inspectorCache.delete(key);
        }

        if (freshCached) {
            // Stale-while-revalidate: render fresh cached snapshot immediately AND still revalidate
            // in the background so permission revocations and post-grading edits propagate immediately.
            setAllVisibleResults(freshCached.allVisibleResults);
            setAllAnalyticsResults(freshCached.allAnalyticsResults);
            setClassVisibleResults(freshCached.classVisibleResults);
            setClassAnalyticsResults(freshCached.classAnalyticsResults);
            setStudentSubmissions(freshCached.studentSubmissions);
            setFetchedClassHomework(freshCached.fetchedClassHomework);
            setError(null);
            setLoading(false);
            setRevalidating(true);
        } else {
            setLoading(true);
            setRevalidating(false);
            setError(null);
        }

        const load = async () => {
            try {
                const submissionsPromise = getStudentSubmissions(studentUid, teacherId).catch(
                    () => [] as HomeworkSubmission[],
                );
                const homeworkPromise: Promise<readonly HomeworkAssignment[] | null> =
                    hasClassHomeworkProp
                        ? Promise.resolve(null)
                        : normalizedClassId
                          ? getHomeworkByClass(normalizedClassId).catch(
                                () => [] as HomeworkAssignment[],
                            )
                          : Promise.resolve([]);

                const [rawResults, submissions, fallbackHomework] = await Promise.all([
                    getTeacherStudentResults(
                        teacherId,
                        studentUid,
                        undefined,
                        { hasAssignmentAccess: true },
                    ),
                    submissionsPromise,
                    homeworkPromise,
                ]);
                if (!active || reqSeq !== requestSeqRef.current) return;

                const nextAllVisible: TestResultRecord[] = [];
                const nextAllAnalytics: TestResultRecord[] = [];
                const nextClassVisible: TestResultRecord[] = [];
                const nextClassAnalytics: TestResultRecord[] = [];

                for (const result of rawResults) {
                    const verdict = classifyTeacherResultVisibility({
                        result,
                        teacherId,
                        hasAssignmentAccess: true,
                    });
                    if (!verdict.shouldDisplayInTeacherHistory || !isStrictTeacherVisibleResult(verdict)) {
                        continue;
                    }
                    const isAnalyticsEligible =
                        !verdict.excludeFromAnalytics &&
                        !verdict.soloPractice.isSoloPractice &&
                        result.visibility?.contextType !== 'solo_practice';

                    nextAllVisible.push(result);
                    if (isAnalyticsEligible) {
                        nextAllAnalytics.push(result);
                    }
                    if (resultMatchesClassScope(result, normalizedClassId)) {
                        nextClassVisible.push(result);
                        if (isAnalyticsEligible) {
                            nextClassAnalytics.push(result);
                        }
                    }
                }

                const byLatestDesc = (a: TestResultRecord, b: TestResultRecord) =>
                    (b.submittedAt || 0) - (a.submittedAt || 0);
                nextAllVisible.sort(byLatestDesc);
                nextAllAnalytics.sort(byLatestDesc);
                nextClassVisible.sort(byLatestDesc);
                nextClassAnalytics.sort(byLatestDesc);

                inspectorCache.set(key, {
                    allVisibleResults: nextAllVisible,
                    allAnalyticsResults: nextAllAnalytics,
                    classVisibleResults: nextClassVisible,
                    classAnalyticsResults: nextClassAnalytics,
                    studentSubmissions: submissions,
                    fetchedClassHomework: fallbackHomework,
                    fetchedAt: Date.now(),
                });

                setAllVisibleResults(nextAllVisible);
                setAllAnalyticsResults(nextAllAnalytics);
                setClassVisibleResults(nextClassVisible);
                setClassAnalyticsResults(nextClassAnalytics);
                setStudentSubmissions(submissions);
                setFetchedClassHomework(fallbackHomework);
                setError(null);
                setLoading(false);
                setRevalidating(false);
            } catch (err) {
                if (!active || reqSeq !== requestSeqRef.current) return;
                if (isPermissionDeniedError(err)) {
                    inspectorCache.delete(key);
                    setAllVisibleResults([]);
                    setAllAnalyticsResults([]);
                    setClassVisibleResults([]);
                    setClassAnalyticsResults([]);
                    setStudentSubmissions([]);
                    setFetchedClassHomework(null);
                    setError('You no longer have access to this student’s records.');
                } else if (!freshCached) {
                    setAllVisibleResults([]);
                    setAllAnalyticsResults([]);
                    setClassVisibleResults([]);
                    setClassAnalyticsResults([]);
                    setStudentSubmissions([]);
                    setFetchedClassHomework(null);
                    setError('Could not load student activity.');
                }
                setLoading(false);
                setRevalidating(false);
            }
        };

        void load();

        return () => {
            active = false;
        };
    }, [teacherId, normalizedClassId, studentUid, reloadNonce, hasClassHomeworkProp]);

    const [integrityAccommodated, setIntegrityAccommodated] = useState(false);
    const [savingAccommodation, setSavingAccommodation] = useState(false);

    useEffect(() => {
        if (!teacherId || !studentUid) {
            setIntegrityAccommodated(false);
            return;
        }
        let active = true;
        void getTeacherStudentAccommodation(teacherId, studentUid)
            .then((doc) => {
                if (active) setIntegrityAccommodated(Boolean(doc?.active));
            })
            .catch(() => {
                if (active) setIntegrityAccommodated(false);
            });
        return () => {
            active = false;
        };
    }, [teacherId, studentUid]);

    const handleToggleStudentAccommodation = async () => {
        if (!teacherId || !studentUid || savingAccommodation) return;
        const next = !integrityAccommodated;
        setSavingAccommodation(true);
        try {
            await setTeacherStudentAccommodation({
                teacherId,
                studentId: studentUid,
                active: next,
            });
            setIntegrityAccommodated(next);
            toast.success(
                next
                    ? 'Monitored homework accommodation enabled for this student.'
                    : 'Monitored homework accommodation removed for this student.',
            );
        } catch {
            toast.error('Could not update student accommodation.');
        } finally {
            setSavingAccommodation(false);
        }
    };

    const headerEmail = useMemo(() => {
        const fromProfile = readNestedString(studentProfile, 'email');
        if (fromProfile) return fromProfile;
        return typeof student.email === 'string' && student.email.trim()
            ? student.email.trim()
            : null;
    }, [student.email, studentProfile]);

    const profileItems = useMemo<readonly ProfileInfoItem[]>(() => {
        const nested = studentProfile?.profile as Record<string, unknown> | undefined;

        const firstName =
            readNestedString(nested, 'firstName') ??
            readNestedString(studentProfile, 'firstName');
        const familyName =
            readNestedString(nested, 'familyName') ??
            readNestedString(studentProfile, 'familyName');
        const combinedName = [firstName, familyName].filter(Boolean).join(' ').trim();
        const fullName =
            combinedName ||
            readNestedString(studentProfile, 'displayName') ||
            (typeof student.name === 'string' && student.name.trim() ? student.name.trim() : null);

        const dobRaw =
            readNestedString(nested, 'dateOfBirth') ??
            readNestedString(studentProfile, 'dateOfBirth');
        const ageInfo = formatProfileAge(dobRaw);

        const phone =
            formatProfilePhone(nested?.phone) ?? formatProfilePhone(studentProfile?.phone);

        const school =
            readNestedString(nested, 'school') ?? readNestedString(studentProfile, 'school');

        const address =
            formatProfileAddress(nested?.address) ??
            formatProfileAddress(studentProfile?.address);

        return [
            { key: 'fullName', label: 'Full Name', value: fullName },
            {
                key: 'age',
                label: 'Age',
                value: ageInfo ? ageInfo.value : null,
                title: ageInfo?.title,
            },
            { key: 'phone', label: 'Phone', value: phone },
            { key: 'school', label: 'School', value: school },
            { key: 'address', label: 'Address', value: address, wide: true },
        ];
    }, [student.name, studentProfile]);

    // Option 4C — Class Homework Completion (X / Y + overdue count)
    const homeworkStats = useMemo(() => {
        const sourceHomework = classHomework ?? fetchedClassHomework ?? [];
        const eligibleHomework = sourceHomework.filter((hw) => {
            if (hw.archived === true || hw.status === 'draft') return false;
            if (normalizedClassId && hw.target?.type === 'class' && hw.target.classId !== normalizedClassId) {
                return false;
            }
            return true;
        });

        const totalHw = eligibleHomework.length;
        if (totalHw === 0) {
            return {
                valueLabel: '—',
                subCaption: 'No homework',
                tone: 'muted' as 'muted' | 'danger' | 'sage',
                completedHw: 0,
                totalHw: 0,
                overdueHw: 0,
            };
        }

        const completedHomeworkIds = new Set<string>();
        for (const sub of studentSubmissions) {
            if (
                sub.homeworkId &&
                (sub.status === 'submitted' || sub.status === 'graded') &&
                !sub.attemptsNullified
            ) {
                completedHomeworkIds.add(sub.homeworkId);
            }
        }

        let completedHw = 0;
        let overdueHw = 0;
        for (const hw of eligibleHomework) {
            if (completedHomeworkIds.has(hw.id)) {
                completedHw += 1;
            } else if (
                typeof hw.scheduling?.dueDate === 'number' &&
                Number.isFinite(hw.scheduling.dueDate) &&
                hw.scheduling.dueDate > 0 &&
                hw.scheduling.dueDate < effectiveNowMs
            ) {
                overdueHw += 1;
            }
        }

        const pct = Math.round((completedHw / totalHw) * 100);
        if (overdueHw > 0) {
            return {
                valueLabel: `${completedHw} / ${totalHw}`,
                subCaption: `${overdueHw} overdue`,
                tone: 'danger' as const,
                completedHw,
                totalHw,
                overdueHw,
            };
        }
        if (completedHw === totalHw) {
            return {
                valueLabel: `${completedHw} / ${totalHw}`,
                subCaption: 'All done',
                tone: 'sage' as const,
                completedHw,
                totalHw,
                overdueHw,
            };
        }
        return {
            valueLabel: `${completedHw} / ${totalHw}`,
            subCaption: `${pct}% done`,
            tone: 'muted' as const,
            completedHw,
            totalHw,
            overdueHw,
        };
    }, [classHomework, effectiveNowMs, fetchedClassHomework, normalizedClassId, studentSubmissions]);

    const hasOtherClassWork = Boolean(
        normalizedClassId && allVisibleResults.length > classVisibleResults.length,
    );
    const activeScope: 'class' | 'all' =
        normalizedClassId && resultScope === 'class' ? 'class' : 'all';
    const visibleResults = activeScope === 'class' ? classVisibleResults : allVisibleResults;
    const analyticsResults = activeScope === 'class' ? classAnalyticsResults : allAnalyticsResults;

    const rowSignalMap = useMemo(
        () => computeRowProgressionMap(visibleResults),
        [visibleResults],
    );

    const ungradedItems = useMemo(
        () => visibleResults.filter((row) => needsGrading(rowSignalMap[row.resultId])),
        [visibleResults, rowSignalMap],
    );

    const gradedAnalyticsAsc = useMemo(
        () =>
            analyticsResults
                .filter((row) => !needsGrading(rowSignalMap[row.resultId]))
                .slice()
                .sort((a, b) => (a.submittedAt || 0) - (b.submittedAt || 0)),
        [analyticsResults, rowSignalMap],
    );

    // Determine dominant scoring scale (Band vs %) + KPI average & trend delta
    const scoreAnalytics = useMemo(() => {
        const bandRows = gradedAnalyticsAsc.filter(hasValidBand);
        const pctRows = gradedAnalyticsAsc.filter(hasMeasuredAccuracy);
        const scoredRows = gradedAnalyticsAsc.filter(
            (row) => hasValidBand(row) || hasMeasuredAccuracy(row),
        );

        const useBandScale =
            bandRows.length > 0 &&
            (pctRows.length === 0 || bandRows.length >= Math.ceil(scoredRows.length * 0.6));

        const scaleRows = useBandScale ? bandRows : pctRows;
        const values = scaleRows.map((row) =>
            useBandScale ? row.bandScore : row.percentage,
        );

        if (values.length === 0) {
            return {
                scale: useBandScale ? ('band' as const) : ('percent' as const),
                averageLabel: '—',
                averageNumeric: null as number | null,
                deltaLabel: null as string | null,
                deltaDirection: 'flat' as 'up' | 'down' | 'flat',
                points: [] as TrajectoryPoint[],
            };
        }

        const avg = values.reduce((sum, v) => sum + v, 0) / values.length;
        const averageLabel = useBandScale
            ? `Band ${roundToOne(avg).toFixed(1)}`
            : `${Math.round(avg)}%`;

        let deltaLabel: string | null = null;
        let deltaDirection: 'up' | 'down' | 'flat' = 'flat';
        if (values.length >= 2) {
            const split = Math.floor(values.length / 2);
            const earlier = values.slice(0, split);
            const recent = values.slice(split);
            const earlierAvg = earlier.reduce((s, v) => s + v, 0) / earlier.length;
            const recentAvg = recent.reduce((s, v) => s + v, 0) / recent.length;
            const rawDelta = recentAvg - earlierAvg;

            if (useBandScale) {
                const rounded = roundToOne(rawDelta);
                if (rounded >= 0.2) {
                    deltaDirection = 'up';
                    deltaLabel = `+${rounded.toFixed(1)}`;
                } else if (rounded <= -0.2) {
                    deltaDirection = 'down';
                    deltaLabel = rounded.toFixed(1);
                } else {
                    deltaDirection = 'flat';
                    deltaLabel = '0.0';
                }
            } else {
                const rounded = Math.round(rawDelta);
                if (rounded >= 2) {
                    deltaDirection = 'up';
                    deltaLabel = `+${rounded}%`;
                } else if (rounded <= -2) {
                    deltaDirection = 'down';
                    deltaLabel = `${rounded}%`;
                } else {
                    deltaDirection = 'flat';
                    deltaLabel = '0%';
                }
            }
        }

        const recentRows = scaleRows.slice(-10);
        const points: TrajectoryPoint[] = recentRows.map((row) => {
            const val = useBandScale ? row.bandScore : row.percentage;
            return {
                resultId: row.resultId,
                title: row.testTitle || 'Submission',
                shortDate: formatShortDate(row.submittedAt),
                value: val,
                displayValue: useBandScale ? `Band ${val.toFixed(1)}` : `${Math.round(val)}%`,
            };
        });

        return {
            scale: useBandScale ? ('band' as const) : ('percent' as const),
            averageLabel,
            averageNumeric: avg,
            deltaLabel,
            deltaDirection,
            points,
        };
    }, [gradedAnalyticsAsc]);

    // Skill Snapshot Micro-Bars (up to 4 skills)
    const skillBars = useMemo<SkillBarDatum[]>(() => {
        const grouped = new Map<string, TestResultRecord[]>();
        for (const row of gradedAnalyticsAsc) {
            if (!hasMeasuredAccuracy(row) && !hasValidBand(row)) continue;
            const key = skillOf(row);
            const list = grouped.get(key);
            if (list) list.push(row);
            else grouped.set(key, [row]);
        }

        const items: SkillBarDatum[] = [];
        for (const [skill, rows] of grouped.entries()) {
            const pctVals = rows.filter(hasMeasuredAccuracy).map((r) => r.percentage);
            const bandVals = rows.filter(hasValidBand).map((r) => r.bandScore);
            const useBand =
                bandVals.length > 0 &&
                (pctVals.length === 0 || bandVals.length >= Math.ceil(rows.length * 0.6));

            const avgPct =
                pctVals.length > 0
                    ? pctVals.reduce((s, v) => s + v, 0) / pctVals.length
                    : (bandVals.reduce((s, v) => s + v, 0) / bandVals.length / 9) * 100;

            const displayValue = useBand
                ? `Band ${roundToOne(bandVals.reduce((s, v) => s + v, 0) / bandVals.length).toFixed(1)}`
                : `${Math.round(avgPct)}%`;

            const latestAt = rows.reduce(
                (max, r) => Math.max(max, r.submittedAt || 0),
                0,
            );

            items.push({
                skill,
                label: formatSkillDisplay(rows[0]),
                count: rows.length,
                barPercent: Math.max(4, Math.min(100, Math.round(avgPct))),
                displayValue,
                latestAt,
            });
        }

        return items
            .sort((a, b) => b.barPercent - a.barPercent || b.latestAt - a.latestAt)
            .slice(0, 4);
    }, [gradedAnalyticsAsc]);

    // Unified Attendance Ring + Pulse Strip
    const attendanceData = useMemo(() => {
        if (!attendanceLedger) {
            return {
                hasStats: false,
                ratePercent: null as number | null,
                rateLabel: '—',
                breakdownLabel: 'No roll call',
                ringColor: '#cfc9ba',
                pulseSessions: [] as Array<{
                    readonly occurrenceId: string;
                    readonly localDate: string;
                    readonly status: AttendanceStatus | null;
                }>,
            };
        }

        const studentRow = attendanceLedger.students.find(
            (row) => row.studentId === studentUid || row.studentId === student.id,
        );

        let ratePercent: number | null = null;
        let rateLabel = '—';
        let breakdownLabel = 'No roll call';
        let hasStats = false;

        if (studentRow && studentRow.stats.countedTotal > 0) {
            hasStats = true;
            ratePercent = studentRow.stats.ratePercent ?? 0;
            rateLabel = `${ratePercent}%`;
            const parts = [
                `${studentRow.stats.present}P`,
                `${studentRow.stats.late}L`,
                `${studentRow.stats.absent}A`,
            ];
            if (studentRow.stats.excused > 0) {
                parts.push(`${studentRow.stats.excused}E`);
            }
            breakdownLabel = parts.join(' · ');
        } else if (studentRow && studentRow.stats.excused > 0) {
            hasStats = true;
            breakdownLabel = `${studentRow.stats.excused}E excused`;
        }

        const ringColor =
            ratePercent === null
                ? '#cfc9ba'
                : ratePercent >= 80
                  ? '#3f6a58'
                  : ratePercent >= 60
                    ? '#b07142'
                    : '#9a3d34';

        const activeSessions = attendanceLedger.sessions.filter((session) => !session.canceled);
        const startedOrMarked = activeSessions.filter(
            (session) => session.rollCallTaken || session.isPast || session.startAtMs <= effectiveNowMs,
        );
        const pool = startedOrMarked.length > 0 ? startedOrMarked : activeSessions;
        const recentSessions = pool.slice(-6);

        const pulseSessions = recentSessions.map((session) => {
            const record =
                studentRow?.recordsByOccurrenceId[session.occurrenceId] ??
                session.records[studentUid] ??
                session.records[student.id] ??
                null;
            return {
                occurrenceId: session.occurrenceId,
                localDate: session.localDate,
                status: record?.status ?? null,
            };
        });

        return {
            hasStats,
            ratePercent,
            rateLabel,
            breakdownLabel,
            ringColor,
            pulseSessions,
        };
    }, [attendanceLedger, effectiveNowMs, student.id, studentUid]);

    const latestSubmissions = useMemo(
        () => visibleResults.slice(0, 4),
        [visibleResults],
    );

    const handleOpenResult = (result: TestResultRecord) => {
        if (cacheKey) {
            inspectorCache.delete(cacheKey);
        }
        if (onOpenResult) {
            onOpenResult(result);
        } else {
            onViewStudentHistory(student);
        }
    };

    const handleViewFullHistory = () => {
        if (cacheKey) {
            inspectorCache.delete(cacheKey);
        }
        onViewStudentHistory(student);
    };

    const handleManualRefresh = () => {
        if (cacheKey) {
            inspectorCache.delete(cacheKey);
        }
        if (studentUid) {
            studentProfileCache.delete(studentUid);
        }
        setReloadNonce((n) => n + 1);
    };

    const avatarTone = studentAvatarTone(studentUid || student.name || student.email);
    const initials = studentRosterInitials(student.name, student.email);
    const showAvatarImage = Boolean(avatarSrc && !avatarFailed);

    // Sparkline SVG geometry (viewBox 320 x 92)
    const chartWidth = 320;
    const chartHeight = 92;
    const padLeft = 26;
    const padRight = 10;
    const padTop = 9;
    const padBottom = 17;
    const plotWidth = chartWidth - padLeft - padRight;
    const plotHeight = chartHeight - padTop - padBottom;
    const maxScaleValue = scoreAnalytics.scale === 'band' ? 9 : 100;

    const sparkCoords = useMemo(() => {
        const pts = scoreAnalytics.points;
        if (pts.length < 2) return [];
        return pts.map((pt, idx) => {
            const x = padLeft + (idx / (pts.length - 1)) * plotWidth;
            const ratio = Math.max(0, Math.min(1, pt.value / maxScaleValue));
            const y = padTop + plotHeight * (1 - ratio);
            return { x, y, pt };
        });
    }, [maxScaleValue, padLeft, padTop, plotHeight, plotWidth, scoreAnalytics.points]);

    const linePath = useMemo(
        () => buildSmoothSvgPath(sparkCoords),
        [sparkCoords],
    );

    const areaPath = useMemo(() => {
        if (sparkCoords.length < 2) return '';
        const baseY = (padTop + plotHeight).toFixed(1);
        const firstX = sparkCoords[0].x.toFixed(1);
        const lastX = sparkCoords[sparkCoords.length - 1].x.toFixed(1);
        return `${linePath} L ${lastX} ${baseY} L ${firstX} ${baseY} Z`;
    }, [linePath, padTop, plotHeight, sparkCoords]);

    const avgY =
        scoreAnalytics.averageNumeric !== null
            ? padTop + plotHeight * (1 - Math.max(0, Math.min(1, scoreAnalytics.averageNumeric / maxScaleValue)))
            : null;

    const selectedPointIndex =
        activePointIndex !== null && activePointIndex < scoreAnalytics.points.length
            ? activePointIndex
            : scoreAnalytics.points.length - 1;
    const activePoint =
        selectedPointIndex >= 0 ? scoreAnalytics.points[selectedPointIndex] : null;

    const ringOffset =
        attendanceData.ratePercent !== null
            ? RING_CIRCUMFERENCE * (1 - Math.max(0, Math.min(100, attendanceData.ratePercent)) / 100)
            : RING_CIRCUMFERENCE;

    return (
        <section
            className="rsi-panel"
            aria-label={`Student inspector: ${student.name}`}
            data-testid="roster-student-inspector"
        >
            {/* Section 1 — Compact Header Band (with View Full History icon action) */}
            <header className="rsi-header">
                <div className="rsi-header__identity">
                    <span className={`rsi-avatar rsi-avatar--${avatarTone}`} aria-hidden="true">
                        <span className="rsi-avatar__face">
                            {showAvatarImage && avatarSrc ? (
                                <img
                                    className="rsi-avatar__img"
                                    src={avatarSrc}
                                    alt=""
                                    loading="lazy"
                                    decoding="async"
                                    onError={() => setAvatarFailed(true)}
                                />
                            ) : (
                                initials
                            )}
                        </span>
                    </span>

                    <div className="rsi-header__copy">
                        <h3 className="rsi-header__name" title={student.name}>
                            {student.name}
                        </h3>
                        <div className="rsi-header__meta">
                            {headerEmail && (
                                <>
                                    <span className="rsi-header__email" title={headerEmail}>
                                        {headerEmail}
                                    </span>
                                    <span className="rsi-header__sep" aria-hidden="true">
                                        &middot;
                                    </span>
                                </>
                            )}
                            <span className="rsi-header__joined">
                                Joined {formatVietnamDate(student.joinedAt)}
                            </span>
                        </div>
                    </div>
                </div>

                <div className="rsi-header__actions">
                    <button
                        type="button"
                        className="rsi-icon-btn"
                        aria-label="View full history"
                        title="View full history"
                        onClick={handleViewFullHistory}
                    >
                        <IconHistory size={15} stroke={1.9} aria-hidden="true" />
                    </button>
                    <button
                        type="button"
                        className={`rsi-icon-btn${revalidating ? ' is-spinning' : ''}`}
                        aria-label="Refresh student activity"
                        title="Refresh student activity"
                        disabled={loading || revalidating}
                        onClick={handleManualRefresh}
                    >
                        <IconRefresh size={15} stroke={1.9} aria-hidden="true" />
                    </button>
                    <button
                        type="button"
                        className="rsi-close-btn"
                        aria-label="Close student inspector"
                        title="Close student inspector"
                        onClick={onClose}
                    >
                        <IconX size={16} stroke={2} aria-hidden="true" />
                    </button>
                </div>
            </header>

            {/* Section 1B — Exact 5-Field Personal Information Strip */}
            <dl className="rsi-profile-grid" data-testid="rsi-profile-details">
                {profileItems.map((item) => {
                    const isEmpty = item.value === null;
                    const displayValue = item.value ?? 'Not set';
                    const valueTitle = item.title ?? (item.value ?? undefined);
                    return (
                        <div
                            key={item.key}
                            className={`rsi-profile-item${item.wide ? ' is-wide' : ''}`}
                            data-profile-field={item.key}
                        >
                            <dt className="rsi-profile-item__label">{item.label}</dt>
                            <dd
                                className={`rsi-profile-item__value${isEmpty ? ' is-empty' : ''}`}
                                title={valueTitle}
                            >
                                {displayValue}
                            </dd>
                        </div>
                    );
                })}
            </dl>

            {hasOtherClassWork && !loading && !error && (
                <div className="rsi-scope-bar" role="group" aria-label="Result scope">
                    <button
                        type="button"
                        className={`rsi-scope-pill${activeScope === 'class' ? ' is-active' : ''}`}
                        aria-pressed={activeScope === 'class'}
                        onClick={() => {
                            setResultScope('class');
                            setActivePointIndex(null);
                        }}
                    >
                        This class ({classVisibleResults.length})
                    </button>
                    <button
                        type="button"
                        className={`rsi-scope-pill${activeScope === 'all' ? ' is-active' : ''}`}
                        aria-pressed={activeScope === 'all'}
                        onClick={() => {
                            setResultScope('all');
                            setActivePointIndex(null);
                        }}
                    >
                        All my work ({allVisibleResults.length})
                    </button>
                </div>
            )}

            {loading ? (
                <div className="rsi-skeleton" role="status" aria-label="Loading student activity">
                    <div className="rsi-skeleton__bar is-short" />
                    <div className="rsi-skeleton__bar is-tall" />
                    <div className="rsi-skeleton__bar" />
                    <div className="rsi-skeleton__bar is-short" />
                </div>
            ) : error ? (
                <div className="rsi-error" role="alert">
                    <span>{error}</span>
                    <button
                        type="button"
                        className="tc-btn"
                        onClick={() => setReloadNonce((n) => n + 1)}
                    >
                        <IconRefresh size={14} stroke={1.8} aria-hidden="true" />
                        <span>Retry</span>
                    </button>
                </div>
            ) : (
                <>
                    {/* Section 2 — Ungraded Work Spotlight (only when ungraded items exist) */}
                    {ungradedItems.length > 0 && (
                        <div className="rsi-ungraded" data-testid="rsi-ungraded-spotlight">
                            <div className="rsi-ungraded__head">
                                <span className="rsi-ungraded__title">
                                    <IconAlertCircle size={14} stroke={2} aria-hidden="true" />
                                    <span>
                                        {ungradedItems.length}{' '}
                                        {ungradedItems.length === 1
                                            ? 'ungraded submission'
                                            : 'ungraded submissions'}
                                    </span>
                                </span>
                            </div>
                            <div className="rsi-ungraded__list">
                                {ungradedItems.slice(0, 3).map((item) => (
                                    <div key={item.resultId} className="rsi-ungraded__row">
                                        <div className="rsi-ungraded__info">
                                            <span className="rsi-ungraded__item-title">
                                                {item.testTitle || 'Submission'}
                                            </span>
                                            <span className="rsi-ungraded__item-meta">
                                                {formatSkillDisplay(item)} &middot;{' '}
                                                {formatRelativeTime(item.submittedAt, effectiveNowMs)}
                                            </span>
                                        </div>
                                        <button
                                            type="button"
                                            className="rsi-ungraded__grade-btn"
                                            onClick={() => handleOpenResult(item)}
                                        >
                                            <span>Grade</span>
                                            <IconArrowRight size={12} stroke={2} aria-hidden="true" />
                                        </button>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Section 3 — Compact 3-Metric Hairline Bar (Band/Score · Work · 4C Homework) */}
                    <div className="rsi-kpi-grid" data-testid="rsi-kpi-grid">
                        <div className="rsi-kpi">
                            <span className="rsi-kpi__label">
                                {scoreAnalytics.scale === 'band' ? 'Band' : 'Score'}
                            </span>
                            <div className="rsi-kpi__value-row">
                                <span className="rsi-kpi__value">
                                    {scoreAnalytics.averageLabel}
                                </span>
                                {scoreAnalytics.deltaLabel && (
                                    <span
                                        className={`rsi-kpi__delta is-${scoreAnalytics.deltaDirection}`}
                                        aria-label={`Trend ${scoreAnalytics.deltaLabel}`}
                                    >
                                        {scoreAnalytics.deltaDirection === 'up' && (
                                            <IconTrendingUp size={9} stroke={2.3} aria-hidden="true" />
                                        )}
                                        {scoreAnalytics.deltaDirection === 'down' && (
                                            <IconTrendingDown size={9} stroke={2.3} aria-hidden="true" />
                                        )}
                                        <span>{scoreAnalytics.deltaLabel}</span>
                                    </span>
                                )}
                            </div>
                            <span className="rsi-kpi__sub">
                                {scoreAnalytics.points.length > 0
                                    ? `${scoreAnalytics.points.length} graded`
                                    : 'No grades yet'}
                            </span>
                        </div>

                        <div className="rsi-kpi">
                            <span className="rsi-kpi__label">Work</span>
                            <div className="rsi-kpi__value-row">
                                <span className="rsi-kpi__value">{visibleResults.length}</span>
                            </div>
                            <span
                                className={`rsi-kpi__sub${ungradedItems.length > 0 ? ' is-warm' : ''}`}
                            >
                                {ungradedItems.length > 0
                                    ? `${ungradedItems.length} ungraded`
                                    : visibleResults.length > 0
                                      ? 'All graded'
                                      : 'No work yet'}
                            </span>
                        </div>

                        <div className="rsi-kpi" data-testid="rsi-kpi-homework">
                            <span className="rsi-kpi__label">Homework</span>
                            <div className="rsi-kpi__value-row">
                                <span className="rsi-kpi__value">{homeworkStats.valueLabel}</span>
                            </div>
                            <span
                                className={`rsi-kpi__sub${
                                    homeworkStats.tone === 'danger'
                                        ? ' is-danger'
                                        : homeworkStats.tone === 'sage'
                                          ? ' is-sage'
                                          : ''
                                }`}
                            >
                                {homeworkStats.subCaption}
                            </span>
                        </div>
                    </div>

                    {/* Section 4A — Unified Attendance Ring + Pulse Strip */}
                    {(attendanceData.pulseSessions.length > 0 || attendanceData.hasStats) && (
                        <div className="rsi-section" data-testid="rsi-attendance-pulse">
                            <div className="rsi-section__head">
                                <h4 className="rsi-section__title">Attendance</h4>
                                <span className="rsi-section__caption">
                                    {attendanceData.breakdownLabel}
                                </span>
                            </div>
                            <div className="rsi-attendance-row">
                                <div
                                    className="rsi-attendance-ring"
                                    data-testid="rsi-attendance-ring"
                                    aria-label={`Attendance rate ${attendanceData.rateLabel} (${attendanceData.breakdownLabel})`}
                                >
                                    <svg
                                        width="42"
                                        height="42"
                                        viewBox="0 0 42 42"
                                        aria-hidden="true"
                                    >
                                        <circle
                                            cx="21"
                                            cy="21"
                                            r={RING_RADIUS}
                                            fill="none"
                                            stroke="#efece3"
                                            strokeWidth="3.5"
                                        />
                                        {attendanceData.ratePercent !== null && (
                                            <circle
                                                cx="21"
                                                cy="21"
                                                r={RING_RADIUS}
                                                fill="none"
                                                stroke={attendanceData.ringColor}
                                                strokeWidth="3.5"
                                                strokeLinecap="round"
                                                strokeDasharray={RING_CIRCUMFERENCE.toFixed(2)}
                                                strokeDashoffset={ringOffset.toFixed(2)}
                                                transform="rotate(-90 21 21)"
                                            />
                                        )}
                                    </svg>
                                    <span className="rsi-attendance-ring__text">
                                        {attendanceData.rateLabel}
                                    </span>
                                </div>

                                {attendanceData.pulseSessions.length > 0 && (
                                    <div className="rsi-pulse-row">
                                        {attendanceData.pulseSessions.map((session) => {
                                            const meta = session.status
                                                ? ATTENDANCE_META[session.status]
                                                : null;
                                            const titleLabel = `${formatShortDateKey(session.localDate)} · ${meta ? meta.label : 'Unmarked'}`;
                                            return (
                                                <span
                                                    key={session.occurrenceId}
                                                    className={`rsi-pulse-cell${meta ? ` ${meta.cls}` : ''}`}
                                                    title={titleLabel}
                                                    aria-label={titleLabel}
                                                >
                                                    <span className="rsi-pulse-cell__code">
                                                        {meta ? meta.code : '—'}
                                                    </span>
                                                    <span className="rsi-pulse-cell__date">
                                                        {formatDayMonthCompact(session.localDate)}
                                                    </span>
                                                </span>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Section 4B — Performance Trajectory Area Sparkline */}
                    <div className="rsi-section" data-testid="rsi-trajectory-section">
                        <div className="rsi-section__head">
                            <h4 className="rsi-section__title">Progression</h4>
                            {scoreAnalytics.points.length >= 2 && (
                                <span className="rsi-section__caption">
                                    Last {scoreAnalytics.points.length} graded
                                </span>
                            )}
                        </div>

                        {scoreAnalytics.points.length >= 2 ? (
                            <>
                                {activePoint && (
                                    <div
                                        className="rsi-sparkline-readout"
                                        data-testid="rsi-sparkline-readout"
                                    >
                                        <span className="rsi-sparkline-readout__title">
                                            {activePoint.title} &middot; {activePoint.shortDate}
                                        </span>
                                        <span className="rsi-sparkline-readout__score">
                                            {activePoint.displayValue}
                                        </span>
                                    </div>
                                )}

                                <div className="rsi-sparkline-wrap">
                                    <svg
                                        className="rsi-sparkline-svg"
                                        viewBox={`0 0 ${chartWidth} ${chartHeight}`}
                                        role="img"
                                        aria-label={`Score progression across last ${scoreAnalytics.points.length} graded submissions`}
                                    >
                                        <defs>
                                            <linearGradient
                                                id={gradientId}
                                                x1="0"
                                                y1="0"
                                                x2="0"
                                                y2="1"
                                            >
                                                <stop offset="0%" stopColor="#3f6a58" stopOpacity="0.24" />
                                                <stop offset="100%" stopColor="#3f6a58" stopOpacity="0.01" />
                                            </linearGradient>
                                        </defs>

                                        {/* Baseline & Midline guides */}
                                        <line
                                            x1={padLeft}
                                            y1={padTop}
                                            x2={chartWidth - padRight}
                                            y2={padTop}
                                            stroke="#efece3"
                                            strokeWidth="1"
                                        />
                                        <line
                                            x1={padLeft}
                                            y1={padTop + plotHeight}
                                            x2={chartWidth - padRight}
                                            y2={padTop + plotHeight}
                                            stroke="#e7e3d8"
                                            strokeWidth="1"
                                        />
                                        <text
                                            x={padLeft - 5}
                                            y={padTop + 3}
                                            textAnchor="end"
                                            className="rsi-sparkline__axis-label"
                                        >
                                            {scoreAnalytics.scale === 'band' ? '9' : '100'}
                                        </text>
                                        <text
                                            x={padLeft - 5}
                                            y={padTop + plotHeight + 3}
                                            textAnchor="end"
                                            className="rsi-sparkline__axis-label"
                                        >
                                            0
                                        </text>

                                        {/* Average reference dashed line */}
                                        {avgY !== null && (
                                            <line
                                                x1={padLeft}
                                                y1={avgY}
                                                x2={chartWidth - padRight}
                                                y2={avgY}
                                                stroke="#9aa89d"
                                                strokeWidth="1"
                                                strokeDasharray="3 3"
                                            />
                                        )}

                                        {/* Gradient area fill + smooth trajectory stroke */}
                                        <path d={areaPath} fill={`url(#${gradientId})`} />
                                        <path
                                            d={linePath}
                                            fill="none"
                                            stroke="#3f6a58"
                                            strokeWidth="2.25"
                                            strokeLinecap="round"
                                            strokeLinejoin="round"
                                        />

                                        {/* First & last date axis labels */}
                                        <text
                                            x={padLeft}
                                            y={chartHeight - 3}
                                            textAnchor="start"
                                            className="rsi-sparkline__axis-label"
                                        >
                                            {scoreAnalytics.points[0]?.shortDate}
                                        </text>
                                        <text
                                            x={chartWidth - padRight}
                                            y={chartHeight - 3}
                                            textAnchor="end"
                                            className="rsi-sparkline__axis-label"
                                        >
                                            {scoreAnalytics.points[scoreAnalytics.points.length - 1]?.shortDate}
                                        </text>

                                        {/* Interactive data points */}
                                        {sparkCoords.map(({ x, y, pt }, index) => {
                                            const isActive = index === selectedPointIndex;
                                            return (
                                                <g key={pt.resultId}>
                                                    <circle
                                                        cx={x}
                                                        cy={y}
                                                        r={isActive ? 4.5 : 3}
                                                        fill={isActive ? '#3f6a58' : '#fffefa'}
                                                        stroke="#3f6a58"
                                                        strokeWidth={isActive ? 2 : 1.75}
                                                    />
                                                    <circle
                                                        cx={x}
                                                        cy={y}
                                                        r={11}
                                                        fill="transparent"
                                                        className="rsi-sparkline__hit"
                                                        tabIndex={0}
                                                        role="button"
                                                        aria-label={`${pt.title}, ${pt.shortDate}, ${pt.displayValue}`}
                                                        onMouseEnter={() => setActivePointIndex(index)}
                                                        onFocus={() => setActivePointIndex(index)}
                                                        onClick={() => setActivePointIndex(index)}
                                                        onKeyDown={(event) => {
                                                            if (event.key === 'Enter' || event.key === ' ') {
                                                                event.preventDefault();
                                                                setActivePointIndex(index);
                                                            }
                                                        }}
                                                    />
                                                </g>
                                            );
                                        })}
                                    </svg>
                                </div>
                            </>
                        ) : scoreAnalytics.points.length === 1 ? (
                            <div className="rsi-chart-note">
                                <span>1 graded submission so far — trend appears after 2+ attempts</span>
                                <strong>{scoreAnalytics.points[0].displayValue}</strong>
                            </div>
                        ) : (
                            <div className="rsi-chart-note">
                                <span>No graded submissions yet</span>
                            </div>
                        )}
                    </div>

                    {/* Section 4C — Skill Snapshot Micro-Bars */}
                    {skillBars.length > 0 && (
                        <div className="rsi-section" data-testid="rsi-skills-section">
                            <div className="rsi-section__head">
                                <h4 className="rsi-section__title">Skill Snapshot</h4>
                                <span className="rsi-section__caption">Graded averages</span>
                            </div>
                            <div className="rsi-skills">
                                {skillBars.map((bar) => {
                                    const toneClass =
                                        bar.barPercent >= 70
                                            ? ''
                                            : bar.barPercent >= 50
                                              ? ' is-mid'
                                              : ' is-low';
                                    return (
                                        <div key={bar.skill} className="rsi-skill-row">
                                            <span className="rsi-skill-row__label">
                                                <span>{bar.label}</span>
                                                <span className="rsi-skill-row__count">
                                                    &middot; {bar.count}
                                                </span>
                                            </span>
                                            <span className="rsi-skill-row__track" aria-hidden="true">
                                                <span
                                                    className={`rsi-skill-row__fill${toneClass}`}
                                                    style={{ inlineSize: `${bar.barPercent}%` }}
                                                />
                                            </span>
                                            <span className="rsi-skill-row__value">
                                                {bar.displayValue}
                                            </span>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {/* Section 5 — Latest Submissions Feed */}
                    {teacherId && studentUid ? (
                        <div className="rsi-section" data-testid="rsi-integrity-accommodation">
                            <div className="rsi-section__head">
                                <h4 className="rsi-section__title">Homework Integrity Accommodation</h4>
                            </div>
                            <button
                                type="button"
                                className="rsi-feed__row"
                                aria-pressed={integrityAccommodated}
                                disabled={savingAccommodation}
                                onClick={() => void handleToggleStudentAccommodation()}
                            >
                                <span className="rsi-feed__copy">
                                    <span className="rsi-feed__title">
                                        {integrityAccommodated
                                            ? 'Accommodated on all monitored homework'
                                            : 'Standard monitored homework rules'}
                                    </span>
                                    <span className="rsi-feed__meta">
                                        {integrityAccommodated
                                            ? 'Allows assistive tools/paste and marks teacher reports Accommodated.'
                                            : 'Click to enable accommodation for assistive tools or accessibility needs.'}
                                    </span>
                                </span>
                                <span className={`rsi-feed__badge${integrityAccommodated ? '' : ' is-muted'}`}>
                                    {integrityAccommodated ? 'Active' : 'Off'}
                                </span>
                            </button>
                        </div>
                    ) : null}

                    <div className="rsi-section rsi-section--last" data-testid="rsi-latest-submissions">
                        <div className="rsi-section__head">
                            <h4 className="rsi-section__title">Latest Submissions</h4>
                            {visibleResults.length > 4 && (
                                <span className="rsi-section__caption">
                                    Showing 4 of {visibleResults.length}
                                </span>
                            )}
                        </div>

                        {latestSubmissions.length === 0 ? (
                            <div className="rsi-chart-note">
                                <span>No submissions recorded yet</span>
                            </div>
                        ) : (
                            <div className="rsi-feed">
                                {latestSubmissions.map((row) => {
                                    const isUngraded = needsGrading(rowSignalMap[row.resultId]);
                                    const scoreText = formatResultScoreBadge(row);
                                    return (
                                        <button
                                            key={row.resultId}
                                            type="button"
                                            className="rsi-feed__row"
                                            onClick={() => handleOpenResult(row)}
                                        >
                                            <span className="rsi-feed__copy">
                                                <span className="rsi-feed__title">
                                                    {row.testTitle || 'Submission'}
                                                </span>
                                                <span className="rsi-feed__meta">
                                                    {formatSkillDisplay(row)} &middot;{' '}
                                                    {formatRelativeTime(row.submittedAt, effectiveNowMs)}
                                                </span>
                                            </span>
                                            {isUngraded ? (
                                                <span className="rsi-feed__badge is-needs-grading">
                                                    Needs grading
                                                </span>
                                            ) : scoreText ? (
                                                <span className="rsi-feed__badge">{scoreText}</span>
                                            ) : (
                                                <span className="rsi-feed__badge is-muted">
                                                    Submitted
                                                </span>
                                            )}
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </>
            )}
        </section>
    );
};
