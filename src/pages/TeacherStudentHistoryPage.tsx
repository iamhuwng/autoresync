import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { IconChartBar, IconFlame, IconMedal, IconRefresh, IconTrophy } from '@tabler/icons-react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { buildRoute } from '../constants/routes';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { BandScoreProgress } from '../components/results/BandScoreProgress';
import { ResultFilters } from '../components/results/ResultFilters';
import { RecordDetailLayout } from '../components/teacher-ui/TeacherPageArchetypes';
import { TeacherMetricStrip } from '../components/teacher-ui/TeacherMetricStrip';
import { TeacherStateBlock } from '../components/teacher-ui/TeacherStateBlock';
import { useAuth } from '../hooks/useAuth';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { useStudentDataAccessCheck } from '../hooks/useOwnershipCheck';
import { getTeacherStudentResults, TestResultRecord } from '../services/testResults.service';
import { classifyTeacherResultVisibility } from '../services/resultVisibility.service';
import { ResultFilters as FilterType } from '../types/results.types';
import { calculateAverageScore, calculateBandProgression, calculateSkillBreakdown, calculateStudyStreak, findBestScore } from '../utils/progressCalculations';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import { buildOriginBackLabel, createTeacherOriginState, readTeacherOriginState } from '../utils/teacherOriginState';
import { StudentHistoryRow } from './teacher-student-history/StudentHistoryRow';
import './TeacherStudentHistoryPage.css';

const ITEMS_PER_PAGE = 20;
const LazyProgressLineChart = lazyWithRetry(() => import('../components/results/ProgressLineChart').then((module) => ({ default: module.ProgressLineChart })));
const LazySkillRadarChart = lazyWithRetry(() => import('../components/results/SkillRadarChart').then((module) => ({ default: module.SkillRadarChart })));

