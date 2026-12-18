import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StudentLayout } from '../components/layout/StudentLayout';
import { StudentSectionState } from '../components/student/ui';
import { useResolvedStudentShellData } from '../context/StudentShellDataContext';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { useScreenSize } from '../core/platform';
import {
  getAssignedOccurrenceMeta,
  useStudentAgenda,
  type StudentAssignedScheduleOccurrence,
} from '../hooks/useStudentAgenda';
import { FEATURE_IDS } from '../config/featureRegistry';
import { buildRoute } from '../constants/routes';
import {
  getEffectiveHomeworkDueDate,
  isStudentExemptedFromHomework,
} from '../services/homeworkManager';
import {
  VN_UTC_OFFSET_MS,
  addDaysToVietnamDate,
  buildVietnamWeekDays,
  formatMinuteAs24h,
  formatVietnamDateHeading,
  formatVietnamLocalDate,
  formatVietnamShortDate,
  formatVietnamTime24,
  formatVietnamWeekRangeLabel,
  getVietnamStartOfDayUtcMs,
  getVietnamTodayDateKey,
  type AgendaEventType,
  type PersonalAgendaEvent,
  type PersonalAgendaOccurrence,
} from '../services/studentAgenda.service';
import type { StudentMaterialSearchItem } from '../services/studentMaterialSearch.service';
import {
  AgendaEventDetailSheet,
  PersonalEventFormSheet,
  getEventTypeMeta,
} from '../components/student/agenda';
import '../components/student/home/studentHome.css';
import '../components/student/agenda/studentAgenda.css';
import { StudentOverlaySurface } from '../components/student/ui';
import { saveAssignedReminder } from '../services/teacherSchedule.service';
import { toast } from '../components/modern/ToastNotification';

interface AgendaDeadlineEntry {
  kind: 'deadline';
  id: string;
  title: string;
  className: string;
  dueTimeLabel: string;
  dueMs: number;
  dateKey: string;
  status: string;
}

interface AgendaPersonalEntry {
  kind: 'personal';
  id: string;
  occurrence: PersonalAgendaOccurrence;
  event: PersonalAgendaEvent;
  startTimeLabel: string;
  endTimeLabel: string;
  segmentStartMinute: number;
  segmentEndMinute: number;
  isOvernightContinuation?: boolean;
  continuesNextDay?: boolean;
  sortMs: number;
  dateKey: string;
}

interface AgendaAssignedEntry {
  kind: 'assigned';
  segmentStartMinute: number;
  segmentEndMinute: number;
  id: string;
  occurrence: StudentAssignedScheduleOccurrence;
  startTimeLabel: string;
  endTimeLabel: string;
  sortMs: number;
  dateKey: string;
}

type AgendaTimelineEntry = AgendaDeadlineEntry | AgendaPersonalEntry | AgendaAssignedEntry;

const DESKTOP_DEFAULT_START_HOUR = 7;
const DESKTOP_DEFAULT_END_HOUR = 22;
const DESKTOP_HOUR_ROW_PX = 48;
const DESKTOP_MIN_BLOCK_PX = 24;

interface BlockLanePlacement {
  entry: AgendaPersonalEntry | AgendaAssignedEntry;
  topPx: number;
  heightPx: number;
  lane: number;
  laneCount: number;
}

/**
 * Assigns non-overlapping horizontal lanes whenever two blocks' visual footprints
 * (after minimum readable height) would collide — e.g. adjacent 15-minute blocks.
 */
function layoutPersonalBlockLanes(
  entries: (AgendaPersonalEntry | AgendaAssignedEntry)[],
  gridStartMinute: number,
  gridEndMinute: number,
  gridTrackHeightPx: number,
): BlockLanePlacement[] {
  const gridRangeMinutes = Math.max(60, gridEndMinute - gridStartMinute);
  const items = entries
    .map((entry) => {
      const start = Math.max(gridStartMinute, entry.segmentStartMinute);
      const end = Math.min(gridEndMinute, Math.max(start + 1, entry.segmentEndMinute));
      const rawTopPx = ((start - gridStartMinute) / gridRangeMinutes) * gridTrackHeightPx;
      const rawHeightPx = ((end - start) / gridRangeMinutes) * gridTrackHeightPx;
      const heightPx = Math.min(gridTrackHeightPx, Math.max(DESKTOP_MIN_BLOCK_PX, rawHeightPx));
      const topPx = Math.max(0, Math.min(rawTopPx, gridTrackHeightPx - heightPx));
      return { entry, topPx, heightPx, bottomPx: topPx + heightPx };
    })
    .sort((a, b) => a.topPx - b.topPx || b.heightPx - a.heightPx || a.entry.id.localeCompare(b.entry.id));

  const results: BlockLanePlacement[] = [];
  let cluster: Array<{ item: (typeof items)[number]; lane: number }> = [];
  let clusterMaxBottom = -1;
  let laneEndTimes: number[] = [];

  const flushCluster = () => {
    if (cluster.length === 0) return;
    const laneCount = Math.max(1, laneEndTimes.length);
    for (const placed of cluster) {
      results.push({
        entry: placed.item.entry,
        topPx: placed.item.topPx,
        heightPx: placed.item.heightPx,
        lane: placed.lane,
        laneCount,
      });
    }
    cluster = [];
    clusterMaxBottom = -1;
    laneEndTimes = [];
  };

  for (const item of items) {
    if (cluster.length > 0 && item.topPx >= clusterMaxBottom - 0.5) {
      flushCluster();
    }
    let assignedLane = laneEndTimes.findIndex((endPx) => endPx <= item.topPx + 0.5);
    if (assignedLane === -1) {
      assignedLane = laneEndTimes.length;
      laneEndTimes.push(item.bottomPx);
    } else {
      laneEndTimes[assignedLane] = item.bottomPx;
    }
    cluster.push({ item, lane: assignedLane });
    if (item.bottomPx > clusterMaxBottom) {
      clusterMaxBottom = item.bottomPx;
    }
  }
  flushCluster();
  return results;
}

function getVietnamMinuteFromUtcMs(utcMs: number): number {
  const vn = new Date(utcMs + VN_UTC_OFFSET_MS);
  return vn.getUTCHours() * 60 + vn.getUTCMinutes();
}

function snapPointerToVietnamMinute(
  clientY: number,
  rect: DOMRect,
  startMinute: number,
  endMinute: number,
  stepMinutes = 30,
): number {
  const range = Math.max(stepMinutes, endMinute - startMinute);
  if (rect.height <= 0) return 16 * 60;
  const ratio = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
  const raw = startMinute + ratio * range;
  const snapped = Math.round(raw / stepMinutes) * stepMinutes;
  return Math.max(startMinute, Math.min(endMinute - stepMinutes, snapped));
}

function renderEventTypeIcon(eventType: AgendaEventType) {
  switch (eventType) {
    case 'class':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="5" width="18" height="16" rx="2" />
          <path d="M16 3v4M8 3v4M3 10h18" />
        </svg>
      );
    case 'practice':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
        </svg>
      );
    case 'review':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
          <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z" />
        </svg>
      );
    case 'exam_prep':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="8" />
          <path d="M12 8v4l2.5 2.5" />
        </svg>
      );
    case 'study':
    default:
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 18v-6a9 9 0 0 1 18 0v6" />
          <path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z" />
        </svg>
      );
  }
}

function renderDeadlineIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="m10.29 3.86-7.5 13a2 2 0 0 0 1.73 3h15a2 2 0 0 0 1.73-3l-7.5-13a2 2 0 0 0-3.46 0Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  );
}

function renderAssignedClassIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M16 3v4M8 3v4M3 10h18" />
    </svg>
  );
}

