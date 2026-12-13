import { useEffect, useRef, useState } from 'react';
import { IconArrowUpRight } from '@tabler/icons-react';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { useTeacherDrafts } from '../hooks/thcs/useTeacherDrafts';
import { useTeacherHomeAttention } from '../hooks/useTeacherHomeAttention';
import { buildHomeAttentionItems } from '../services/teacherHomeAttention';
import { OperationalHubLayout, toast } from '../components/teacher-ui';
import { getTeacherClassesWithMembers, type TeacherClassWithMembers } from '../services/classManager';
import { FEATURE_IDS } from '../config/featureRegistry';
import type { RouteName, RouteParams } from '../constants/routes';
import '../styles/teacher-workspace.css';
import './TeacherHomePage.css';

type ClassState = { status: 'loading' | 'ready' | 'error'; rows: TeacherClassWithMembers[] };

function HomeSectionHeading({ children, attention = false }: { children: string; attention?: boolean }) {
    return <h2 className={`teacher-home-section-title${attention ? ' is-attention' : ''}`}><span>{children}
        <svg className="teacher-home-pencil" viewBox="0 0 300 18" preserveAspectRatio="none" aria-hidden="true">
            <path pathLength={1} d="M3 9C54 5 105 8 153 8S248 7 295 3" />
            <path pathLength={1} d="M16 14C94 10 188 14 278 10" />
        </svg>
    </span></h2>;
}

// Account-keyed content prevents a prior account's async results appearing after an auth change.
export default function TeacherHomePage() {
    const { user } = useAuth();
    return <TeacherHomeContent key={user?.uid ?? 'signed-out'} />;
}

