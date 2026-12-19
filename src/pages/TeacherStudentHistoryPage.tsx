import React, { useEffect, useMemo, useRef, useState } from 'react';
import { IconRefresh } from '@tabler/icons-react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { FEATURE_IDS } from '../config/featureRegistry';
import { buildRoute } from '../constants/routes';
import { ResultFilters } from '../components/results/ResultFilters';
import { RecordDetailLayout } from '../components/teacher-ui/TeacherPageArchetypes';
import { TeacherStateBlock } from '../components/teacher-ui/TeacherStateBlock';
import { TeacherUnderlineTabs } from '../components/teacher-ui/TeacherUnderlineTabs';
import { useAuth } from '../hooks/useAuth';
import { useOpaqueResultHandle } from '../hooks/useOpaqueResultNavigation';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { useStudentDataAccessCheck } from '../hooks/useOwnershipCheck';
import { getTeacherStudentResults, TestResultRecord } from '../services/testResults.service';
import { classifyTeacherResultVisibility } from '../services/resultVisibility.service';
import { ResultFilters as FilterType } from '../types/results.types';
import { buildOriginBackLabel, createTeacherOriginState, readTeacherOriginState } from '../utils/teacherOriginState';
import {
    DEFAULT_HISTORY_FILTERS,
    type HistoryTab,
    needsGrading,
    matchesHistoryFilters,
    parseRestoredHistoryContext,
    serializeHistoryFilters,
} from './teacher-student-history/historyContextState';
import { StudentHistoryRow } from './teacher-student-history/StudentHistoryRow';
import { StudentProgressionTab } from './teacher-student-history/StudentProgressionTab';
import { StudentSnapshotStrip } from './teacher-student-history/StudentSnapshotStrip';
import {
    classifyAssessmentFormat,
    classifyProgram,
    formatProgramLabel,
    getAvailablePrograms,
    matchesWorkSource,
    type AcademicProgramKey,
    type AssessmentFormat,
    type WorkSourceFilter,
    computeRowProgressionMap,
    computeTeacherSnapshot,
    skillOf,
} from './teacher-student-history/studentHistoryAnalytics';
import './TeacherStudentHistoryPage.css';

const ITEMS_PER_PAGE = 20;

