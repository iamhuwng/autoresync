import React, { useCallback, useState } from 'react';
import { IconArrowLeft } from '@tabler/icons-react';
import SessionBanner from '../../components/SessionBanner';
import ClassSelectionModal from '../../components/ClassSelectionModal';
import UseAsIsModal from '../../components/UseAsIsModal';
import { useSessionManager } from '../../hooks/session/useSessionManager';

function MaterialsSessionStatus({ code, loading, error }) {
  if (!code || (!loading && !error)) return null;
  return (
    <div style={{
      display: 'flex', flexDirection: 'column', alignItems: 'center',
      justifyContent: 'center', minHeight: '50vh', gap: '1rem',
    }}>
      {loading ? (
        <>
          <div style={{
            width: '48px', height: '48px',
            border: '4px solid rgba(63, 106, 88, 0.2)',
            borderTop: '4px solid var(--teacher-accent, #3f6a58)',
            borderRadius: '50%',
            animation: 'spin 1s linear infinite',
          }} />
          <p style={{ color: 'var(--teacher-muted, #63685e)', fontSize: '1rem' }}>Loading session {code}...</p>
          <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
        </>
      ) : (
        <>
          <h2 style={{ color: 'var(--teacher-red-ink, #9a3d34)', fontSize: '1.25rem', fontWeight: 600 }}>{error}</h2>
          <p style={{ color: 'var(--teacher-muted, #63685e)' }}>Redirecting to session management...</p>
        </>
      )}
    </div>
  );
}

function ClassLaunchContextBanner({ classContext, onBackToClass }) {
  if (!classContext) return null;
  const classLabel = classContext.classCode && !classContext.name.includes(classContext.classCode)
    ? `${classContext.name} (${classContext.classCode})`
    : classContext.name;

  return (
    <div
      role="status"
      data-testid="materials-class-launch-banner"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
        flexWrap: 'wrap',
        margin: '0 0 12px',
        padding: '10px 14px',
        borderInlineStart: '3px solid var(--teacher-accent, #3f6a58)',
        borderRadius: '0 8px 8px 0',
        background: 'rgba(231, 240, 228, 0.5)',
        color: 'var(--teacher-ink, #2f3831)',
        fontSize: '0.84rem',
        lineHeight: 1.4,
      }}
    >
      <span>
        <strong style={{ color: 'var(--teacher-accent, #3f6a58)', fontWeight: 600 }}>
          Launching test for {classLabel}
        </strong>
        {' · '}
        <span style={{ color: 'var(--teacher-muted, #63685e)' }}>
          Pick any test below to start a live session
        </span>
      </span>
      <button
        type="button"
        onClick={onBackToClass}
        data-testid="materials-back-to-class-btn"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          minHeight: '34px',
          padding: '0 11px',
          borderRadius: '8px',
          border: '1px solid var(--teacher-border-strong, #d7d3c6)',
          background: 'var(--teacher-surface, #fffefa)',
          color: 'var(--teacher-ink, #2f3831)',
          fontFamily: 'var(--teacher-sans, system-ui, sans-serif)',
          fontSize: '0.78rem',
          fontWeight: 600,
          cursor: 'pointer',
          whiteSpace: 'nowrap',
        }}
      >
        <IconArrowLeft size={14} stroke={1.9} aria-hidden="true" />
        <span>Back to class</span>
      </button>
    </div>
  );
}

export function useMaterialsSessions({
  sessionCode,
  userId,
  userRole,
  tests,
  navigateTo,
  assignUseAsIs,
  defaultClassId = null,
  defaultClassName = null,
  defaultClassCode = null,
  returnOrigin = null,
}) {
  const [useAsIs, openUseAsIs] = useState(null);
  const session = useSessionManager({
    sessionCode,
    userId,
    userRole,
    tests,
    navigateTo,
    defaultClassId,
    defaultClassName,
    defaultClassCode,
  });
  const startTest = useCallback((testId) => session.startSession(testId, 'test'), [session.startSession]);
  const closeUseAsIs = () => openUseAsIs(null);

  const handleBackToClass = useCallback(() => {
    if (returnOrigin?.originRoute) {
      navigateTo(returnOrigin.originRoute, returnOrigin.originParams || {}, {
        reason: 'lobby_back_to_class',
      });
      return;
    }
    const targetClassId = session.activeClassContext?.id;
    if (targetClassId) {
      navigateTo('TEACHER_CLASS_DETAIL', { classId: targetClassId }, {
        reason: 'lobby_back_to_class',
      });
      return;
    }
    navigateTo('TEACHER_CLASSES', {}, { reason: 'lobby_back_to_classes' });
  }, [navigateTo, returnOrigin, session.activeClassContext?.id]);

  const showLiveSessionBanner = Boolean(sessionCode && !session.fallbackClassContext);

  return {
    startTest,
    openUseAsIs,
    canShowCatalog: !sessionCode || Boolean(session.fallbackClassContext) || (!session.sessionLoading && !session.sessionError),
    status: <MaterialsSessionStatus code={sessionCode} loading={session.sessionLoading} error={session.sessionError} />,
    banner: session.activeClassContext ? (
      <ClassLaunchContextBanner
        classContext={session.activeClassContext}
        onBackToClass={handleBackToClass}
      />
    ) : showLiveSessionBanner ? (
      <SessionBanner
        sessionCode={sessionCode}
        sessionData={session.sessionData}
        onBackToSessions={() => navigateTo('SESSIONS', {}, { reason: 'lobby_back_to_sessions' })}
        onReturnToMonitor={(code) => navigateTo('TEACHER_TEST_MONITOR', { sessionCode: code }, { reason: 'lobby_return_monitor' })}
      />
    ) : null,
    classChooser: (
      <ClassSelectionModal
        opened={session.showClassModal}
        onClose={session.cancelSession}
        onConfirm={session.confirmSession}
        classes={session.classes}
        selectedClassId={session.selectedClassId}
        onClassChange={session.setSelectedClassId}
        isListening={session.pendingSession?.isListening}
        selectedAudioMode={session.selectedAudioMode}
        onAudioModeChange={(mode) => {
          session.setSelectedAudioMode(mode);
          session.setShowAudioModeError(false);
        }}
        lastUsedAudioMode={session.lastUsedAudioMode}
        showAudioModeError={session.showAudioModeError}
        examMode={session.examMode}
        onExamModeChange={session.setExamMode}
      />
    ),
    useAsIsDialog: (
      <UseAsIsModal
        test={useAsIs}
        opened={Boolean(useAsIs)}
        onClose={closeUseAsIs}
        onStartLiveSession={(test) => {
          closeUseAsIs();
          startTest(test.id);
        }}
        onAssignHomework={(test) => {
          closeUseAsIs();
          assignUseAsIs(test);
        }}
        userId={userId}
      />
    ),
  };
}
