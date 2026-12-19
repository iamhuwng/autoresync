import { useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { buildRoute, type RouteName } from '../constants/routes';
import { useAppNavigate } from '../hooks/useAppNavigate';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import '../styles/studentWorkspace.css';

type NoticeAudience = 'teacher' | 'student' | 'guest';
type RetiredFeature = 'quiz' | 'material' | 'live-session';

interface RetiredMaterialNoticePageProps {
  readonly audience: NoticeAudience;
  readonly retiredFeature: RetiredFeature;
}

const RETURN_ROUTE_BY_AUDIENCE: Record<NoticeAudience, RouteName> = {
  teacher: 'TEACHER_MATERIALS',
  student: 'STUDENT_DASHBOARD',
  guest: 'LOGIN',
};

const RETURN_LABEL_BY_AUDIENCE: Record<NoticeAudience, string> = {
  teacher: 'Back to Teacher Lobby',
  student: 'Back to Student Dashboard',
  guest: 'Back to login',
};

const NOTICE_CONTENT: Record<RetiredFeature, {
  readonly eyebrow: string;
  readonly title: string;
  readonly body: string;
  readonly viewAction: string;
  readonly returnAction: string;
}> = {
  quiz: {
    eyebrow: 'Material no longer available',
    title: 'Quiz Mode has been retired',
    body: 'This route no longer opens legacy gameplay or reads retired Quiz records. Supported test-mode sessions and saved results remain available.',
    viewAction: 'retiredQuizNoticeViewed',
    returnAction: 'retiredQuizNoticeReturn',
  },
  material: {
    eyebrow: 'Material no longer available',
    title: 'Material no longer available',
    body: 'The source for this material is no longer available. Supported test-mode sessions, academic records, and saved answer reviews remain available.',
    viewAction: 'materialUnavailableNoticeViewed',
    returnAction: 'materialUnavailableNoticeReturn',
  },
  'live-session': {
    eyebrow: 'Live sessions paused',
    title: 'Live sessions are currently paused',
    body: 'Live sessions are currently paused. Past test results remain available in Results / Academic Record.',
    viewAction: 'retiredLiveSessionNoticeViewed',
    returnAction: 'retiredLiveSessionNoticeReturn',
  },
};

export default function RetiredMaterialNoticePage({
  audience,
  retiredFeature,
}: RetiredMaterialNoticePageProps) {
  const { sessionCode } = useParams<{ sessionCode?: string }>();
  const { trackAction } = useFeatureTracking();
  const { navigateTo } = useAppNavigate();
  const returnRoute: RouteName =
    retiredFeature === 'live-session' && audience === 'teacher'
      ? 'TEACHER_HOME'
      : RETURN_ROUTE_BY_AUDIENCE[audience];
  const returnLabel =
    retiredFeature === 'live-session' && audience === 'teacher'
      ? 'Return to Teacher Home'
      : RETURN_LABEL_BY_AUDIENCE[audience];
  const returnPath = buildRoute(returnRoute);
  const normalizedSessionCode = sessionCode?.trim() || '';
  const showHistoricalSessionResultsCta =
    audience === 'teacher' && retiredFeature === 'live-session' && normalizedSessionCode.length > 0;
  const historicalResultsPath = showHistoricalSessionResultsCta
    ? buildRoute('TEACHER_TEST_RESULTS', { sessionCode: normalizedSessionCode })
    : null;
  const content = NOTICE_CONTENT[retiredFeature];
  const isStudent = audience === 'student';

  useEffect(() => {
    trackAction(content.viewAction, {
      audience,
      retiredFeature,
    });
  }, [audience, content.viewAction, retiredFeature, trackAction]);

  const handleReturn = () => {
    trackAction(content.returnAction, {
      audience,
      retiredFeature,
      returnRoute,
    });
    navigateTo(returnRoute);
  };

  const handleOpenHistoricalResults = () => {
    if (!normalizedSessionCode) return;
    trackAction('retiredLiveSessionOpenHistoricalResults', {
      audience,
      retiredFeature,
      sessionCode: normalizedSessionCode,
    });
    navigateTo('TEACHER_TEST_RESULTS', { sessionCode: normalizedSessionCode });
  };

  if (isStudent) {
    return (
      <div className="student-view-root student-workspace-shell">
        <main
          style={{
            minHeight: '100dvh',
            display: 'grid',
            placeItems: 'center',
            padding: 'clamp(20px, 4vw, 40px)',
          }}
        >
          <section
            aria-labelledby="retired-material-notice-title"
            className="student-editorial-card"
            style={{
              width: 'min(100%, 38rem)',
              padding: 'clamp(24px, 4vw, 36px)',
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
            }}
          >
            <p
              style={{
                margin: 0,
                color: 'var(--student-ink-secondary-paper)',
                fontSize: '0.75rem',
                fontWeight: 700,
                letterSpacing: '0.1em',
                textTransform: 'uppercase',
              }}
            >
              {content.eyebrow}
            </p>
            <h1
              id="retired-material-notice-title"
              className="student-heading-display"
              style={{
                fontSize: 'clamp(1.65rem, 3.5vw, 2.25rem)',
              }}
            >
              {content.title}
            </h1>
            <p
              className="student-muted-on-surface"
              style={{
                margin: '0 0 8px',
                fontSize: '0.96rem',
                lineHeight: 1.65,
              }}
            >
              {content.body}
            </p>
            <div>
              <button
                type="button"
                data-return-route={returnPath}
                className="student-btn student-btn--primary"
                onClick={handleReturn}
              >
                {returnLabel}
              </button>
            </div>
          </section>
        </main>
      </div>
    );
  }

  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        padding: '2rem',
        background: '#f8f9fa',
      }}
    >
      <section
        aria-labelledby="retired-material-notice-title"
        style={{
          width: 'min(100%, 40rem)',
          border: '1px solid #d8dee2',
          borderRadius: '1rem',
          background: '#ffffff',
          padding: '2rem',
        }}
      >
        <p
          style={{
            margin: '0 0 0.75rem',
            color: '#586064',
            fontSize: '0.8125rem',
            fontWeight: 700,
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
          }}
        >
          {content.eyebrow}
        </p>
        <h1
          id="retired-material-notice-title"
          style={{
            margin: '0 0 1rem',
            color: '#2b3437',
            fontSize: 'clamp(1.6rem, 3.5vw, 2.25rem)',
            lineHeight: 1.15,
          }}
        >
          {content.title}
        </h1>
        <p
          style={{
            margin: '0 0 1.5rem',
            color: '#586064',
            fontSize: '1rem',
            lineHeight: 1.65,
          }}
        >
          {content.body}
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
          <button
            type="button"
            data-return-route={returnPath}
            onClick={handleReturn}
            style={{
              minHeight: '44px',
              border: 0,
              borderRadius: '8px',
              background: '#2b3437',
              color: '#ffffff',
              cursor: 'pointer',
              fontSize: '0.95rem',
              fontWeight: 600,
              padding: '0.75rem 1.25rem',
            }}
          >
            {returnLabel}
          </button>
          {showHistoricalSessionResultsCta && historicalResultsPath && (
            <button
              type="button"
              data-results-route={historicalResultsPath}
              onClick={handleOpenHistoricalResults}
              style={{
                minHeight: '44px',
                border: '1px solid #c4ced4',
                borderRadius: '8px',
                background: '#ffffff',
                color: '#2b3437',
                cursor: 'pointer',
                fontSize: '0.95rem',
                fontWeight: 600,
                padding: '0.75rem 1.25rem',
              }}
            >
              View Historical Session Results
            </button>
          )}
        </div>
      </section>
    </main>
  );
}