function getSafeHttpUrl(raw?: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function buildPersonalSubtitle(
  occurrence: PersonalAgendaOccurrence,
  remindersEnabled: boolean,
): string {
  const parts: string[] = [getEventTypeMeta(occurrence.eventType).label];
  if (remindersEnabled && occurrence.reminderLeadMinutes !== null) {
    parts.push('Reminder');
  }
  if (occurrence.status === 'done') {
    parts.push('Done');
  } else if (occurrence.status === 'skipped') {
    parts.push('Skipped');
  }
  return parts.join(' · ');
}

/**
 * Shared `/student/agenda` route (PRD 0064 SH-10, AG-1..AG-8, NT-2, PR-4).
 *
 * - Phones (`< 768px`): matches `agenda-day-375.png` & `agenda-week-375.png`
 *   (Day mode with 7-day strip + chronological cards; Week mode with chronological day-grouped list).
 * - Desktop (`>= 768px`): Day mode + crisp 7-day chronological Week grid.
 * - Shows read-only effective homework deadline markers AND personal event occurrences in Vietnam time.
 * - `+ Event` and per-day `+` quick-add controls render ONLY when `agendaAvailable === true` (`PR-4`).
 * - Never renders a "manually added" label (`AG-3`, `J6`).
 */
export default function StudentAgendaPage() {
  const { user } = useAuth();
  const { sortedAssignments, isHomeworkLoading, homeworkError, refreshHomeworkData } =
    useResolvedStudentShellData();
  const { navigateTo } = useNavigation('student');
  const { trackAction } = useFeatureTracking(FEATURE_IDS.studentAgenda);
  const { isMobile } = useScreenSize();
  const studentUid = user?.uid || '';

  const {
    capability,
    agenda,
    isLoading: isAgendaLoading,
    error: agendaError,
    refresh: refreshAgenda,
  } = useStudentAgenda(studentUid);

  const [todayKey, setTodayKey] = useState<string>(() => getVietnamTodayDateKey());
  const [weekAnchorKey, setWeekAnchorKey] = useState<string>(() => getVietnamTodayDateKey());
  const [viewMode, setViewMode] = useState<'day' | 'week'>(() => (isMobile ? 'day' : 'week'));
  const [selectedDayKey, setSelectedDayKey] = useState<string>(() => getVietnamTodayDateKey());
  const [vietnamNowMinute, setVietnamNowMinute] = useState<number>(() =>
    getVietnamMinuteFromUtcMs(Date.now()),
  );
  const [hoverSlot, setHoverSlot] = useState<{ dateKey: string; minute: number } | null>(null);
  const [assignedId, setAssignedId] = useState<string | null>(null);
  const selectedAssigned = agenda.assignedOccurrences?.find(
    (item) => item.occurrenceId === assignedId && !item.canceled && item.exceptionKind !== 'off',
  );
  const selectedAssignedMeta = selectedAssigned ? getAssignedOccurrenceMeta(selectedAssigned) : null;
  const selectedAssignedClassHref = selectedAssignedMeta?.classId
    ? buildRoute('STUDENT_CLASS_DETAIL', { classId: selectedAssignedMeta.classId })
    : null;
  const selectedAssignedMeetingUrl = getSafeHttpUrl(selectedAssigned?.classSchedule?.meetingUrl);
  const [savingReminder, setSavingReminder] = useState(false);
  const openAssigned = (item: StudentAssignedScheduleOccurrence) => {
    trackAction('openAssignedEventDetail');
    setAssignedId(item.occurrenceId);
  };
  const todayKeyRef = useRef(todayKey);
  todayKeyRef.current = todayKey;

  useEffect(() => {
    const timer = window.setInterval(() => {
      const nowMs = Date.now();
      setVietnamNowMinute(getVietnamMinuteFromUtcMs(nowMs));
      const liveToday = getVietnamTodayDateKey(nowMs);
      const prevToday = todayKeyRef.current;
      if (liveToday !== prevToday) {
        todayKeyRef.current = liveToday;
        setTodayKey(liveToday);
        setSelectedDayKey((prevSelected) => (prevSelected === prevToday ? liveToday : prevSelected));
        setWeekAnchorKey((prevAnchor) => (prevAnchor === prevToday ? liveToday : prevAnchor));
      }
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // Overlay state
  const [formOpen, setFormOpen] = useState(false);
  const [formInitialDate, setFormInitialDate] = useState<string>(todayKey);
  const [formInitialStartMinute, setFormInitialStartMinute] = useState<number | null>(null);
  const [editingTarget, setEditingTarget] = useState<{
    event: PersonalAgendaEvent;
    occurrence: PersonalAgendaOccurrence;
  } | null>(null);
  const [detailOccurrenceId, setDetailOccurrenceId] = useState<string | null>(null);
  const addEventBtnRef = useRef<HTMLButtonElement | null>(null);
  const dayTabRef = useRef<HTMLButtonElement | null>(null);
  const weekTabRef = useRef<HTMLButtonElement | null>(null);

  const weekDays = useMemo(
    () => buildVietnamWeekDays(weekAnchorKey, todayKey),
    [todayKey, weekAnchorKey],
  );
  const weekRangeLabel = useMemo(() => formatVietnamWeekRangeLabel(weekDays), [weekDays]);

  const eventsById = useMemo(() => {
    const map = new Map<string, PersonalAgendaEvent>();
    for (const ev of agenda.events) {
      map.set(ev.eventId, ev);
    }
    return map;
  }, [agenda.events]);

  const { entriesByDateKey, pastDeadlines } = useMemo(() => {
    const startOfTodayMs = getVietnamStartOfDayUtcMs(todayKey);
    const map = new Map<string, AgendaTimelineEntry[]>();
    const past: AgendaDeadlineEntry[] = [];

    const pushEntry = (dateKey: string, entry: AgendaTimelineEntry) => {
      const list = map.get(dateKey) ?? [];
      list.push(entry);
      map.set(dateKey, list);
    };

    // 1. Read-only effective homework deadlines (never block time slots — AG-1, AG-6)
    for (const item of sortedAssignments) {
      if (!item.homework) continue;
      if (studentUid && isStudentExemptedFromHomework(item.homework, studentUid)) continue;
      const effectiveDueDate = studentUid
        ? getEffectiveHomeworkDueDate(item.homework, studentUid)
        : item.homework.scheduling?.dueDate;
      if (typeof effectiveDueDate !== 'number' || !Number.isFinite(effectiveDueDate)) continue;

      const target = item.homework.target;
      const targetLabel =
        target && 'className' in target && target.className
          ? target.className
          : target && 'courseName' in target && target.courseName
            ? target.courseName
            : 'Homework deadline';

      const dateKey = formatVietnamLocalDate(effectiveDueDate);
      const entry: AgendaDeadlineEntry = {
        kind: 'deadline',
        id: item.homework.id,
        title: item.homework.title || item.homework.materialTitle || 'Untitled assignment',
        className: targetLabel,
        dueTimeLabel: formatVietnamTime24(effectiveDueDate),
        dueMs: effectiveDueDate,
        dateKey,
        status: item.status,
      };
      pushEntry(dateKey, entry);

      if (effectiveDueDate < startOfTodayMs) {
        past.push(entry);
      }
    }

    // 2. Student-owned personal event occurrences (AG-1, AG-3)
    for (const occ of agenda.occurrences) {
      if (occ.canceled) continue;
      const ev = eventsById.get(occ.eventId) ?? {
        eventId: occ.eventId,
        studentId: occ.studentId,
        title: occ.title,
        eventType: occ.eventType,
        notes: occ.notes,
        timeZone: occ.timeZone,
        localDate: occ.localDate,
        startMinute: occ.startMinute,
        durationMinutes: occ.durationMinutes,
        recurrence: { frequency: 'none' as const },
        linkedMaterial: occ.linkedMaterial,
        reminderLeadMinutes: occ.reminderLeadMinutes,
        canceled: occ.canceled,
        createdAtMs: occ.createdAtMs,
        updatedAtMs: occ.updatedAtMs,
      };
      const rawEndMinute = occ.startMinute + occ.durationMinutes;
      const crossesMidnight = rawEndMinute > 1440;
      const firstDayEnd = crossesMidnight ? 1440 : rawEndMinute;
      pushEntry(occ.localDate, {
        kind: 'personal',
        id: occ.occurrenceId,
        occurrence: occ,
        event: ev,
        startTimeLabel: formatMinuteAs24h(occ.startMinute),
        endTimeLabel: crossesMidnight ? '24:00' : formatMinuteAs24h(firstDayEnd),
        segmentStartMinute: occ.startMinute,
        segmentEndMinute: firstDayEnd,
        continuesNextDay: crossesMidnight,
        sortMs: occ.startAtMs,
        dateKey: occ.localDate,
      });

      // Overnight continuation onto the next Vietnam calendar day (AG-3)
      if (crossesMidnight) {
        const nextDateKey = addDaysToVietnamDate(occ.localDate, 1);
        const spillEndMinute = Math.min(1440, rawEndMinute - 1440);
        if (nextDateKey && spillEndMinute > 0) {
          pushEntry(nextDateKey, {
            kind: 'personal',
            id: `${occ.occurrenceId}__cont`,
            occurrence: occ,
            event: ev,
            startTimeLabel: '00:00',
            endTimeLabel: formatMinuteAs24h(spillEndMinute),
            segmentStartMinute: 0,
            segmentEndMinute: spillEndMinute,
            isOvernightContinuation: true,
            sortMs: getVietnamStartOfDayUtcMs(nextDateKey),
            dateKey: nextDateKey,
          });
        }
      }
    }

    for (const occ of agenda.assignedOccurrences ?? []) {
      if (occ.canceled || occ.exceptionKind === 'off') continue;
      pushEntry(occ.localDate, {
        kind: 'assigned',
        segmentStartMinute: occ.startMinute, segmentEndMinute: occ.startMinute + occ.durationMinutes,
        id: occ.occurrenceId,
        occurrence: occ,
        startTimeLabel: formatMinuteAs24h(occ.startMinute),
        endTimeLabel: formatMinuteAs24h(Math.min(1440, occ.startMinute + occ.durationMinutes)),
        sortMs: occ.startAtMs,
        dateKey: occ.localDate,
      });
    }

    for (const list of map.values()) {
      list.sort((a, b) => {
        const timeA = a.kind === 'deadline' ? a.dueMs : a.sortMs;
        const timeB = b.kind === 'deadline' ? b.dueMs : b.sortMs;
        if (timeA !== timeB) return timeA - timeB;
        if (a.kind !== b.kind) return a.kind === 'deadline' ? 1 : -1;
        return a.id.localeCompare(b.id);
      });
    }

    past.sort((a, b) => b.dueMs - a.dueMs);
    return { entriesByDateKey: map, pastDeadlines: past };
  }, [agenda.assignedOccurrences, agenda.occurrences, eventsById, sortedAssignments, studentUid, todayKey]);

  const selectedDay = weekDays.find((d) => d.dateKey === selectedDayKey) ?? weekDays[0];
  const selectedDayEntries = entriesByDateKey.get(selectedDay.dateKey) ?? [];

  const detailOccurrence = useMemo(
    () => agenda.occurrences.find((occ) => occ.occurrenceId === detailOccurrenceId) ?? null,
    [agenda.occurrences, detailOccurrenceId],
  );
  const detailEvent = useMemo(
    () => (detailOccurrence ? eventsById.get(detailOccurrence.eventId) ?? null : null),
    [detailOccurrence, eventsById],
  );

  const openHomework = (id: string, bucket: 'current' | 'past' = 'current') => {
    trackAction('openHomeworkFromAgenda', { homeworkId: id, bucket });
    navigateTo(
      'STUDENT_HOMEWORK_DETAIL',
      { homeworkId: id },
      {
        reason: bucket === 'past' ? 'agenda_past_deadline_open' : 'agenda_deadline_open',
        state: {
          returnContext: {
            route: 'STUDENT_AGENDA',
            originLabel: 'Agenda',
          },
        },
      },
    );
  };

  const openCreateForm = (targetDateKey: string, startMinute?: number) => {
    trackAction('openCreatePersonalEvent', {
      date: targetDateKey,
      ...(typeof startMinute === 'number' ? { startMinute } : {}),
    });
    setEditingTarget(null);
    setFormInitialDate(targetDateKey);
    setFormInitialStartMinute(typeof startMinute === 'number' ? startMinute : null);
    setFormOpen(true);
  };

  const openDetail = (entry: AgendaPersonalEntry) => {
    trackAction('openPersonalEventDetail', {
      eventId: entry.event.eventId,
      occurrenceId: entry.occurrence.occurrenceId,
    });
    setDetailOccurrenceId(entry.occurrence.occurrenceId);
  };

  const handleShiftWeek = (deltaDays: number) => {
    const nextAnchor = addDaysToVietnamDate(weekAnchorKey, deltaDays) ?? weekAnchorKey;
    trackAction('navigateAgendaWeek', { direction: deltaDays < 0 ? 'prev' : 'next' });
    setWeekAnchorKey(nextAnchor);
    setSelectedDayKey(nextAnchor);
  };

  const handleJumpToday = () => {
    const liveToday = getVietnamTodayDateKey();
    trackAction('navigateAgendaWeek', { direction: 'today' });
    setTodayKey(liveToday);
    setWeekAnchorKey(liveToday);
    setSelectedDayKey(liveToday);
  };

  const handleViewTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    let nextMode: 'day' | 'week' | null = null;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      nextMode = viewMode === 'day' ? 'week' : 'day';
    } else if (event.key === 'Home') {
      nextMode = 'day';
    } else if (event.key === 'End') {
      nextMode = 'week';
    }
    if (!nextMode) return;
    event.preventDefault();
    if (nextMode !== viewMode) {
      trackAction('switchAgendaViewMode', { mode: nextMode });
      setViewMode(nextMode);
    }
    if (nextMode === 'day') {
      dayTabRef.current?.focus();
    } else {
      weekTabRef.current?.focus();
    }
  };

  const handleOpenLinkedMaterial = (
    item: StudentMaterialSearchItem,
    launchTarget: { readonly materialId: string; readonly query?: Record<string, string> },
  ) => {
    setDetailOccurrenceId(null);
    navigateTo(
      'STUDENT_PRACTICE',
      { materialId: launchTarget.materialId },
      {
        query: launchTarget.query,
        reason: 'agenda_linked_material_open',
        state: {
          context: { type: 'self_study', source: { type: 'library', id: item.materialId, name: item.title } },
          returnContext: {
            route: 'STUDENT_AGENDA',
            originLabel: 'Agenda',
          },
        },
      },
    );
  };

  const renderTimelineCard = (entry: AgendaTimelineEntry) => {
    if (entry.kind === 'deadline') {
      return (
        <button
          key={`hw-${entry.id}`}
          type="button"
          className="student-agenda-page__card"
          onClick={() => openHomework(entry.id)}
          data-testid={`agenda-deadline-card-${entry.id}`}
        >
          <span className="student-agenda-page__card-time">
            <strong>{entry.dueTimeLabel}</strong>
            <small>Due</small>
          </span>
          <span className="student-agenda-page__card-icon" aria-hidden="true">
            {renderDeadlineIcon()}
          </span>
          <span className="student-agenda-page__card-body">
            <strong>{entry.title}</strong>
            <small>Homework deadline · {entry.className}</small>
          </span>
          <span className="student-agenda-page__card-chev" aria-hidden="true">›</span>
        </button>
      );
    }

    if (entry.kind === 'assigned') {
      const assignedMeta = getAssignedOccurrenceMeta(entry.occurrence);
      return (
        <button
          key={`assigned-${entry.id}`}
          type="button"
          onClick={() => openAssigned(entry.occurrence)}
          className="student-agenda-page__card student-agenda-page__card--personal"
          data-testid={`agenda-assigned-card-${entry.id}`}
        >
          <span className="student-agenda-page__card-time">
            <strong>{entry.startTimeLabel}</strong>
            <small>{entry.endTimeLabel}</small>
          </span>
          <span className="student-agenda-page__card-icon" aria-hidden="true">
            {renderAssignedClassIcon()}
          </span>
          <span className="student-agenda-page__card-body">
            <span className="student-agenda-page__card-title-row">
              <strong>{entry.occurrence.title}</strong>
              {assignedMeta.badge && (
                <span className={`${assignedMeta.badge.pillClass} student-agenda-inline-pill`}>
                  {assignedMeta.badge.label}
                </span>
              )}
            </span>
            <small>{assignedMeta.subtitle}</small>
          </span>
          <span className="student-agenda-page__card-chev" aria-hidden="true">›</span>
        </button>
      );
    }

    const typeMeta = getEventTypeMeta(entry.occurrence.eventType);
    const subtitle = buildPersonalSubtitle(entry.occurrence, capability.remindersEnabled);
    const statusClass =
      entry.occurrence.status === 'done'
        ? 'student-agenda-page__card--done'
        : entry.occurrence.status === 'skipped'
          ? 'student-agenda-page__card--skipped'
          : '';

    return (
      <button
        key={`ev-${entry.id}`}
        type="button"
        className={`student-agenda-page__card student-agenda-page__card--personal ${statusClass}`}
        onClick={() => openDetail(entry)}
        data-testid={
          entry.isOvernightContinuation
            ? `agenda-personal-card-cont-${entry.occurrence.occurrenceId}`
            : `agenda-personal-card-${entry.occurrence.occurrenceId}`
        }
      >
        <span className="student-agenda-page__card-time">
          <strong>{entry.startTimeLabel}</strong>
          <small>{entry.endTimeLabel}</small>
        </span>
        <span className={`student-agenda-page__card-icon ${typeMeta.toneClass}`} aria-hidden="true">
          {renderEventTypeIcon(entry.occurrence.eventType)}
        </span>
        <span className="student-agenda-page__card-body">
          <strong>{entry.occurrence.title}</strong>
          <small>{subtitle}</small>
        </span>
        <span className="student-agenda-page__card-chev" aria-hidden="true">›</span>
      </button>
    );
  };

  // Compute visible desktop hour bounds dynamically so early/late/overnight personal events are never clipped
  const { gridStartHour, gridEndHour, gridHours } = useMemo(() => {
    let minHour = DESKTOP_DEFAULT_START_HOUR;
    let maxHour = DESKTOP_DEFAULT_END_HOUR;
    const daysToScan = viewMode === 'week' ? weekDays : [selectedDay];
    for (const day of daysToScan) {
      const entries = entriesByDateKey.get(day.dateKey) ?? [];
      for (const entry of entries) {
        if (entry.kind === 'personal' || entry.kind === 'assigned') {
          const startMinute = entry.kind === 'assigned' ? entry.occurrence.startMinute : entry.segmentStartMinute;
          const endMinute = entry.kind === 'assigned' ? entry.occurrence.startMinute + entry.occurrence.durationMinutes : entry.segmentEndMinute;
          const startH = Math.floor(startMinute / 60);
          const endH = Math.ceil(endMinute / 60);
          if (startH < minHour) minHour = Math.max(0, startH);
          if (endH > maxHour) maxHour = Math.min(24, endH);
        }
      }
    }
    const hours: number[] = [];
    for (let h = minHour; h <= maxHour; h += 1) {
      hours.push(h);
    }
    return { gridStartHour: minHour, gridEndHour: maxHour, gridHours: hours };
  }, [entriesByDateKey, selectedDay, viewMode, weekDays]);

  const gridStartMinute = gridStartHour * 60;
  const gridEndMinute = gridEndHour * 60;
  const gridRangeMinutes = Math.max(60, gridEndMinute - gridStartMinute);
  const gridTrackHeightPx = (gridEndHour - gridStartHour) * DESKTOP_HOUR_ROW_PX;

  const weekHasDeadlines = useMemo(
    () =>
      weekDays.some((day) =>
        (entriesByDateKey.get(day.dateKey) ?? []).some((entry) => entry.kind === 'deadline'),
      ),
    [entriesByDateKey, weekDays],
  );

  const renderInteractiveTrack = (
    day: (typeof weekDays)[number],
    entries: AgendaTimelineEntry[],
    mode: 'week' | 'day',
  ) => {
    const personalEntries = entries.filter((e): e is AgendaPersonalEntry => e.kind === 'personal');
    const assignedEntries = entries.filter((e): e is AgendaAssignedEntry => e.kind === 'assigned');
    const deadlineEntries = entries.filter((e): e is AgendaDeadlineEntry => e.kind === 'deadline');
    const showNowLine =
      day.isToday && vietnamNowMinute >= gridStartMinute && vietnamNowMinute <= gridEndMinute;
    const nowTopPct = ((vietnamNowMinute - gridStartMinute) / gridRangeMinutes) * 100;
    const activeHover =
      capability.agendaAvailable && hoverSlot && hoverSlot.dateKey === day.dateKey
        ? hoverSlot
        : null;
    const hoverDurationMinutes = activeHover
      ? Math.max(15, Math.min(60, gridEndMinute - activeHover.minute))
      : 60;

    // Cluster close deadlines (within 16px hit-area height) into side-by-side non-overlapping segments
    const deadlineItems = deadlineEntries
      .map((entry) => {
        const dueMinute = getVietnamMinuteFromUtcMs(entry.dueMs);
        const clamped = Math.max(gridStartMinute, Math.min(gridEndMinute, dueMinute));
        const topPx = ((clamped - gridStartMinute) / gridRangeMinutes) * gridTrackHeightPx;
        return { entry, topPx };
      })
      .sort((a, b) => a.topPx - b.topPx || a.entry.id.localeCompare(b.entry.id));

    const deadlineClusters: Array<Array<{ entry: AgendaDeadlineEntry; topPx: number }>> = [];
    for (const item of deadlineItems) {
      const lastCluster = deadlineClusters[deadlineClusters.length - 1];
      if (lastCluster && item.topPx - lastCluster[lastCluster.length - 1].topPx < 16) {
        lastCluster.push(item);
      } else {
        deadlineClusters.push([item]);
      }
    }

    // Assign non-overlapping horizontal lanes for visually colliding short blocks
    const placedBlocks = layoutPersonalBlockLanes(
      [...personalEntries, ...assignedEntries],
      gridStartMinute,
      gridEndMinute,
      gridTrackHeightPx,
    );

    return (
      <div
        className={`student-agenda-grid__track ${day.isToday ? 'student-agenda-grid__track--today' : ''} ${capability.agendaAvailable ? 'student-agenda-grid__track--interactive' : ''}`}
        style={{ height: gridTrackHeightPx }}
        data-testid={`agenda-track-${day.dateKey}`}
        onMouseMove={(event) => {
          if (!capability.agendaAvailable) return;
          if ((event.target as HTMLElement).closest('button')) {
            setHoverSlot((prev) => (prev?.dateKey === day.dateKey ? null : prev));
            return;
          }
          const minute = snapPointerToVietnamMinute(
            event.clientY,
            event.currentTarget.getBoundingClientRect(),
            gridStartMinute,
            gridEndMinute,
            30,
          );
          setHoverSlot((prev) =>
            prev && prev.dateKey === day.dateKey && prev.minute === minute
              ? prev
              : { dateKey: day.dateKey, minute },
          );
        }}
        onMouseLeave={() => {
          setHoverSlot((prev) => (prev?.dateKey === day.dateKey ? null : prev));
        }}
        onClick={(event) => {
          if (!capability.agendaAvailable) return;
          if ((event.target as HTMLElement).closest('button')) return;
          const minute = snapPointerToVietnamMinute(
            event.clientY,
            event.currentTarget.getBoundingClientRect(),
            gridStartMinute,
            gridEndMinute,
            30,
          );
          openCreateForm(day.dateKey, minute);
        }}
      >
        {/* Subtle hover ghost pill clamped strictly within the grid track */}
        {activeHover && (
          <div
            className="student-agenda-grid__ghost"
            style={{
              top: `${((activeHover.minute - gridStartMinute) / gridRangeMinutes) * 100}%`,
              height: `${(hoverDurationMinutes / gridRangeMinutes) * 100}%`,
            }}
            aria-hidden="true"
          >
            <span>+ {formatMinuteAs24h(activeHover.minute)}</span>
          </div>
        )}

        {/* Live Vietnam current-time line on Today */}
        {showNowLine && (
          <div
            className="student-agenda-grid__now-line"
            style={{ top: `${nowTopPct}%` }}
            aria-hidden="true"
          />
        )}

        {/* Read-only homework deadline hairlines — split side-by-side when within 16px hit height */}
        {deadlineClusters.flatMap((cluster) => {
          const count = cluster.length;
          return cluster.map(({ entry, topPx }, idx) => (
            <button
              key={`line-hw-${entry.id}`}
              type="button"
              className="student-agenda-grid__deadline-line"
              style={{
                top: `${topPx}px`,
                left: `calc(${(idx / count) * 100}% + 2px)`,
                right: 'auto',
                width: `calc(${100 / count}% - 4px)`,
              }}
              onClick={() => openHomework(entry.id)}
              title={`Homework deadline · ${entry.title} · Due ${entry.dueTimeLabel}`}
              aria-label={`Homework deadline: ${entry.title}, due ${entry.dueTimeLabel}`}
              data-testid={`agenda-deadline-line-${entry.id}`}
            >
              {mode === 'day' && (
                <span className="student-agenda-grid__deadline-tag">
                  Due {entry.dueTimeLabel} · {entry.title}
                </span>
              )}
            </button>
          ));
        })}

        {/* Proportional student-owned personal event blocks with non-overlapping visual lanes */}
        {placedBlocks.map(({ entry, topPx, heightPx, lane, laneCount }) => {
          const laneStyle: React.CSSProperties =
            laneCount > 1
              ? {
                  top: `${topPx}px`,
                  height: `${heightPx}px`,
                  left: `calc(${(lane / laneCount) * 100}% + 3px)`,
                  right: 'auto',
                  width: `calc(${100 / laneCount}% - 6px)`,
                }
              : {
                  top: `${topPx}px`,
                  height: `${heightPx}px`,
                };

          if (entry.kind === 'assigned') {
            const assignedMeta = getAssignedOccurrenceMeta(entry.occurrence);
            const ariaBadge = assignedMeta.badge ? `, ${assignedMeta.badge.label}` : '';
            return (
              <button
                key={`assigned-${entry.id}`}
                type="button"
                onClick={() => openAssigned(entry.occurrence)}
                className="student-agenda-grid__block student-agenda-grid__block--class"
                style={laneStyle}
                aria-label={`${entry.occurrence.title}, ${entry.startTimeLabel} to ${entry.endTimeLabel}, ${assignedMeta.kindLabel.toLowerCase()}${ariaBadge}`}
                data-testid={`agenda-assigned-block-${entry.id}`}
              >
                <span className="student-agenda-grid__block-time-row">
                  <span className="student-agenda-grid__block-time">
                    {entry.startTimeLabel}–{entry.endTimeLabel}
                  </span>
                  {assignedMeta.badge && (
                    <span className={`${assignedMeta.badge.pillClass} student-agenda-grid__block-badge`}>
                      {assignedMeta.badge.label}
                    </span>
                  )}
                </span>
                <span className="student-agenda-grid__block-title">{entry.occurrence.title}</span>
                <span className="student-agenda-grid__block-meta">{assignedMeta.subtitle}</span>
              </button>
            );
          }
          const isClass = entry.occurrence.eventType === 'class';
          const segmentMinutes = entry.segmentEndMinute - entry.segmentStartMinute;
          const isCompact = segmentMinutes <= 45 || heightPx < 44;
          const subtitle = buildPersonalSubtitle(entry.occurrence, capability.remindersEnabled);
          const timeText = entry.isOvernightContinuation
            ? `cont. 00:00–${entry.endTimeLabel}`
            : entry.continuesNextDay
              ? `${entry.startTimeLabel}–24:00 →`
              : `${entry.startTimeLabel}–${entry.endTimeLabel}`;
          return (
            <button
              key={`blk-${entry.id}`}
              type="button"
              className={`student-agenda-grid__block ${isClass ? 'student-agenda-grid__block--class' : 'student-agenda-grid__block--personal'} ${entry.occurrence.status === 'done' ? 'student-agenda-grid__block--done' : ''} ${entry.occurrence.status === 'skipped' ? 'student-agenda-grid__block--skipped' : ''} ${isCompact ? 'student-agenda-grid__block--compact' : ''}`}
              style={laneStyle}
              onClick={() => openDetail(entry)}
              data-testid={
                mode === 'week'
                  ? entry.isOvernightContinuation
                    ? `agenda-week-personal-cont-${entry.occurrence.occurrenceId}`
                    : `agenda-week-personal-chip-${entry.occurrence.occurrenceId}`
                  : entry.isOvernightContinuation
                    ? `agenda-day-block-cont-${entry.occurrence.occurrenceId}`
                    : `agenda-day-block-${entry.occurrence.occurrenceId}`
              }
              aria-label={`${entry.occurrence.title}, ${timeText}, ${subtitle}`}
            >
              <span className="student-agenda-grid__block-time">
                {timeText}
                {capability.remindersEnabled && entry.occurrence.reminderLeadMinutes !== null && (
                  <span className="student-agenda-grid__block-bell" title="In-app reminder armed" aria-hidden="true">
                    · 🔔
                  </span>
                )}
              </span>
              <span className="student-agenda-grid__block-title">{entry.occurrence.title}</span>
              {!isCompact && (
                <span className="student-agenda-grid__block-meta">{subtitle}</span>
              )}
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <StudentLayout mobileTitle="Agenda">
      <div
        className={`student-agenda-page ${!isMobile ? 'student-agenda-page--wide' : ''}`}
        data-testid="student-agenda-page"
      >
        {!isMobile ? (
          /* Desktop compact unified editorial toolbar (no < Home, no stretched phone bar) */
          <header className="student-agenda-desktop-toolbar">
            <div className="student-agenda-desktop-toolbar__title-group">
              <h1 className="student-heading-display student-agenda-page__title">
                Your study agenda
              </h1>
              <p className="student-agenda-page__sub">
                {weekRangeLabel} · Vietnam local time
              </p>
            </div>

            <div
              className="student-agenda-desktop-toolbar__segmented"
              role="tablist"
              aria-label="Agenda view mode"
              onKeyDown={handleViewTabKeyDown}
            >
              <button
                ref={dayTabRef}
                id="agenda-tab-day"
                type="button"
                role="tab"
                aria-selected={viewMode === 'day'}
                aria-controls="agenda-tabpanel"
                tabIndex={viewMode === 'day' ? 0 : -1}
                className={`student-agenda-desktop-toolbar__seg-btn ${viewMode === 'day' ? 'student-agenda-desktop-toolbar__seg-btn--active' : ''}`}
                onClick={() => {
                  trackAction('switchAgendaViewMode', { mode: 'day' });
                  setViewMode('day');
                }}
              >
                Day
              </button>
              <button
                ref={weekTabRef}
                id="agenda-tab-week"
                type="button"
                role="tab"
                aria-selected={viewMode === 'week'}
                aria-controls="agenda-tabpanel"
                tabIndex={viewMode === 'week' ? 0 : -1}
                className={`student-agenda-desktop-toolbar__seg-btn ${viewMode === 'week' ? 'student-agenda-desktop-toolbar__seg-btn--active' : ''}`}
                onClick={() => {
                  trackAction('switchAgendaViewMode', { mode: 'week' });
                  setViewMode('week');
                }}
              >
                Week
              </button>
            </div>

            <div className="student-agenda-desktop-toolbar__actions">
              <div className="student-agenda-page__week-nav" role="group" aria-label="Navigate weeks">
                <button
                  type="button"
                  className="student-agenda-page__nav-btn"
                  onClick={() => handleShiftWeek(-7)}
                  aria-label="Previous week"
                >
                  ‹ Prev
                </button>
                <button
                  type="button"
                  className="student-agenda-page__nav-btn"
                  onClick={handleJumpToday}
                >
                  Today
                </button>
                <button
                  type="button"
                  className="student-agenda-page__nav-btn"
                  onClick={() => handleShiftWeek(7)}
                  aria-label="Next week"
                >
                  Next ›
                </button>
              </div>

              {capability.agendaAvailable && (
                <button
                  ref={addEventBtnRef}
                  type="button"
                  className="student-agenda-page__add-btn"
                  onClick={() => openCreateForm(selectedDay.dateKey)}
                  data-testid="agenda-add-event-btn"
                >
                  <span aria-hidden="true">+</span> Event
                </button>
              )}
            </div>
          </header>
        ) : (
          /* Phone compact header + Day/Week switcher + action bar (agenda-day-375.png & agenda-week-375.png) */
          <>
            <header className="student-agenda-page__header">
              <div className="student-agenda-page__header-row">
                <div>
                  <h1 className="student-heading-display student-agenda-page__title">
                    Your study agenda
                  </h1>
                  <p className="student-agenda-page__sub">
                    {weekRangeLabel} · Vietnam local time
                  </p>
                </div>

                <div className="student-agenda-page__week-nav" role="group" aria-label="Navigate weeks">
                  <button
                    type="button"
                    className="student-agenda-page__nav-btn"
                    onClick={() => handleShiftWeek(-7)}
                    aria-label="Previous week"
                  >
                    ‹ Prev
                  </button>
                  <button
                    type="button"
                    className="student-agenda-page__nav-btn"
                    onClick={handleJumpToday}
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    className="student-agenda-page__nav-btn"
                    onClick={() => handleShiftWeek(7)}
                    aria-label="Next week"
                  >
                    Next ›
                  </button>
                </div>
              </div>
            </header>

            <div
              className="student-agenda-page__segmented"
              role="tablist"
              aria-label="Agenda view mode"
              onKeyDown={handleViewTabKeyDown}
            >
              <button
                ref={dayTabRef}
                id="agenda-tab-day"
                type="button"
                role="tab"
                aria-selected={viewMode === 'day'}
                aria-controls="agenda-tabpanel"
                tabIndex={viewMode === 'day' ? 0 : -1}
                className={`student-agenda-page__seg-btn ${viewMode === 'day' ? 'student-agenda-page__seg-btn--active' : ''}`}
                onClick={() => {
                  trackAction('switchAgendaViewMode', { mode: 'day' });
                  setViewMode('day');
                }}
              >
                Day
              </button>
              <button
                ref={weekTabRef}
                id="agenda-tab-week"
                type="button"
                role="tab"
                aria-selected={viewMode === 'week'}
                aria-controls="agenda-tabpanel"
                tabIndex={viewMode === 'week' ? 0 : -1}
                className={`student-agenda-page__seg-btn ${viewMode === 'week' ? 'student-agenda-page__seg-btn--active' : ''}`}
                onClick={() => {
                  trackAction('switchAgendaViewMode', { mode: 'week' });
                  setViewMode('week');
                }}
              >
                Week
              </button>
            </div>

            <div className="student-agenda-page__action-bar">
              <p className="student-agenda-page__action-caption">
                {capability.agendaAvailable
                  ? 'Classes, deadlines, and your study blocks'
                  : 'Classes and deadlines are view-only'}
              </p>
              {capability.agendaAvailable && (
                <button
                  ref={addEventBtnRef}
                  type="button"
                  className="student-agenda-page__add-btn"
                  onClick={() => openCreateForm(selectedDay.dateKey)}
                  data-testid="agenda-add-event-btn"
                >
                  <span aria-hidden="true">+</span> Event
                </button>
              )}
            </div>
          </>
        )}

        {agendaError && (
          <StudentSectionState
            kind="error"
            title="Could not sync agenda"
            message={agendaError}
            onRetry={() => {
              void refreshAgenda({ forceCapability: true });
            }}
          />
        )}

        <div
          id="agenda-tabpanel"
          role="tabpanel"
          aria-labelledby={viewMode === 'week' ? 'agenda-tab-week' : 'agenda-tab-day'}
        >
        {isHomeworkLoading && sortedAssignments.length === 0 && isAgendaLoading ? (
          <StudentSectionState kind="loading" title="Loading your study agenda" rows={4} />
        ) : homeworkError && sortedAssignments.length === 0 ? (
          <StudentSectionState
            kind="error"
            title="Could not load deadlines"
            message={homeworkError}
            onRetry={() => {
              void refreshHomeworkData();
            }}
          />
        ) : !isMobile && viewMode === 'week' ? (
          /* Desktop Interactive Hourly Week Calendar (>= 768px) */
          <section
            className="student-agenda-calendar"
            aria-label="Weekly study schedule"
            data-testid="agenda-desktop-week-grid"
          >
            {/* 8-column day header row */}
            <div className="student-agenda-grid__header">
              <div className="student-agenda-grid__tz">GMT+7</div>
              {weekDays.map((day) => (
                <div
                  key={`head-${day.dateKey}`}
                  className={`student-agenda-grid__day-head ${day.isToday ? 'student-agenda-grid__day-head--today' : ''}`}
                >
                  <button
                    type="button"
                    className="student-agenda-grid__day-btn"
                    onClick={() => {
                      setSelectedDayKey(day.dateKey);
                      setViewMode('day');
                    }}
                    aria-label={`Open day view for ${day.fullLabel}`}
                  >
                    <span className="student-agenda-grid__dow">{day.dow}</span>
                    <span className="student-agenda-grid__num">{day.dayNum}</span>
                  </button>
                  {capability.agendaAvailable && (
                    <button
                      type="button"
                      className="student-agenda-desktop-col__add"
                      aria-label={`Add event on ${day.fullLabel}`}
                      onClick={() => openCreateForm(day.dateKey)}
                    >
                      +
                    </button>
                  )}
                </div>
              ))}
            </div>

            {/* Quiet read-only Homework Deadlines band (never occupies time slots — AG-6) */}
            {weekHasDeadlines && (
              <div className="student-agenda-grid__deadlines-row" aria-label="Homework deadlines this week">
                <div className="student-agenda-grid__deadlines-label">Due</div>
                {weekDays.map((day) => {
                  const dayDeadlines = (entriesByDateKey.get(day.dateKey) ?? []).filter(
                    (e): e is AgendaDeadlineEntry => e.kind === 'deadline',
                  );
                  return (
                    <div key={`dl-${day.dateKey}`} className="student-agenda-grid__deadlines-cell">
                      {dayDeadlines.map((dl) => (
                        <button
                          key={`chip-hw-${dl.id}`}
                          type="button"
                          className="student-agenda-grid__deadline-pill"
                          onClick={() => openHomework(dl.id)}
                          data-testid={`agenda-deadline-card-${dl.id}`}
                          title={`${dl.title} · Due ${dl.dueTimeLabel} (${dl.className})`}
                        >
                          <span className="student-agenda-grid__deadline-pill-time">{dl.dueTimeLabel}</span>
                          <span className="student-agenda-grid__deadline-pill-title">{dl.title}</span>
                        </button>
                      ))}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Hourly interactive canvas */}
            <div className="student-agenda-grid__body">
              <div
                className="student-agenda-grid__axis"
                style={{ height: gridTrackHeightPx }}
                aria-hidden="true"
              >
                {gridHours.map((hour, idx) => (
                  <span
                    key={hour}
                    style={{ top: `${(idx / (gridHours.length - 1)) * 100}%` }}
                  >
                    {`${String(hour).padStart(2, '0')}:00`}
                  </span>
                ))}
              </div>
              {weekDays.map((day) => (
                <React.Fragment key={`col-${day.dateKey}`}>
                  {renderInteractiveTrack(day, entriesByDateKey.get(day.dateKey) ?? [], 'week')}
                </React.Fragment>
              ))}
            </div>

            <div className="student-agenda-calendar__footer">
              <div className="student-home-agenda__legend" style={{ borderTop: 0, paddingTop: 0 }}>
                <span className="student-home-agenda__legend-item">
                  <span className="student-home-agenda__legend-swatch student-home-agenda__legend-swatch--class" />
                  Class
                </span>
                <span className="student-home-agenda__legend-item">
                  <span className="student-home-agenda__legend-swatch student-home-agenda__legend-swatch--study" />
                  Personal study
                </span>
                <span className="student-home-agenda__legend-item">
                  <span className="student-home-agenda__legend-swatch student-home-agenda__legend-swatch--deadline" />
                  Homework deadline
                </span>
              </div>
              <span className="student-agenda-calendar__hint">
                {capability.agendaAvailable
                  ? 'Click any open time slot to plan a block · Click a day header for Day view'
                  : 'Classes and homework deadlines are view-only'}
              </span>
            </div>
          </section>
        ) : !isMobile && viewMode === 'day' ? (
          /* Desktop 2-Column Interactive Day View (>= 768px) */
          <div
            className="student-agenda-day-split"
            data-testid="agenda-desktop-day-view"
          >
            <section
              className="student-agenda-calendar student-agenda-calendar--day"
              aria-label={`Timeline for ${selectedDay.fullLabel}`}
            >
              <div className="student-agenda-day-split__head">
                <div className="student-agenda-grid__tz">GMT+7</div>
                <div className="student-agenda-day-split__head-title">
                  <strong>{selectedDay.fullLabel}</strong>
                  {selectedDay.isToday && <span className="student-agenda-day-split__today-pill">Today</span>}
                </div>
                {capability.agendaAvailable && (
                  <span className="student-agenda-calendar__hint">Click any free slot to add</span>
                )}
              </div>

              <div className="student-agenda-grid__body student-agenda-grid__body--single">
                <div
                  className="student-agenda-grid__axis"
                  style={{ height: gridTrackHeightPx }}
                  aria-hidden="true"
                >
                  {gridHours.map((hour, idx) => (
                    <span
                      key={hour}
                      style={{ top: `${(idx / (gridHours.length - 1)) * 100}%` }}
                    >
                      {`${String(hour).padStart(2, '0')}:00`}
                    </span>
                  ))}
                </div>
                {renderInteractiveTrack(selectedDay, selectedDayEntries, 'day')}
              </div>
            </section>

            <aside className="student-agenda-day-rail" aria-label="Day summary">
              <div className="student-agenda-day-rail__card">
                <div className="student-home-days" role="group" aria-label="Choose a day">
                  {weekDays.map((day) => {
                    const hasItems = (entriesByDateKey.get(day.dateKey)?.length ?? 0) > 0;
                    const isSelected = day.dateKey === selectedDay.dateKey;
                    return (
                      <button
                        key={day.dateKey}
                        type="button"
                        aria-pressed={isSelected}
                        aria-label={day.fullLabel}
                        className={`student-home-day-btn ${isSelected ? 'student-home-day-btn--selected' : ''}`}
                        onClick={() => setSelectedDayKey(day.dateKey)}
                      >
                        <span className="student-home-day-btn__dow">{day.dow}</span>
                        <span className="student-home-day-btn__num">{day.dayNum}</span>
                        <span
                          className={`student-home-day-btn__dot ${hasItems ? '' : 'student-home-day-btn__dot--empty'}`}
                          aria-hidden="true"
                        />
                      </button>
                    );
                  })}
                </div>

                <h2 className="student-heading-section student-agenda-day-rail__heading">
                  {selectedDay.fullLabel}
                </h2>

                {selectedDayEntries.length === 0 ? (
                  <p className="student-agenda-day-rail__empty">
                    {capability.agendaAvailable
                      ? `Open day — click any time slot on the timeline or + Event to plan a study block.`
                      : `Nothing scheduled for ${selectedDay.isToday ? 'today' : selectedDay.fullLabel}.`}
                  </p>
                ) : (
                  <div className="student-agenda-page__cards">
                    {selectedDayEntries.map(renderTimelineCard)}
                  </div>
                )}

                <div className="student-home-agenda__legend" style={{ marginTop: 12 }}>
                  <span className="student-home-agenda__legend-item">
                    <span className="student-home-agenda__legend-swatch student-home-agenda__legend-swatch--class" />
                    Class
                  </span>
                  <span className="student-home-agenda__legend-item">
                    <span className="student-home-agenda__legend-swatch student-home-agenda__legend-swatch--study" />
                    Personal study
                  </span>
                  <span className="student-home-agenda__legend-item">
                    <span className="student-home-agenda__legend-swatch student-home-agenda__legend-swatch--deadline" />
                    Deadline
                  </span>
                </div>
              </div>
            </aside>
          </div>
        ) : viewMode === 'day' ? (
          /* Phone Day view (< 768px — agenda-day-375.png, AG-2) */
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="student-home-days" role="group" aria-label="Choose a day">
              {weekDays.map((day) => {
                const hasItems = (entriesByDateKey.get(day.dateKey)?.length ?? 0) > 0;
                const isSelected = day.dateKey === selectedDay.dateKey;
                return (
                  <button
                    key={day.dateKey}
                    type="button"
                    aria-pressed={isSelected}
                    aria-label={day.fullLabel}
                    className={`student-home-day-btn ${isSelected ? 'student-home-day-btn--selected' : ''}`}
                    onClick={() => setSelectedDayKey(day.dateKey)}
                  >
                    <span className="student-home-day-btn__dow">{day.dow}</span>
                    <span className="student-home-day-btn__num">{day.dayNum}</span>
                    <span
                      className={`student-home-day-btn__dot ${hasItems ? '' : 'student-home-day-btn__dot--empty'}`}
                      aria-hidden="true"
                    />
                  </button>
                );
              })}
            </div>

            <section className="student-agenda-page__day-section" aria-label={selectedDay.fullLabel}>
              <h2 className="student-heading-section student-agenda-page__day-heading">
                {selectedDay.fullLabel}
              </h2>

              {selectedDayEntries.length === 0 ? (
                <div className="student-agenda-page__empty-card student-agenda-page__empty-card--actionable">
                  <span>
                    {`Nothing scheduled for ${selectedDay.isToday ? 'today' : selectedDay.fullLabel}.`}
                  </span>
                  {capability.agendaAvailable && (
                    <button
                      type="button"
                      className="student-btn"
                      onClick={() => openCreateForm(selectedDay.dateKey)}
                      data-testid="agenda-empty-day-add-btn"
                    >
                      + Plan a study block
                    </button>
                  )}
                </div>
              ) : (
                <div className="student-agenda-page__cards">
                  {selectedDayEntries.map(renderTimelineCard)}
                </div>
              )}
            </section>
          </div>
        ) : (
          /* Phone chronological day-grouped Week list (< 768px — agenda-week-375.png, AG-2) */
          <div
            className="student-agenda-page__week-list"
            data-testid="agenda-mobile-week-list"
          >
            {weekDays.map((day) => {
              const items = entriesByDateKey.get(day.dateKey) ?? [];
              return (
                <section
                  key={day.dateKey}
                  className={`student-agenda-page__week-group ${items.length === 0 ? 'student-agenda-page__week-group--free' : ''}`}
                  aria-label={day.fullLabel}
                >
                  <div className="student-agenda-page__week-head">
                    <div className="student-agenda-page__week-label">
                      <span className={day.isToday ? 'student-agenda-page__week-today' : ''}>
                        {day.fullLabel}
                        {day.isToday ? ' · Today' : ''}
                        {items.length === 0 ? ' · free' : ''}
                      </span>
                    </div>
                    {capability.agendaAvailable && (
                      <button
                        type="button"
                        className="student-agenda-page__week-quick-add"
                        aria-label={`Add event on ${day.fullLabel}`}
                        onClick={() => openCreateForm(day.dateKey)}
                      >
                        +
                      </button>
                    )}
                  </div>

                  {items.length > 0 && (
                    <div className="student-agenda-page__cards">
                      {items.map(renderTimelineCard)}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
        </div>

        <p className="student-agenda-page__footnote">
          Class sessions and deadlines are read-only. Your study blocks are personal. Live joinable sessions appear on Home.
        </p>

        {pastDeadlines.length > 0 && (
          <details className="student-agenda-page__past">
            <summary>
              Past deadlines ({pastDeadlines.length})
            </summary>
            <div className="student-agenda-page__cards" style={{ marginTop: 10 }}>
              {pastDeadlines.slice(0, 12).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="student-agenda-page__card student-agenda-page__card--past"
                  onClick={() => openHomework(item.id, 'past')}
                >
                  <span className="student-agenda-page__card-time">
                    <strong>{item.dueTimeLabel}</strong>
                    <small>{formatVietnamShortDate(item.dateKey)}</small>
                  </span>
                  <span className="student-agenda-page__card-body">
                    <strong>{item.title}</strong>
                    <small>{item.className}</small>
                  </span>
                  <span className="student-agenda-page__card-chev" aria-hidden="true">›</span>
                </button>
              ))}
            </div>
          </details>
        )}
      </div>

      {/* Personal Event Create / Edit Sheet */}
      {capability.agendaAvailable && (
        <PersonalEventFormSheet
          open={formOpen}
          isMobile={isMobile}
          studentId={studentUid}
          remindersEnabled={capability.remindersEnabled}
          reminderPreferences={agenda.reminderPreferences}
          existingOccurrences={agenda.occurrences}
          initialDate={formInitialDate}
          initialStartMinute={formInitialStartMinute}
          editingEvent={editingTarget?.event ?? null}
          editingOccurrence={editingTarget?.occurrence ?? null}
          returnFocusTo={addEventBtnRef}
          onClose={() => {
            setFormOpen(false);
            setEditingTarget(null);
            setFormInitialStartMinute(null);
          }}
          onSaved={() => {
            void refreshAgenda();
          }}
          onTrackAction={(action, metadata) => trackAction(action, metadata)}
        />
      )}

      {/* Personal Event Inspect / Status / Linked Material Sheet */}
      <AgendaEventDetailSheet
        open={Boolean(detailOccurrence && detailEvent)}
        isMobile={isMobile}
        studentId={studentUid}
        agendaAvailable={capability.agendaAvailable}
        remindersEnabled={capability.remindersEnabled}
        event={detailEvent}
        occurrence={detailOccurrence}
        onClose={() => setDetailOccurrenceId(null)}
        onEdit={(ev, occ) => {
          trackAction('openEditPersonalEvent', {
            eventId: ev.eventId,
            occurrenceId: occ.occurrenceId,
          });
          setDetailOccurrenceId(null);
          setEditingTarget({ event: ev, occurrence: occ });
          setFormInitialDate(occ.localDate);
          setFormInitialStartMinute(null);
          setFormOpen(true);
        }}
        onUpdated={() => {
          void refreshAgenda();
        }}
        onOpenLinkedMaterial={handleOpenLinkedMaterial}
        onTrackAction={(action, metadata) => trackAction(action, metadata)}
      />
      <StudentOverlaySurface
        open={Boolean(selectedAssigned)}
        onClose={() => setAssignedId(null)}
        variant={isMobile ? 'bottom-sheet' : 'slide-over'}
        title={selectedAssigned?.title ?? 'Scheduled event'}
        description={selectedAssignedMeta?.isClassSession ? 'Class session' : 'Assigned by your teacher'}
        testId="assigned-event-detail-sheet"
        footer={
          selectedAssignedMeta?.classId && selectedAssignedClassHref ? (
            <a
              href={selectedAssignedClassHref}
              className="student-btn student-btn--primary student-agenda-assigned-detail__open-class"
              data-testid="agenda-assigned-open-class-link"
              onClick={(event) => {
                event.preventDefault();
                const targetClassId = selectedAssignedMeta.classId;
                if (!targetClassId) return;
                trackAction('openClassFromAgenda', { classId: targetClassId });
                setAssignedId(null);
                navigateTo(
                  'STUDENT_CLASS_DETAIL',
                  { classId: targetClassId },
                  {
                    reason: 'agenda_class_session_open',
                    state: {
                      returnContext: {
                        route: 'STUDENT_AGENDA',
                        originLabel: 'Agenda',
                      },
                    },
                  },
                );
              }}
            >
              Open class →
            </a>
          ) : undefined
        }
      >
        {selectedAssigned && selectedAssignedMeta && (
          <div className="student-agenda-assigned-detail">
            {selectedAssignedMeta.badge && (
              <div className="student-agenda-assigned-detail__badge-row">
                <span className={selectedAssignedMeta.badge.pillClass}>
                  {selectedAssignedMeta.badge.label}
                </span>
                {selectedAssignedMeta.movedFromLabel && (
                  <span className="student-agenda-assigned-detail__moved-from">
                    {selectedAssignedMeta.movedFromLabel}
                  </span>
                )}
              </div>
            )}

            <dl className="student-agenda-detail__meta-list">
              <div className="student-agenda-detail__meta-row">
                <dt>Date</dt>
                <dd>{formatVietnamDateHeading(selectedAssigned.localDate)}</dd>
              </div>
              <div className="student-agenda-detail__meta-row">
                <dt>Time</dt>
                <dd>
                  {formatMinuteAs24h(selectedAssigned.startMinute)} –{' '}
                  {formatMinuteAs24h(Math.min(1440, selectedAssigned.startMinute + selectedAssigned.durationMinutes))}{' '}
                  ({selectedAssigned.durationMinutes} min · Vietnam time)
                </dd>
              </div>
              <div className="student-agenda-detail__meta-row">
                <dt>Teacher</dt>
                <dd>{selectedAssigned.teacherName ?? 'Teacher'}</dd>
              </div>
              <div className="student-agenda-detail__meta-row">
                <dt>{selectedAssignedMeta.isClassSession ? 'Class' : 'Group'}</dt>
                <dd>{selectedAssigned.audienceLabel}</dd>
              </div>
              {selectedAssigned.classSchedule?.location && (
                <div className="student-agenda-detail__meta-row">
                  <dt>Location</dt>
                  <dd>{selectedAssigned.classSchedule.location}</dd>
                </div>
              )}
              {selectedAssignedMeetingUrl && (
                <div className="student-agenda-detail__meta-row">
                  <dt>Meeting link</dt>
                  <dd>
                    <a
                      href={selectedAssignedMeetingUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="student-agenda-assigned-detail__meeting-link"
                    >
                      Join meeting
                    </a>
                  </dd>
                </div>
              )}
              {selectedAssigned.exceptionReason && (
                <div className="student-agenda-detail__meta-row">
                  <dt>Note</dt>
                  <dd>{selectedAssigned.exceptionReason}</dd>
                </div>
              )}
            </dl>

            {selectedAssigned.conflictTeacherName && (
              <p role="status" className="student-agenda-assigned-detail__overlap">
                Overlaps with {selectedAssigned.conflictTeacherName}
              </p>
            )}

            <label>
              Reminder
              <select
                value={selectedAssigned.reminderLeadMinutes == null ? '' : String(selectedAssigned.reminderLeadMinutes)}
                onChange={async (event) => {
                  const value = event.target.value === '' ? null : Number(event.target.value);
                  try {
                    setSavingReminder(true);
                    trackAction('updateAssignedReminder');
                    await saveAssignedReminder(studentUid, selectedAssigned.occurrenceId, value);
                    await refreshAgenda();
                    toast.success('Reminder updated.');
                  } catch (error) {
                    toast.error(error instanceof Error ? error.message : 'Could not update reminder.');
                  } finally { setSavingReminder(false); }
                }}
                disabled={savingReminder || selectedAssigned.startAtMs < Date.now()}
                aria-label="Reminder for assigned event"
              >
                <option value="">Off</option>
                <option value="5">5 minutes before</option>
                <option value="15">15 minutes before</option>
                <option value="30">30 minutes before</option>
              </select>
            </label>
          </div>
        )}
      </StudentOverlaySurface>
    </StudentLayout>
  );
}
