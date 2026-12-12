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
import { TeacherHeader } from '../components/navigation';
import { BookResultAdapter } from '../components/results/BookResultAdapter';
import { LegacyResultDetailView } from '../components/results/LegacyResultDetailView';
import { parseBookResultRouteHandle } from '../services/bookResult.browser';
import { buildRoute, type RouteName, type RouteParams } from '../constants/routes';
import { useNavigation } from '../hooks/useNavigation';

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
    const { navigateTo } = useNavigation(profile?.role === 'student' ? 'student' : profile?.role === 'teacher' ? 'teacher' : 'admin');
    const bookResultAddress = parseBookResultRouteHandle(resultId);
    const returnContext = (location.state as { returnContext?: ResultReturnContext } | null)?.returnContext;
    const validatedStudentReturnTarget = resolveValidatedStudentReturnTarget(returnContext);

    const handleLogout = React.useCallback(async () => {
        try {
            await logout();
            navigate('/', { replace: true });
        } catch (error) {
            console.error('[ResultDetailPage] Logout failed:', error);
        }
    }, [logout, navigate]);

    /**
     * Wait for auth to resolve before deciding route behavior
     */
    if (authLoading) {
        return (
            <div style={centeredContainerStyle}>
                <div style={spinnerStyle} />
                <style>{`@keyframes resultDetailSpin { to { transform: rotate(360deg); } }`}</style>
            </div>
        );
    }

    /**
     * Guard: resultId is required
     */
    if (!resultId) {
        return (
            <div style={{ ...centeredContainerStyle, flexDirection: 'column', gap: '1rem' }}>
                <div style={{ fontSize: '3rem' }}>⚠️</div>
                <div style={{ fontSize: '1.5rem', fontWeight: 600, color: '#1e293b' }}>
                    No result ID provided
                </div>
                <button
                    type="button"
                    onClick={() => navigate('/student')}
                    style={primaryNavButtonStyle}
                >
                    Return to Dashboard
                </button>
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
                to={`/student/academic-record?${new URLSearchParams({ result: resultId }).toString()}`}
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
                    if (bookResultAddress.contextKind === 'public') navigateTo('STUDENT_LIBRARY');
                    else navigate(bookResultAddress.homeworkId
                        ? buildRoute('STUDENT_HOMEWORK_DETAIL', { homeworkId: bookResultAddress.homeworkId })
                        : buildRoute('STUDENT_HOMEWORK'));
                }}
            />
        );
    }

    /**
     * Teachers / Admins: Full-page view using self-contained LegacyResultDetailView
     * It handles data-fetching, ownership, loading, error, and rendering internally.
     */
    return (
        <div
            data-testid="result-detail-teacher-shell"
            style={teacherShellStyle}
        >
            <TeacherHeader
                pageTitle={bookResultAddress ? 'Activity Result' : 'Result Detail'}
                userId={user?.uid}
                userRole={profile?.role === 'super_admin' ? 'super_admin' : 'teacher'}
                userDisplayName={profile?.displayName || user?.displayName || user?.email}
                userEmail={profile?.email || user?.email}
                userAvatarUrl={profile?.avatarUrl || profile?.photoURL || user?.photoURL}
                onLogout={handleLogout}
            />
            <div style={teacherShellContentStyle}>
                <div style={teacherShellPanelStyle}>
                    {bookResultAddress && profile?.role === 'teacher' ? (
                        <BookResultAdapter
                            routeHandle={resultId}
                            viewerRole="teacher"
                            viewerId={user?.uid}
                            onBackToHomework={() => navigate(bookResultAddress.homeworkId
                                ? buildRoute('TEACHER_HOMEWORK_DETAIL', { homeworkId: bookResultAddress.homeworkId })
                                : buildRoute('TEACHER_HOMEWORK'))}
                        />
                    ) : bookResultAddress ? (
                        <div role="alert" style={bookAccessDeniedStyle}>
                            This Activity result is available only to its student or current Homework teacher.
                        </div>
                    ) : (
                        <LegacyResultDetailView
                            resultId={resultId}
                            onReturn={() => navigate(-1)}
                        />
                    )}
                </div>
            </div>
        </div>
    );
};

// ─── Native styles (replacing Mantine Center/Loader per Rule 15) ─────────────

const centeredContainerStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '100vh',
};

const spinnerStyle: React.CSSProperties = {
    width: 48,
    height: 48,
    border: '4px solid #e2e8f0',
    borderTopColor: '#8b5cf6',
    borderRadius: '50%',
    animation: 'resultDetailSpin 0.8s linear infinite',
};

const primaryNavButtonStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.5rem',
    minHeight: 44,
    minWidth: 44,
    padding: '0.75rem 1.5rem',
    fontSize: '0.9375rem',
    fontWeight: 600,
    color: '#ffffff',
    background: '#4d44e3',
    border: 'none',
    borderRadius: '0.75rem',
    cursor: 'pointer',
};

const teacherShellStyle: React.CSSProperties = {
    minHeight: '100vh',
    background: '#f8f9fa',
};

const teacherShellContentStyle: React.CSSProperties = {
    minHeight: 'calc(100vh - 110px)',
    padding: '2rem 1rem 3rem',
};

const teacherShellPanelStyle: React.CSSProperties = {
    maxWidth: '1200px',
    margin: '0 auto',
};

const bookAccessDeniedStyle: React.CSSProperties = {
    padding: '1rem',
    border: '1px solid #efcaca',
    borderRadius: '0.75rem',
    background: '#fff5f5',
    color: '#8a3131',
};

export default ResultDetailPage;