export const TeacherStudentHistoryPage: React.FC = () => {
    const { user, loading: authLoading, logout } = useAuth();
    const { studentId } = useParams<{ studentId: string }>();
    const location = useLocation();
    const navigate = useNavigate();
    const { runWithOpaqueHandle } = useOpaqueResultHandle();
    const originState = useMemo(() => readTeacherOriginState(location.state), [location.state]);
    const initialContext = useMemo(() => parseRestoredHistoryContext(location.state), [location.state]);
    const { trackAction } = useFeatureTracking(FEATURE_IDS.results);
    const { allowed: canViewStudent, loading: ownershipLoading } = useStudentDataAccessCheck(studentId);

    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [rawResults, setRawResults] = useState<TestResultRecord[]>([]);
    const [studentName, setStudentName] = useState('Student');
    const [activeTab, setActiveTab] = useState<HistoryTab>(initialContext.tab);
    const [filters, setFilters] = useState<FilterType>(initialContext.filters);
    const [needsGradingOnly, setNeedsGradingOnly] = useState<boolean>(initialContext.needsGradingOnly);
    const [program, setProgram] = useState<AcademicProgramKey | undefined>(initialContext.program);
    const [workSource, setWorkSource] = useState<WorkSourceFilter>(initialContext.workSource ?? 'all');
    const [progressionSkill, setProgressionSkill] = useState<string>('all');
    const [progressionFormat, setProgressionFormat] = useState<AssessmentFormat | null>(null);
    const [currentPage, setCurrentPage] = useState(1);
    const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
    const [reloadNonce, setReloadNonce] = useState(0);
    const hadHistoryAccessRef = useRef(false);
    const historyAccessStudentIdRef = useRef<string | undefined>(undefined);
    const prevStudentIdRef = useRef<string | undefined>(studentId);

    useEffect(() => {
        if (prevStudentIdRef.current === studentId) {
            if (!studentId) setLoading(false);
            return;
        }
        prevStudentIdRef.current = studentId;
        hadHistoryAccessRef.current = false;
        historyAccessStudentIdRef.current = undefined;
        setRawResults([]);
        setStudentName('Student');
        setActiveTab('overview');
        setFilters(DEFAULT_HISTORY_FILTERS);
        setNeedsGradingOnly(false);
        setProgram(undefined);
        setWorkSource('all');
        setProgressionSkill('all');
        setProgressionFormat(null);
        setCurrentPage(1);
        setExpandedIds(new Set());
        setError(null);
        setLoading(Boolean(studentId));
    }, [studentId]);

    useEffect(() => { setCurrentPage(1); }, [filters, needsGradingOnly, rawResults, program, workSource]);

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
                const results = await getTeacherStudentResults(user.uid, studentId, undefined, { hasAssignmentAccess: canViewStudent });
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

    const programs = useMemo(() => getAvailablePrograms(rawResults), [rawResults]);
    const selectedProgram = programs.find(item => item.key === program)?.key ?? programs[0]?.key;
    const programResults = useMemo(() => rawResults.filter(row => classifyProgram(row) === selectedProgram), [rawResults, selectedProgram]);
    const sourceResults = useMemo(() => programResults.filter(row => matchesWorkSource(row, workSource)), [programResults, workSource]);
    const rowSignalMap = useMemo(() => computeRowProgressionMap(sourceResults), [sourceResults]);
    const baseFilteredResults = useMemo(() => sourceResults.filter(row => matchesHistoryFilters(row, filters)), [filters, sourceResults]);
    const gradingResults = useMemo(() => baseFilteredResults.filter((r) => needsGrading(rowSignalMap[r.resultId])), [baseFilteredResults, rowSignalMap]);
    const needsGradingCount = gradingResults.length;
    const filteredResults = needsGradingOnly ? gradingResults : baseFilteredResults;

    const analyticsResults = useMemo(() => user?.uid
        ? baseFilteredResults.filter((result) => {
            const verdict = classifyTeacherResultVisibility({ result, teacherId: user.uid, hasAssignmentAccess: canViewStudent });
            if (!verdict.shouldDisplayInTeacherHistory) return false;
            if (workSource === 'solo') return matchesWorkSource(result, 'solo');
            return !verdict.excludeFromAnalytics
                && !verdict.soloPractice.isSoloPractice && result.visibility?.contextType !== 'solo_practice';
        })
        : [], [canViewStudent, baseFilteredResults, user?.uid, workSource]);
    const snapshot = useMemo(() => computeTeacherSnapshot({ program: selectedProgram, visibleResults: baseFilteredResults, analyticsResults }), [analyticsResults, baseFilteredResults, selectedProgram]);

    const totalPages = Math.max(1, Math.ceil(filteredResults.length / ITEMS_PER_PAGE));
    const page = Math.min(currentPage, totalPages);
    const pageResults = filteredResults.slice((page - 1) * ITEMS_PER_PAGE, page * ITEMS_PER_PAGE);
    const programLabel = selectedProgram ? formatProgramLabel(selectedProgram) : 'Student';
    const submissionsHeading = workSource === 'solo'
        ? `${programLabel} Solo Practice (${filteredResults.length})`
        : workSource === 'assigned'
            ? `Assigned ${programLabel} Submissions (${filteredResults.length})`
            : `${programLabel} Submissions (${filteredResults.length})`;
    const filteredFormatCounts = useMemo(() => {
        let standard = 0;
        let mixed = 0;
        for (const row of filteredResults) {
            const fmt = rowSignalMap[row.resultId]?.assessmentFormat ?? classifyAssessmentFormat(row);
            if (fmt === 'standard-test') standard += 1;
            else mixed += 1;
        }
        return { standard, mixed };
    }, [filteredResults, rowSignalMap]);
    const submissionsMeta = [
        filteredFormatCounts.standard > 0
            ? `${filteredFormatCounts.standard} ${filteredFormatCounts.standard === 1 ? 'standard test' : 'standard tests'}`
            : null,
        filteredFormatCounts.mixed > 0
            ? `${filteredFormatCounts.mixed} ${filteredFormatCounts.mixed === 1 ? 'mixed material' : 'mixed materials'}`
            : null,
    ].filter(Boolean).join(' · ');
    const hasFilters = Boolean(
        filters.testType || filters.skill || filters.dateFrom || filters.dateTo
        || filters.scoreMin !== 0 || filters.scoreMax !== 100 || needsGradingOnly,
    );
    const isReady = !authLoading && !ownershipLoading && !loading && Boolean(user?.uid) && canViewStudent && !error;

    const goBack = () => {
        if (originState) {
            navigate(buildRoute(originState.originRoute, originState.originParams), { state: createTeacherOriginState(originState) });
            return;
        }
        navigate(buildRoute('TEACHER_STUDENTS'));
    };

    const openResult = (result: TestResultRecord) => {
        void runWithOpaqueHandle(result.resultId, (handle) => {
            trackAction('viewResults', {
                source: 'teacher_student_history',
                resultId: result.resultId,
                studentId: result.studentId,
                sessionCode: result.sessionCode,
            });
            navigate(buildRoute('RESULT_DETAIL', { resultId: handle }), {
                state: createTeacherOriginState({
                    originRoute: 'TEACHER_STUDENT_HISTORY',
                    originLabel: studentName !== 'Student' ? `${studentName}'s History` : 'Student History',
                    originParams: studentId ? { studentId } : undefined,
                    tab: activeTab,
                    filters: serializeHistoryFilters(filters, needsGradingOnly, selectedProgram, workSource),
                    parentOrigin: originState ?? undefined,
                }),
            });
        });
    };

    const resetFilters = () => { setFilters(DEFAULT_HISTORY_FILTERS); setNeedsGradingOnly(false); };
    const changeScope = (nextProgram: AcademicProgramKey | undefined, source: WorkSourceFilter) => {
        trackAction('filterStudentHistory', { program: nextProgram, workSource: source });
        setProgram(nextProgram);
        setWorkSource(source);
        resetFilters();
        setProgressionSkill('all');
        setProgressionFormat(null);
        setExpandedIds(new Set());
    };
    const toggleExpanded = (resultId: string) => setExpandedIds((current) => {
        const next = new Set(current);
        if (next.has(resultId)) next.delete(resultId);
        else next.add(resultId);
        return next;
    });
    const handleOpenProgression = (preferredFormat?: AssessmentFormat) => {
        setProgressionFormat(preferredFormat ?? null);
        setActiveTab('progression');
    };
    const handleOpenSkillFocus = (skill: string) => {
        setProgressionSkill(skill);
        setProgressionFormat(null);
        setActiveTab('progression');
    };
    const handleFilterHistoryBySkill = (skill: string) => {
        const matchingRawSkill = sourceResults.find((item) => skillOf(item) === skill)?.testSkill;
        setFilters((prev) => ({ ...prev, skill: matchingRawSkill?.trim() || skill }));
        setActiveTab('overview');
    };

    let body: React.ReactNode;
    if (authLoading || ownershipLoading || loading) {
        body = <TeacherStateBlock variant="loading" title="Loading student history..." />;
    } else if (!user?.uid) {
        body = <TeacherStateBlock variant="error" title="Teacher authentication required." actionLabel="Back to Students" onAction={goBack} />;
    } else if (!canViewStudent) {
        body = <TeacherStateBlock variant="error" title={hadHistoryAccessRef.current && historyAccessStudentIdRef.current === studentId ? 'Access revoked' : 'Access denied'} actionLabel="Back to Students" onAction={goBack} />;
    } else if (error) {
        body = <TeacherStateBlock variant="error" title={error} actionLabel="Retry" onAction={() => setReloadNonce((value) => value + 1)} secondaryActionLabel="Back to Students" onSecondaryAction={goBack} />;
    } else if (activeTab === 'progression') {
        body = (
            <StudentProgressionTab
                key={`${selectedProgram}-${workSource}-${progressionFormat ?? 'auto'}`}
                initialFormat={progressionFormat ?? undefined}
                onChangeFormat={(assessmentFormat) => {
                    setProgressionFormat(assessmentFormat);
                    trackAction('filterStudentHistory', { assessmentFormat });
                }}
                analyticsResults={analyticsResults}
                visibleResults={baseFilteredResults}
                snapshot={snapshot}
                selectedSkill={progressionSkill}
                onSelectSkill={setProgressionSkill}
                onFilterHistoryBySkill={handleFilterHistoryBySkill}
                onShowNeedsGrading={() => { setNeedsGradingOnly(true); setActiveTab('overview'); }}
            />
        );
    } else {
        body = (
            <>
                <StudentSnapshotStrip
                    snapshot={snapshot}
                    needsGradingOnly={needsGradingOnly}
                    needsGradingCount={needsGradingCount}
                    onOpenProgression={handleOpenProgression}
                    onOpenSkillFocus={handleOpenSkillFocus}
                    onToggleNeedsGrading={() => setNeedsGradingOnly((value) => !value)}
                />
                <ResultFilters filters={filters} results={sourceResults} onChange={setFilters} onClear={resetFilters} />
                <div className="teacher-history-list">
                    <div className="teacher-history-list__heading">
                        <div className="teacher-history-list__heading-copy">
                            <h2>{submissionsHeading}</h2>
                            {submissionsMeta && (
                                <span className="teacher-history-list__meta" data-testid="teacher-history-submissions-meta">
                                    {submissionsMeta}
                                </span>
                            )}
                        </div>
                        {(needsGradingOnly || needsGradingCount > 0) && (
                            <button
                                type="button"
                                className={`teacher-history-triage-pill${needsGradingOnly ? ' is-active' : ''}`}
                                aria-pressed={needsGradingOnly}
                                onClick={() => setNeedsGradingOnly((value) => !value)}
                                data-testid="teacher-history-needs-grading-filter"
                            >
                                Needs grading ({needsGradingCount})
                            </button>
                        )}
                    </div>
                    {pageResults.length === 0 ? (
                        <TeacherStateBlock
                            variant="empty"
                            title={rawResults.length === 0 ? 'No visible test results for this student yet.' : 'No results found matching your filters.'}
                            actionLabel={hasFilters ? 'Clear Filters' : undefined}
                            onAction={hasFilters ? resetFilters : undefined}
                        />
                    ) : pageResults.map((result) => (
                        <StudentHistoryRow
                            key={result.resultId}
                            result={result}
                            signal={rowSignalMap[result.resultId]}
                            isExpanded={expandedIds.has(result.resultId)}
                            onToggle={() => toggleExpanded(result.resultId)}
                            onViewDetails={() => openResult(result)}
                        />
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
                { label: 'Students', route: 'TEACHER_STUDENTS' },
                { label: isReady ? studentName : 'Student History' },
            ]}
            backLabel={(isReady || loading) && user?.uid ? buildOriginBackLabel(originState, 'Students') : undefined}
            onBack={goBack}
            onLogout={async () => { await logout(); navigate(buildRoute('LOGIN'), { replace: true }); }}
            masthead={isReady ? (
                <>
                    <h2 className="teacher-history-masthead-title">{studentName}'s History</h2>
                    <div className="teacher-history-meta">
                        <span>{filteredResults.length} visible results</span>
                        <span data-testid="teacher-history-total-tests">{analyticsResults.length} {workSource === 'solo' ? 'solo' : 'assigned'} results</span>
                    </div>
                </>
            ) : undefined}
            tabs={isReady ? (
                <TeacherUnderlineTabs<HistoryTab>
                    ariaLabel="Student history sections"
                    activeId={activeTab}
                    onChange={setActiveTab}
                    items={[
                        { id: 'overview', label: 'Overview & History', count: filteredResults.length },
                        { id: 'progression', label: 'Progression & Skills' },
                    ]}
                />
            ) : undefined}
            actions={isReady ? <button type="button" className="teacher-history-refresh" onClick={() => setReloadNonce((value) => value + 1)}><IconRefresh size={15} /> Refresh</button> : undefined}
        >
            <div className="teacher-history-content">
                {isReady && programs.length > 0 && (
                    <div className="teacher-history-scope-bar" data-testid="teacher-history-scope-bar">
                        <div className="teacher-history-scope-bar__group">
                            <span className="teacher-history-scope-bar__label">Program</span>
                            <div className="teacher-history-skill-pills" role="group" aria-label="Program">
                                {programs.map(({ key, label, count }) => (
                                    <button
                                        key={key}
                                        type="button"
                                        aria-pressed={selectedProgram === key}
                                        className={`teacher-history-pill${selectedProgram === key ? ' is-active' : ''}`}
                                        onClick={() => changeScope(key, workSource)}
                                    >
                                        {label} ({count})
                                    </button>
                                ))}
                            </div>
                        </div>
                        <div className="teacher-history-scope-bar__group">
                            <span className="teacher-history-scope-bar__label">Source</span>
                            <div className="teacher-history-segmented" role="group" aria-label="Work source">
                                {(['all', 'assigned', 'solo'] as const).map(source => (
                                    <button
                                        key={source}
                                        type="button"
                                        aria-pressed={workSource === source}
                                        className={workSource === source ? 'is-active' : undefined}
                                        onClick={() => changeScope(selectedProgram, source)}
                                    >
                                        {source === 'all' ? 'All' : source === 'assigned' ? 'Assigned work' : 'Solo practice'}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>
                )}
                {body}
            </div>
        </RecordDetailLayout>
    );
};

export default TeacherStudentHistoryPage;