export const TeacherStudentHistoryPage: React.FC = () => {
    const { user, loading: authLoading, logout } = useAuth();
    const { studentId } = useParams<{ studentId: string }>();
    const location = useLocation();
    const navigate = useNavigate();
    const originState = useMemo(() => readTeacherOriginState(location.state), [location.state]);
    const { trackAction } = useFeatureTracking('results');
    const { allowed: canViewStudent, loading: ownershipLoading } = useStudentDataAccessCheck(studentId);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [rawResults, setRawResults] = useState<TestResultRecord[]>([]);
    const [studentName, setStudentName] = useState('Student');
    const [filters, setFilters] = useState<FilterType>({ scoreMin: 0, scoreMax: 100 });
    const [currentPage, setCurrentPage] = useState(1);
    const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
    const [reloadNonce, setReloadNonce] = useState(0);
    const hadHistoryAccessRef = useRef(false);
    const historyAccessStudentIdRef = useRef<string | undefined>();

    useEffect(() => {
        hadHistoryAccessRef.current = false;
        historyAccessStudentIdRef.current = undefined;
        setRawResults([]);
        setStudentName('Student');
        setFilters({ scoreMin: 0, scoreMax: 100 });
        setCurrentPage(1);
        setExpandedIds(new Set());
        setError(null);
        setLoading(true);
        if (!studentId) setLoading(false);
    }, [studentId]);

    useEffect(() => {
        setCurrentPage(1);
    }, [filters, rawResults]);

    useEffect(() => {
        let active = true;
        const load = async () => {
            if (authLoading || ownershipLoading) return;
            if (!studentId) {
                setError('Student ID missing.');
                setLoading(false);
                return;
            }
            if (!canViewStudent) {
                setRawResults([]);
                setExpandedIds(new Set());
                setStudentName('Student');
                setError(null);
                setLoading(false);
                return;
            }
            if (!user?.uid) {
                setError('Teacher authentication required.');
                setLoading(false);
                setRawResults([]);
                return;
            }
            setLoading(true);
            setError(null);
            try {
                const results = await getTeacherStudentResults(user.uid, studentId, undefined, {
                    hasAssignmentAccess: canViewStudent,
                });
                if (!active) return;
                const visibleResults = results
                    .filter((result) => classifyTeacherResultVisibility({
                        result,
                        teacherId: user.uid,
                        hasAssignmentAccess: canViewStudent,
                    }).shouldDisplayInTeacherHistory)
                    .sort((left, right) => (right.submittedAt || 0) - (left.submittedAt || 0));
                hadHistoryAccessRef.current = true;
                historyAccessStudentIdRef.current = studentId;
                setRawResults(visibleResults);
                setStudentName(visibleResults[0]?.studentName || 'Student');
                setLoading(false);
            } catch (fetchError) {
                if (!active) return;
                console.error('Failed to load history:', fetchError);
                setError('Failed to load student history.');
                setLoading(false);
                setRawResults([]);
            }
        };
        void load();
        return () => { active = false; };
    }, [authLoading, canViewStudent, ownershipLoading, reloadNonce, studentId, user?.uid]);

    const filteredResults = useMemo(() => rawResults.filter((result) => {
        if (filters.testType && result.testType !== filters.testType) return false;
        if (filters.skill && result.testSkill !== filters.skill) return false;
        if (filters.dateFrom && result.submittedAt < filters.dateFrom) return false;
        if (filters.dateTo && result.submittedAt > filters.dateTo) return false;
        if (filters.scoreMin !== undefined && result.percentage < filters.scoreMin) return false;
        if (filters.scoreMax !== undefined && result.percentage > filters.scoreMax) return false;
        return true;
    }), [filters, rawResults]);

    const analyticsResults = useMemo(() => user?.uid
        ? filteredResults.filter((result) => {
            const verdict = classifyTeacherResultVisibility({ result, teacherId: user.uid, hasAssignmentAccess: canViewStudent });
            return verdict.shouldDisplayInTeacherHistory && !verdict.excludeFromAnalytics;
        })
        : [], [canViewStudent, filteredResults, user?.uid]);
    const best = useMemo(() => findBestScore(analyticsResults), [analyticsResults]);
    const average = useMemo(() => calculateAverageScore(analyticsResults), [analyticsResults]);
    const stats = { totalTests: analyticsResults.length, avgScore: average.percentage, avgBand: average.bandScore, streak: calculateStudyStreak(analyticsResults) };
    const chartData = useMemo(() => ({ progress: calculateBandProgression(analyticsResults), skills: calculateSkillBreakdown(analyticsResults) }), [analyticsResults]);
    const totalPages = Math.max(1, Math.ceil(filteredResults.length / ITEMS_PER_PAGE));
    const page = Math.min(currentPage, totalPages);
    const pageResults = filteredResults.slice((page - 1) * ITEMS_PER_PAGE, page * ITEMS_PER_PAGE);
    const hasFilters = Boolean(filters.testType || filters.skill || filters.dateFrom || filters.dateTo || filters.scoreMin !== 0 || filters.scoreMax !== 100);
    const isReady = !authLoading && !ownershipLoading && !loading && Boolean(user?.uid) && canViewStudent && !error;

    const goBack = () => {
        if (originState) {
            navigate(buildRoute(originState.originRoute, originState.originParams), { state: createTeacherOriginState(originState) });
            return;
        }
        navigate(buildRoute('TEACHER_STUDENTS'));
    };
    const openResult = (result: TestResultRecord) => {
        trackAction('viewResults', { source: 'teacher_student_history', resultId: result.resultId, studentId: result.studentId, sessionCode: result.sessionCode });
        navigate(buildRoute('RESULT_DETAIL', { resultId: result.resultId }));
    };
    const resetFilters = () => setFilters({ scoreMin: 0, scoreMax: 100 });
    const toggleExpanded = (resultId: string) => setExpandedIds((current) => {
        const next = new Set(current);
        if (next.has(resultId)) next.delete(resultId);
        else next.add(resultId);
        return next;
    });

    let body: React.ReactNode;
    if (authLoading || ownershipLoading || loading) {
        body = <TeacherStateBlock variant="loading" title="Loading student history..." />;
    } else if (!user?.uid) {
        body = <TeacherStateBlock variant="error" title="Teacher authentication required." actionLabel="Back to Students" onAction={goBack} />;
    } else if (!canViewStudent) {
        body = <TeacherStateBlock variant="error" title={hadHistoryAccessRef.current && historyAccessStudentIdRef.current === studentId ? 'Access revoked' : 'Access denied'} actionLabel="Back to Students" onAction={goBack} />;
    } else if (error) {
        body = <TeacherStateBlock variant="error" title={error} actionLabel="Retry" onAction={() => setReloadNonce((value) => value + 1)} secondaryActionLabel="Back to Students" onSecondaryAction={goBack} />;
    } else {
        body = (
            <>
                <TeacherMetricStrip className="teacher-history-metrics" ariaLabel="Student history metrics" items={[
                    { id: 'total', label: 'Total Tests', value: stats.totalTests, icon: <IconChartBar size={18} />, testId: 'teacher-history-total-tests' },
                    { id: 'average', label: 'Avg Band Score', value: stats.avgBand, note: `${stats.avgScore}% avg accuracy`, icon: <IconMedal size={18} />, testId: 'teacher-history-average-band' },
                    { id: 'best', label: 'Best Result', value: best ? `${best.percentage}% (${best.bandScore})` : 'N/A', icon: <IconTrophy size={18} />, testId: 'teacher-history-best-result' },
                    { id: 'streak', label: 'Latest Streak', value: `${stats.streak} Days`, icon: <IconFlame size={18} />, testId: 'teacher-history-streak' },
                ]} />
                {analyticsResults.length > 0 && (
                    <div className="teacher-history-charts">
                        <ErrorBoundary fallback={<TeacherStateBlock variant="error" title="Band Score History unavailable" compact />}>
                            <Suspense fallback={<TeacherStateBlock variant="loading" title="Loading charts..." compact />}>
                                <LazyProgressLineChart data={chartData.progress} title="Band Score History" />
                            </Suspense>
                        </ErrorBoundary>
                        <div className="teacher-history-chart-stack">
                            <BandScoreProgress currentBand={stats.avgBand} targetBand={7} />
                            <ErrorBoundary fallback={<TeacherStateBlock variant="error" title="Skill Breakdown unavailable" compact />}>
                                <Suspense fallback={<TeacherStateBlock variant="loading" title="Loading skill breakdown..." compact />}>
                                    <LazySkillRadarChart data={chartData.skills} />
                                </Suspense>
                            </ErrorBoundary>
                        </div>
                    </div>
                )}
                <ResultFilters filters={filters} results={rawResults} onChange={setFilters} onClear={resetFilters} />
                <div className="teacher-history-list">
                    <div className="teacher-history-list__heading"><h2>History ({filteredResults.length})</h2></div>
                    {pageResults.length === 0 ? (
                        <TeacherStateBlock variant="empty" title={rawResults.length === 0 ? 'No visible test results for this student yet.' : 'No results found matching your filters.'} actionLabel={hasFilters ? 'Clear Filters' : undefined} onAction={hasFilters ? resetFilters : undefined} />
                    ) : pageResults.map((result) => (
                        <StudentHistoryRow key={result.resultId} result={result} isExpanded={expandedIds.has(result.resultId)} onToggle={() => toggleExpanded(result.resultId)} onViewDetails={() => openResult(result)} />
                    ))}
                </div>
                {totalPages > 1 && (
                    <div className="teacher-history-pagination">
                        <button type="button" disabled={page === 1} onClick={() => setCurrentPage((value) => Math.max(1, value - 1))}>Previous</button>
                        <span>Page {page} of {totalPages}</span>
                        <button type="button" disabled={page === totalPages} onClick={() => setCurrentPage((value) => Math.min(totalPages, value + 1))}>Next</button>
                    </div>
                )}
            </>
        );
    }

    return (
        <RecordDetailLayout
            route="TEACHER_STUDENT_HISTORY"
            pageTitle="Student History"
            documentTitle={`${studentName === 'Student' ? 'Student History' : `${studentName} — Student History`} — LuyenTap`}
            breadcrumbs={[
                { label: 'Home', route: 'TEACHER_HOME' },
                { label: 'Students', route: 'TEACHER_STUDENTS' },
                { label: isReady ? studentName : 'Student History' },
            ]}
            backLabel={(isReady || loading) && user?.uid ? buildOriginBackLabel(originState, 'Students') : undefined}
            onBack={goBack}
            onLogout={async () => { await logout(); navigate(buildRoute('LOGIN'), { replace: true }); }}
            masthead={isReady ? <><h2 className="teacher-history-masthead-title">{studentName}'s History</h2><div className="teacher-history-meta"><span>{filteredResults.length} visible results</span><span>{analyticsResults.length} assigned results</span></div></> : undefined}
            actions={isReady ? <button type="button" className="teacher-history-refresh" onClick={() => setReloadNonce((value) => value + 1)}><IconRefresh size={15} /> Refresh</button> : undefined}
        >
            <div className="teacher-history-content">{body}</div>
        </RecordDetailLayout>
    );
};

export default TeacherStudentHistoryPage;
