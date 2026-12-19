import React, { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { useAppNavigate } from '../hooks/useAppNavigate';
import { useOpaqueResultNavigation } from '../hooks/useOpaqueResultNavigation';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { useLocation } from 'react-router-dom';
import { WorkspaceLedgerLayout } from '../components/teacher-ui/TeacherPageArchetypes';
import { TeacherStateBlock } from '../components/teacher-ui/TeacherStateBlock';
import { FEATURE_IDS } from '../config/featureRegistry';
import { createTeacherOriginState, readTeacherOriginState } from '../utils/teacherOriginState';
import './TeacherResultsPage.css';
import {
  downloadCSV,
  exportResultsToCSV,
  filterResultsByDateRange,
  getTeacherResults,
} from '../services/resultsService';
import { classifyTeacherResultVisibility } from '../services/resultVisibility.service';

const TeacherResultsDashboard = () => {
  const { user, profile } = useAuth();
  const { navigateTo } = useAppNavigate();
  const { openResultDetail } = useOpaqueResultNavigation();
  const { trackAction } = useFeatureTracking(FEATURE_IDS.results);
  const { state } = useLocation();
  const carrier = readTeacherOriginState(state);
  const restored = carrier?.originRoute === 'TEACHER_RESULTS_DASHBOARD' ? carrier.filters : state?.restoredHistoryContext?.filters;
  const [reload, setReload] = useState(0);

  const [results, setResults] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [selectedSession, setSelectedSession] = useState(restored?.selectedSession || null);

  const [dateFilter, setDateFilter] = useState(restored?.dateFilter || 'all');
  const [customStartDate, setCustomStartDate] = useState(restored?.customStartDate || '');
  const [customEndDate, setCustomEndDate] = useState(restored?.customEndDate || '');
  const [guestFilter, setGuestFilter] = useState(restored?.guestFilter || 'all');

  useEffect(() => {
    let isMounted = true;

    const loadResults = async () => {
      if (!user?.uid || !profile?.role) {
        if (isMounted) {
          setResults([]);
          setIsLoading(false);
        }
        return;
      }

      setIsLoading(true);
      setLoadError('');

      try {
        const filterTeacherId = profile.role === 'super_admin' ? undefined : user.uid;
        const teacherResults = await getTeacherResults(filterTeacherId);

        if (!isMounted) {
          return;
        }

        setResults(Array.isArray(teacherResults) ? teacherResults : []);
      } catch (error) {
        console.error('[TeacherResultsDashboard] Failed to load results:', error);

        if (!isMounted) {
          return;
        }

        setResults([]);
        setLoadError('Failed to load teacher results.');
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    };

    loadResults();

    return () => {
      isMounted = false;
    };
  }, [profile?.role, user?.uid, reload]);

  const filteredSessions = useMemo(() => {
    return results
      .map((session) => {
        const analyticsResults = buildAnalyticsEligibleResults(
          session.results || [],
          profile?.role,
          user?.uid,
        );

        const dateFilteredResults = applyDateFilter(
          analyticsResults,
          dateFilter,
          customStartDate,
          customEndDate,
        );

        const guestFilteredResults = applyGuestFilter(dateFilteredResults, guestFilter);

        if (guestFilteredResults.length === 0) {
          return null;
        }

        return buildAnalyticsSession(session, guestFilteredResults);
      })
      .filter(Boolean);
  }, [
    customEndDate,
    customStartDate,
    dateFilter,
    guestFilter,
    profile?.role,
    results,
    user?.uid,
  ]);

  useEffect(() => {
    if (isLoading || !selectedSession) {
      return;
    }

    const sessionStillVisible = filteredSessions.some(
      (session) => session.sessionCode === selectedSession,
    );

    if (!sessionStillVisible) {
      setSelectedSession(null);
    }
  }, [filteredSessions, selectedSession, isLoading]);

  const totalSessions = filteredSessions.length;
  const totalStudents = filteredSessions.reduce(
    (sum, session) => sum + session.totalStudents,
    0,
  );
  const overallAverage = totalStudents > 0
    ? filteredSessions.reduce(
      (sum, session) => sum + (session.averagePercentage * session.totalStudents),
      0,
    ) / totalStudents
    : 0;

  const handleToggleSession = (sessionCode) => {
    const nextSessionCode = selectedSession === sessionCode ? null : sessionCode;
    setSelectedSession(nextSessionCode);
    trackAction('toggleSessionDetails', {
      source: 'teacher_results_dashboard',
      sessionCode,
      expanded: nextSessionCode === sessionCode,
    });
  };

  const origin = createTeacherOriginState({
    originRoute: 'TEACHER_RESULTS_DASHBOARD',
    originLabel: 'Results',
    filters: { dateFilter, guestFilter, customStartDate, customEndDate, selectedSession: selectedSession || '' },
  });

  const handleViewResult = (result) => {
    if (!result.id) {
      return;
    }

    void openResultDetail(
      result.id,
      { state: origin },
      {
        onBeforeNavigate: () => {
          trackAction('viewResults', {
            source: 'teacher_results_dashboard',
            resultId: result.id,
            sessionCode: result.sessionCode,
            studentId: result.studentId,
          });
        },
      },
    );
  };

  const handleViewHistory = (result) => {
    trackAction('openStudentHistory', {
      source: 'teacher_results_dashboard',
      sessionCode: result.sessionCode,
      studentId: result.studentId,
    });

    navigateTo(
      'TEACHER_STUDENT_HISTORY',
      { studentId: result.studentId },
      { state: origin },
    );
  };

  const handleExportCSV = () => {
    const exportableResults = filteredSessions.flatMap((session) => session.results);
    if (exportableResults.length === 0) {
      return;
    }

    trackAction('exportResultsCsv', {
      source: 'teacher_results_dashboard',
      resultCount: exportableResults.length,
      sessionCount: filteredSessions.length,
    });

    const csv = exportResultsToCSV(exportableResults);
    const filename = `teacher-results-${vietnamDay.format(new Date())}.csv`;
    downloadCSV(csv, filename);
  };

  function changeFilter(setter, value) {
    trackAction('filterSessionResults', { source: 'teacher_results_dashboard' });
    setter(value);
  }

  return (
    <WorkspaceLedgerLayout route="TEACHER_RESULTS_DASHBOARD" pageTitle="Results" documentTitle="Teacher Results"
      mainClassName="session-results"
      topContext={<div className="sr-line">
        <h1>Teacher Results Dashboard</h1>
        <button className="sr-btn is-primary" disabled={!totalStudents || isLoading} onClick={handleExportCSV}>Export CSV</button>
      </div>}
      toolbar={<Filters
        dateFilter={dateFilter} customStartDate={customStartDate} customEndDate={customEndDate} guestFilter={guestFilter}
        onDateFilterChange={value => changeFilter(setDateFilter, value)}
        onGuestFilterChange={value => changeFilter(setGuestFilter, value)}
        onCustomStartDateChange={value => changeFilter(setCustomStartDate, value)}
        onCustomEndDateChange={value => changeFilter(setCustomEndDate, value)}
      />}
    >
      {isLoading ? <TeacherStateBlock variant="loading" title="Loading results" />
        : loadError ? <TeacherStateBlock variant="error" title={loadError} actionLabel="Retry" onAction={() => {
          trackAction('retrySessionResults');
          setReload(count => count + 1);
        }} />
        : <>
          <dl className="sr-stats">
            <div><dt>Sessions</dt><dd data-testid="teacher-results-total-sessions">{totalSessions}</dd></div>
            <div><dt>Students</dt><dd data-testid="teacher-results-total-students">{totalStudents}</dd></div>
            <div><dt>Average</dt><dd data-testid="teacher-results-overall-average">{totalStudents ? overallAverage.toFixed(1) + '%' : '\u2014'}</dd></div>
          </dl>
          {!totalSessions && <TeacherStateBlock variant="empty" title="No results match these filters" />}
          {filteredSessions.map(session => {
            const expanded = selectedSession === session.sessionCode;
            return <section key={session.sessionCode} className="sr-session">
              <div className="sr-line">
                <div>
                  <h2>{session.testTitle || 'Untitled session'}</h2>
                  <small>{session.sessionCode?.startsWith('homework_') ? 'Homework' : !session.sessionCode || session.sessionCode.startsWith('practice_') ? 'Practice' : 'Session ' + session.sessionCode} · {formatSessionMode(session.sessionMode)} · {formatDate(session.createdAt)}</small>
                </div>
                <button className="sr-btn" aria-expanded={expanded} onClick={() => handleToggleSession(session.sessionCode)}>
                  {expanded ? 'Hide Details' : 'View Details'}
                </button>
              </div>
              <dl className="sr-stats sr-summary">
                <div><dt>Students</dt><dd>{session.totalStudents}</dd></div>
                <div><dt>Average</dt><dd>{session.averagePercentage.toFixed(1)}%</dd></div>
                <div><dt>Highest</dt><dd>{formatScore(session.highestScore)}</dd></div>
                <div><dt>Lowest</dt><dd>{formatScore(session.lowestScore)}</dd></div>
              </dl>
              {expanded && session.results.map(result => (
                <div key={result.id || `${result.studentId}-${result.completedAt}`} className="sr-student">
                  <div><strong>{result.studentName}</strong>{result.isGuest && <span className="sr-tag">Guest</span>}
                    <small>{result.studentEmail}</small></div>
                  <div><strong>{result.percentage.toFixed(1)}%</strong><small>{result.correctAnswers}/{result.totalQuestions} correct</small></div>
                  <div className="sr-actions">
                    {result.id && <button className="sr-btn" onClick={() => handleViewResult(result)}>View Result</button>}
                    {!result.isGuest && <button className="sr-btn" onClick={() => handleViewHistory(result)}>History</button>}
                  </div>
                </div>
              ))}
            </section>;
          })}
        </>}
    </WorkspaceLedgerLayout>
  );
};

const vietnamDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });

