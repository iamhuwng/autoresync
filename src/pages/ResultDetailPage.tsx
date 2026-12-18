/**
 * Result Detail Page
 * PRD-0015 Section 4.9.3: "Click card → Navigate to result detail page"
 * PRD-0039 Task 4.9: Role-based routing
 *
 * Wrapper route for /result/:resultId
 *
 * PRD-0039 Routing:
 * - Students: redirect to /student/academic-record?result={resultId}
 * - Teachers and super_admin: render LegacyResultDetailView (full-page)
 *
 * LegacyResultDetailView handles all data-fetching, ownership validation,
 * loading, error states, and rendering internally.
 */

import React from 'react';
import { useParams, useNavigate, useLocation, Navigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { BookResultAdapter } from '../components/results/BookResultAdapter';
import { LegacyResultDetailView } from '../components/results/LegacyResultDetailView';
import { RecordDetailLayout } from '../components/teacher-ui/TeacherPageArchetypes';
import { TeacherStateBlock } from '../components/teacher-ui/TeacherStateBlock';
import type { TeacherBreadcrumbItem } from '../context/TeacherShellContext';
import { parseBookResultRouteHandle } from '../services/bookResult.browser';
import { buildRoute, type RouteName, type RouteParams } from '../constants/routes';
import { useAppNavigate } from '../hooks/useAppNavigate';
import {
    buildOriginBackLabel,
    createTeacherOriginState,
    readTeacherOriginState,
} from '../utils/teacherOriginState';

interface ResultReturnContext {
    route?: RouteName;
    params?: RouteParams;
    path?: string;
    search?: string;
    originLabel?: string;
}

const ALLOWED_STUDENT_RETURN_ROUTES = new Set<RouteName>([
    'STUDENT_DASHBOARD',
    'STUDENT_HOMEWORK',
    'STUDENT_HOMEWORK_DETAIL',
    'STUDENT_LIBRARY',
    'STUDENT_LIBRARY_BOOKS',
    'STUDENT_ACADEMIC_RECORD',
    'STUDENT_ACADEMIC_RECORD_HISTORY',
    'STUDENT_COURSES',
    'STUDENT_COURSE_DETAIL',
    'STUDENT_CLASS_DETAIL',
    'STUDENT_AGENDA',
]);

function resolveValidatedStudentReturnTarget(returnContext?: ResultReturnContext): string | null {
    if (!returnContext) return null;

    const safeSearch =
        typeof returnContext.search === 'string' && returnContext.search.startsWith('?')
            ? returnContext.search
            : '';

    if (returnContext.route && ALLOWED_STUDENT_RETURN_ROUTES.has(returnContext.route)) {
        try {
            const built = buildRoute(returnContext.route, returnContext.params);
            if (built && !built.includes(':')) {
                return `${built}${safeSearch}`;
            }
        } catch {
            return null;
        }
    }

    if (
        typeof returnContext.path === 'string'
        && (returnContext.path === '/student' || returnContext.path.startsWith('/student/'))
        && !returnContext.path.includes('..')
        && !returnContext.path.includes('\\')
        && !/[\r\n]/.test(returnContext.path)
    ) {
        return `${returnContext.path}${safeSearch}`;
    }

    return null;
}

export const ResultDetailPage: React.FC = () => {
    const { resultId } = useParams<{ resultId: string }>();
    const navigate = useNavigate();
    const location = useLocation();
    const { user, profile, loading: authLoading, logout } = useAuth();
    const { navigateTo, goBack } = useAppNavigate();
    const bookResultAddress = parseBookResultRouteHandle(resultId);
    const returnContext = (location.state as { returnContext?: ResultReturnContext } | null)?.returnContext;
    const validatedStudentReturnTarget = resolveValidatedStudentReturnTarget(returnContext);
    const originState = React.useMemo(() => readTeacherOriginState(location.state), [location.state]);

    const handleLogout = React.useCallback(async () => {
        try {
            await logout();
            navigateTo('LOGIN', undefined, { replace: true });
        } catch (error) {
            console.error('[ResultDetailPage] Logout failed:', error);
        }
    }, [logout, navigateTo]);

    const handleReturn = React.useCallback(() => {
        if (originState) {
            const nextState: Record<string, unknown> = {
                ...(originState.parentOrigin ? createTeacherOriginState(originState.parentOrigin) : {}),
            };
            if (originState.tab !== undefined || originState.filters !== undefined) {
                nextState.restoredHistoryContext = {
                    tab: originState.tab,
                    filters: originState.filters,
                };
            }
            navigateTo(
                originState.originRoute,
                originState.originParams,
                Object.keys(nextState).length > 0 ? { state: nextState } : undefined,
            );
            return;
        }
        goBack(profile?.role === 'student' ? 'STUDENT_DASHBOARD' : 'TEACHER_HOME');
    }, [goBack, navigateTo, originState, profile?.role]);

    const pageTitle = bookResultAddress ? 'Activity Result' : 'Result Detail';

    const breadcrumbs = React.useMemo<readonly TeacherBreadcrumbItem[]>(() => {
        if (originState?.originRoute === 'TEACHER_STUDENT_HISTORY') {
            return [
                { label: 'Students', route: 'TEACHER_STUDENTS' },
                {
                    label: originState.originLabel,
                    route: 'TEACHER_STUDENT_HISTORY',
                    params: originState.originParams,
                },
                { label: pageTitle },
            ];
        }
        if (originState?.originRoute === 'TEACHER_HOMEWORK_DETAIL') {
            return [
                { label: 'Homework', route: 'TEACHER_HOMEWORK' },
                {
                    label: originState.originLabel || 'Homework Detail',
                    route: 'TEACHER_HOMEWORK_DETAIL',
                    params: originState.originParams,
                },
                { label: pageTitle },
            ];
        }
        if (bookResultAddress?.homeworkId) {
            return [
                { label: 'Homework', route: 'TEACHER_HOMEWORK' },
                {
                    label: 'Homework Detail',
                    route: 'TEACHER_HOMEWORK_DETAIL',
                    params: { homeworkId: bookResultAddress.homeworkId },
                },
                { label: pageTitle },
            ];
        }
        if (originState?.originRoute === 'TEACHER_HOMEWORK') {
            return [
                { label: 'Homework', route: 'TEACHER_HOMEWORK' },
                { label: pageTitle },
            ];
        }
        if (originState?.originRoute === 'TEACHER_HOME') {
            return [
                { label: 'Home', route: 'TEACHER_HOME' },
                { label: pageTitle },
            ];
        }
        return [];
    }, [bookResultAddress?.homeworkId, originState, pageTitle]);

    /**
     * Wait for auth to resolve before deciding route behavior
     */
    if (authLoading) {
        return (
            <div className="teacher-workspace-viewport" style={centeredContainerStyle}>
                <TeacherStateBlock variant="loading" title="Loading result..." />
            </div>
        );
    }

    /**
     * Guard: resultId is required
     */
    if (!resultId) {
        return (
            <div className="teacher-workspace-viewport" style={centeredContainerStyle}>
                <TeacherStateBlock
                    variant="error"
                    title="No result ID provided"
                    actionLabel="Return to Dashboard"
                    onAction={() => navigateTo(profile?.role === 'student' ? 'STUDENT_DASHBOARD' : 'TEACHER_HOME')}
                />
            </div>
        );
    }

    /**
     * PRD-0039 Task 4.9: Role-based routing
     * Students are redirected to the academic record page with ?result= query param
     * so the slide panel opens there instead of a standalone page.
     */
    if (profile?.role === 'student' && !bookResultAddress) {
        return (
            <Navigate
                to={buildRoute('STUDENT_ACADEMIC_RECORD', undefined, { query: { result: resultId } })}
                state={returnContext ? { returnContext } : undefined}
                replace
            />
        );
    }

    if (profile?.role === 'student' && bookResultAddress) {
        const backLabel = validatedStudentReturnTarget && returnContext?.originLabel
            ? `Back to ${returnContext.originLabel}`
            : undefined;
        return (
            <BookResultAdapter
                routeHandle={resultId}
                viewerRole="student"
                viewerId={user?.uid}
                backLabel={backLabel}
                onBackToHomework={() => {
                    if (validatedStudentReturnTarget) {
                        navigate(validatedStudentReturnTarget);
                        return;
                    }
                    if (bookResultAddress.contextKind === 'public') {
                        navigateTo('STUDENT_LIBRARY');
                    } else if (bookResultAddress.homeworkId) {
                        navigateTo('STUDENT_HOMEWORK_DETAIL', { homeworkId: bookResultAddress.homeworkId });
                    } else {
                        navigateTo('STUDENT_HOMEWORK');
                    }
                }}
            />
        );
    }

    /**
     * Teachers / Admins: Full-page view inside RecordDetailLayout + LegacyResultDetailView
     * LegacyResultDetailView handles data-fetching, ownership, loading, error, and rendering internally.
     */
    return (
        <RecordDetailLayout
            route="RESULT_DETAIL"
            pageTitle={pageTitle}
            documentTitle={`${pageTitle} — LuyenTap`}
            breadcrumbs={breadcrumbs}
            backLabel={!bookResultAddress ? (originState ? buildOriginBackLabel(originState, 'History') : 'Back') : undefined}
            onBack={!bookResultAddress ? handleReturn : undefined}
            layoutAttrs={{ 'data-testid': 'result-detail-teacher-shell' }}
            onLogout={handleLogout}
        >
            {bookResultAddress && profile?.role === 'teacher' ? (
                <BookResultAdapter
                    routeHandle={resultId}
                    viewerRole="teacher"
                    viewerId={user?.uid}
                    onBackToHomework={() => {
                        if (bookResultAddress.homeworkId) {
                            navigateTo('TEACHER_HOMEWORK_DETAIL', { homeworkId: bookResultAddress.homeworkId });
                        } else {
                            navigateTo('TEACHER_HOMEWORK');
                        }
                    }}
                />
            ) : bookResultAddress ? (
                <TeacherStateBlock
                    variant="error"
                    title="This Activity result is available only to its student or current Homework teacher."
                />
            ) : (
                <LegacyResultDetailView
                    resultId={resultId}
                    onReturn={handleReturn}
                />
            )}
        </RecordDetailLayout>
    );
};

const centeredContainerStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: '100dvh',
    padding: '1rem',
};

export default ResultDetailPage;
