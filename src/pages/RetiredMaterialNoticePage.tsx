import { useEffect } from 'react';
import { buildRoute, type RouteName } from '../constants/routes';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { useNavigation } from '../hooks/useNavigation';
import type { UserRole } from '../types/navigation.types';
import '../styles/studentWorkspace.css';

type NoticeAudience = 'teacher' | 'student' | 'guest';
type RetiredFeature = 'quiz' | 'material';

interface RetiredMaterialNoticePageProps {
  readonly audience: NoticeAudience;
  readonly retiredFeature: RetiredFeature;
}

const RETURN_ROUTE_BY_AUDIENCE: Record<NoticeAudience, RouteName> = {
  teacher: 'LOBBY',
  student: 'STUDENT_DASHBOARD',
  guest: 'LOGIN',
};

const RETURN_LABEL_BY_AUDIENCE: Record<NoticeAudience, string> = {
  teacher: 'Back to Teacher Lobby',
  student: 'Back to Student Dashboard',
  guest: 'Back to login',
};

const roleForAudience = (audience: NoticeAudience): UserRole =>
  audience === 'teacher' ? 'teacher' : 'student';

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
};

export default function RetiredMaterialNoticePage({
  audience,
  retiredFeature,
}: RetiredMaterialNoticePageProps) {
  const { trackAction } = useFeatureTracking();
  const { navigateTo } = useNavigation(roleForAudience(audience));
  const returnRoute = RETURN_ROUTE_BY_AUDIENCE[audience];
  const returnPath = buildRoute(returnRoute);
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
    navigateTo(returnRoute, undefined, {
      reason: 'retired_quiz_notice_return',
    });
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
                {RETURN_LABEL_BY_AUDIENCE[audience]}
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
          {RETURN_LABEL_BY_AUDIENCE[audience]}
        </button>
      </section>
    </main>
  );
}