function buildAnalyticsEligibleResults(results, viewerRole, viewerId) {
  return results.filter((result) => {
    const fallbackTeacherId = viewerRole === 'super_admin'
      ? (result.visibility?.visibilityOwnerTeacherId || viewerId || '')
      : (viewerId || '');

    const verdict = classifyTeacherResultVisibility({
      result,
      teacherId: fallbackTeacherId,
      hasAssignmentAccess: true,
    });

    return verdict.shouldDisplayInTeacherHistory && !verdict.excludeFromAnalytics;
  });
}

function buildAnalyticsSession(session, analyticsResults) {
  const scores = analyticsResults.map((result) => result.score);
  const percentages = analyticsResults.map((result) => result.percentage);
  const averagePercentage = percentages.length > 0
    ? percentages.reduce((sum, value) => sum + value, 0) / percentages.length
    : 0;

  return {
    ...session,
    results: analyticsResults,
    totalStudents: analyticsResults.length,
    averagePercentage,
    highestScore: scores.length > 0 ? Math.max(...scores) : 0,
    lowestScore: scores.length > 0 ? Math.min(...scores) : 0,
  };
}

function applyDateFilter(results, dateFilter, customStartDate, customEndDate) {
  if (dateFilter === 'all') {
    return results;
  }

  const now = new Date();
  if (dateFilter === 'custom') {
    if (!customStartDate || !customEndDate) return results;
    return filterResultsByDateRange(results, new Date(customStartDate + 'T00:00:00+07:00'), new Date(customEndDate + 'T23:59:59.999+07:00'));
  }
  const today = new Date(vietnamDay.format(now) + 'T00:00:00+07:00');
  const days = dateFilter === 'week' ? 7 : dateFilter === 'month' ? 30 : 1;
  return filterResultsByDateRange(results, new Date(today.getTime() - (days - 1) * 86400000), now);
}

