import React, { useCallback, useState } from 'react';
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
            border: '4px solid rgba(139, 92, 246, 0.2)',
            borderTop: '4px solid #8b5cf6',
            borderRadius: '50%',
            animation: 'spin 1s linear infinite',
          }} />
          <p style={{ color: '#64748b', fontSize: '1rem' }}>Loading session {code}...</p>
          <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
        </>
      ) : (
        <>
          <div style={{ fontSize: '3rem' }}>⚠️</div>
          <h2 style={{ color: '#ef4444', fontSize: '1.25rem', fontWeight: 600 }}>{error}</h2>
          <p style={{ color: '#64748b' }}>Redirecting to session management...</p>
        </>
      )}
    </div>
  );
}

export function useMaterialsSessions({ sessionCode, userId, userRole, tests, navigateTo, assignUseAsIs }) {
  const [useAsIs, openUseAsIs] = useState(null);
  const session = useSessionManager({ sessionCode, userId, userRole, tests, navigateTo });
  const startTest = useCallback((testId) => session.startSession(testId, 'test'), [session.startSession]);
  const closeUseAsIs = () => openUseAsIs(null);

  return {
    startTest,
    openUseAsIs,
    canShowCatalog: !sessionCode || (!session.sessionLoading && !session.sessionError),
    status: <MaterialsSessionStatus code={sessionCode} loading={session.sessionLoading} error={session.sessionError} />,
    banner: (
      <SessionBanner
        sessionCode={sessionCode}
        sessionData={session.sessionData}
        onBackToSessions={() => navigateTo('SESSIONS', {}, { reason: 'lobby_back_to_sessions' })}
        onReturnToMonitor={(code) => navigateTo('TEACHER_TEST_MONITOR', { sessionCode: code }, { reason: 'lobby_return_monitor' })}
      />
    ),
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