function TeacherHomeContent() {
    const { user, profile, logout } = useAuth();
    const { navigateTo } = useNavigation(profile?.role === 'super_admin' ? 'admin' : 'teacher');
    const { trackAction } = useFeatureTracking(FEATURE_IDS.teacherHome);
    const [classes, setClasses] = useState<ClassState>({ status: user?.uid ? 'loading' : 'ready', rows: [] });
    const [classRequest, setClassRequest] = useState(0);
    const [attentionRequest, setAttentionRequest] = useState(0);
    const attention = useTeacherHomeAttention(user?.uid ?? '', attentionRequest);
    const [homeView, setHomeView] = useState<'overview' | 'work'>('overview');
    const viewport = useRef<HTMLDivElement>(null);
    const drafts = useTeacherDrafts({ userId: user?.uid ?? '', enabled: Boolean(user?.uid), scope: 'thcs-writing' });
    const displayName = profile?.displayName || user?.displayName || 'Teacher';
    const today = new Date();
    const greeting = today.getHours() < 12 ? 'Good morning' : today.getHours() < 18 ? 'Good afternoon' : 'Good evening';
    // Date-only context for the reserved layout; no events, queries or calendar controls.
    const week = Array.from({ length: 7 }, (_, index) => {
        const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (today.getDay() + 6) % 7 + index);
        return { date, current: date.toDateString() === today.toDateString() };
    });

    useEffect(() => {
        let current = true;
        if (!user?.uid) { setClasses({ status: 'ready', rows: [] }); return; }
        setClasses({ status: 'loading', rows: [] });
        void getTeacherClassesWithMembers(user.uid).then(rows => {
            if (current) setClasses({ status: 'ready', rows });
        }).catch(() => {
            if (current) setClasses({ status: 'error', rows: [] });
        });
        return () => { current = false; };
    }, [user?.uid, classRequest]);

    const go = (destination: RouteName, params?: RouteParams, action = 'openWorkspace') => {
        trackAction(action, { destination, ...params });
        navigateTo(destination, params, { reason: 'teacher_home_open' });
    };
    const signOut = async () => {
        try {
            await logout();
            navigateTo('LOGIN_PAGE', undefined, { reason: 'teacher_home_sign_out', replace: true });
        } catch {
            toast.error('Could not sign out. Please try again.');
        }
    };
    const activeClasses = classes.rows.filter(row => row.status === 'active');
    const recentDrafts = drafts.drafts
        .filter(draft => draft.draftKind === 'thcs' || draft.draftKind === 'writing')
        .slice(0, 2);
    const attentionItems = buildHomeAttentionItems(attention.writing.rows, attention.homework.rows, classes.rows, today.getTime());
    const attentionLoading = [attention.writing, attention.homework, classes].some(state => state.status === 'loading');
    const attentionErrors = [attention.writing.status === 'error' && 'Writing', attention.homework.status === 'error' && 'Homework', classes.status === 'error' && 'Join requests'].filter(Boolean);

    const viewSwitch = (
        <nav className="teacher-home-view-switch" aria-label="Home views">
            {([['overview', 'Overview'], ['work', 'Your work']] as const).map(([view, label]) => <button
                key={view} type="button" aria-pressed={homeView === view} onClick={() => {
                    trackAction('switchHomeView', { view });
                    setHomeView(view);
                    if (viewport.current) viewport.current.scrollTop = 0;
                }}>{label}</button>)}
        </nav>
    );

    return <OperationalHubLayout
        route="TEACHER_HOME"
        pageTitle={`${greeting}, ${displayName}.`}
        documentTitle="Home"
        dateLabel={today.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
        skipHref="#teacher-home-work"
        skipLabel="Skip to your work"
        viewportClassName="teacher-home"
        layoutClassName="teacher-home-layout"
        layoutAttrs={{ 'data-home-view': homeView }}
        viewportRef={viewport}
        viewSwitch={viewSwitch}
        mainId="teacher-home-work"
        mainClassName="teacher-home-main"
        onLogout={signOut}
        onWorkspaceAction={trackAction}
    >
            <div className="teacher-home-top-grid">
                <section className="teacher-home-schedule">
                    <div className="teacher-home-section-heading"><HomeSectionHeading>Your teaching schedule</HomeSectionHeading><span className="teacher-home-later">Coming later</span></div>
                    <ol className="teacher-home-week" role="list" aria-label="Current week">
                        {week.map(({ date, current }) => <li key={date.getDay()} className={current ? 'is-today' : undefined}>
                            <span>{date.toLocaleDateString('en', { weekday: 'short' })}</span><strong>{date.getDate()}</strong>{current && <small>Today</small>}
                        </li>)}
                    </ol>
                    <div className="teacher-home-schedule-footer">
                        <button type="button" className="teacher-home-text-link" onClick={() => go('TEACHER_HOMEWORK')}>Open Homework <IconArrowUpRight size={15} aria-hidden="true" /></button>
                    </div>
                </section>
                <section className="teacher-home-work">
                    <div className="teacher-home-attention-heading"><HomeSectionHeading attention>Needs your attention</HomeSectionHeading></div>
                    <div className="teacher-home-work-links">
                        {attentionItems.map(({ id, title, context, route, params, action, tone }) => <button type="button" key={id} onClick={() => go(route, params, 'openAttention')}>
                            <span className="teacher-home-attention-copy"><strong>{title}</strong><small title={context}>{context}</small></span><span className={`teacher-home-action-pill is-${tone}`}>{action} →</span>
                        </button>)}
                    </div>
                    {attentionLoading && <p className="teacher-home-state" role="status">Loading attention…</p>}
                    {attentionErrors.length > 0 && <div className="teacher-home-attention-error"><span role="alert">{attentionErrors.join(', ')} unavailable.</span><button type="button" onClick={() => { trackAction('retryAttention'); setAttentionRequest(n => n + 1); if (classes.status === 'error') setClassRequest(n => n + 1); }}>Retry attention</button></div>}
                    {!attentionLoading && !attentionErrors.length && !attentionItems.length && <p className="teacher-home-state">No attention items.</p>}
                    <div className="teacher-home-quick-actions"><button type="button" onClick={() => go('TEACHER_GRADING')}>Grading</button><button type="button" onClick={() => go('TEACHER_HOMEWORK')}>Homework</button><button type="button" className="is-quiet" onClick={() => go('LOBBY')}>Materials <IconArrowUpRight size={14} aria-hidden="true" /></button></div>
                </section>
            </div>
            <div className="teacher-home-bottom-grid">
                <section className="teacher-home-list-section" aria-busy={classes.status === 'loading'}>
                    <div className="teacher-home-section-heading"><HomeSectionHeading>Active classes</HomeSectionHeading><button type="button" className="teacher-home-text-link" onClick={() => go('TEACHER_CLASSES')}>All classes <IconArrowUpRight size={15} aria-hidden="true" /></button></div>
                    {classes.status === 'loading' ? <p className="teacher-home-state">Loading your classes…</p>
                        : classes.status === 'error' ? <div className="teacher-home-state"><p role="alert">Your classes could not be loaded.</p><button type="button" onClick={() => { trackAction('retryClasses'); setClassRequest(n => n + 1); }}>Try again</button></div>
                            : activeClasses.length ? <ul className="teacher-home-rows" role="list">{activeClasses.slice(0, 2).map(row => <li key={row.id}>
                                <div><strong title={row.name}>{row.name}</strong><small>{row.studentIds.length} {row.studentIds.length === 1 ? 'student' : 'students'} · {row.classCode}</small></div>
                                <button type="button" className="teacher-home-row-action" aria-label={`Open ${row.name}`} onClick={() => go('TEACHER_CLASS_DETAIL', { classId: row.id }, 'openClass')}>Open</button>
                            </li>)}</ul> : <p className="teacher-home-state">No active classes yet.</p>}
                </section>
                <section className="teacher-home-list-section" aria-busy={drafts.loading}>
                    <div className="teacher-home-section-heading"><HomeSectionHeading>Recent drafts</HomeSectionHeading><button type="button" className="teacher-home-text-link" onClick={() => go('LOBBY')}>Materials <IconArrowUpRight size={15} aria-hidden="true" /></button></div>
                    {drafts.loading ? <p className="teacher-home-state">Loading your drafts…</p>
                        : drafts.error ? <div className="teacher-home-state"><p role="alert">Your drafts could not be loaded.</p><button type="button" onClick={() => { trackAction('retryDrafts'); void drafts.refreshDrafts(); }}>Try again</button></div>
                            : recentDrafts.length ? <ul className="teacher-home-rows" role="list">{recentDrafts.map(draft => {
                                const title = draft.metadata?.title || draft.title || 'Untitled draft';
                                return <li key={`${draft.draftKind}:${draft.id}`}><div><strong title={title}>{title}</strong><small>{draft.draftKind === 'writing' ? 'Writing' : 'THCS'} · Draft</small></div>
                                    <button type="button" className="teacher-home-row-action is-resume" aria-label={`Resume ${title}`} onClick={() => go(draft.draftKind === 'writing' ? 'TEACHER_WRITING_EDIT' : 'TEACHER_THCS_EDIT', { draftId: draft.id }, 'resumeDraft')}>Resume</button></li>;
                            })}</ul> : <p className="teacher-home-state">No recent THCS or Writing drafts.</p>}
                </section>
            </div>
    </OperationalHubLayout>;
}