function applyGuestFilter(results, guestFilter) {
  if (guestFilter === 'guest') {
    return results.filter((result) => result.isGuest);
  }

  if (guestFilter === 'registered') {
    return results.filter((result) => !result.isGuest);
  }

  return results;
}

function Filters({
  dateFilter,
  customStartDate,
  customEndDate,
  guestFilter,
  onDateFilterChange,
  onCustomStartDateChange,
  onCustomEndDateChange,
  onGuestFilterChange,
}) {
  return (
    <div className="sr-filters">
          <div className="sr-field">
            <label htmlFor="teacher-results-date-filter">
              Date Range
            </label>
            <select
              id="teacher-results-date-filter"
              value={dateFilter}
              onChange={(event) => onDateFilterChange(event.target.value)}
            >
              <option value="all">All Time</option>
              <option value="today">Today</option>
              <option value="week">Last 7 Days</option>
              <option value="month">Last 30 Days</option>
              <option value="custom">Custom Range</option>
            </select>
          </div>

          <div className="sr-field">
            <label htmlFor="teacher-results-guest-filter">
              Student Type
            </label>
            <select
              id="teacher-results-guest-filter"
              value={guestFilter}
              onChange={(event) => onGuestFilterChange(event.target.value)}
            >
              <option value="all">All Students</option>
              <option value="registered">Registered Only</option>
              <option value="guest">Guest Only</option>
            </select>
          </div>

          {dateFilter === 'custom' ? (
            <>
              <div className="sr-field">
                <label htmlFor="teacher-results-date-from">
                  Start Date
                </label>
                <input
                  id="teacher-results-date-from"
                  type="date"
                  value={customStartDate}
                  onChange={(event) => onCustomStartDateChange(event.target.value)}
                />
              </div>
              <div className="sr-field">
                <label htmlFor="teacher-results-date-to">
                  End Date
                </label>
                <input
                  id="teacher-results-date-to"
                  type="date"
                  value={customEndDate}
                  onChange={(event) => onCustomEndDateChange(event.target.value)}
                />
              </div>
            </>
          ) : null}
    </div>
  );
}

function formatScore(value) {
  if (!Number.isFinite(value)) {
    return '0';
  }

  return value % 1 === 0 ? String(value) : value.toFixed(1);
}

function formatDate(timestamp) {
  if (!timestamp) {
    return 'Unknown date';
  }

  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(timestamp));
}

function formatSessionMode(mode) {
  return mode === 'quiz' ? 'Quiz' : 'Test';
}

export default TeacherResultsDashboard;
