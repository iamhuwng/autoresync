/**
 * Student Waiting Room Page
 *
 * Live-session student lobby rendered on /student-wait/:gameSessionId.
 * Uses scoped Warm-Matte / Warm-Editorial native HTML/CSS (zero Mantine)
 * while preserving live Firebase RTDB session listeners, presence,
 * submission-reset re-entry, and PRD-0040 result release governance.
 */

import React, { useState, useEffect } from 'react';
import { useParams, useLocation } from 'react-router-dom';
import { ref, onValue, get, set, onDisconnect, update } from 'firebase/database';
import { useNavigation } from '../hooks/useNavigation';
import { useAuth } from '../hooks/useAuth';
import { database } from '../services/firebase';
import { sessionService } from '../services/sessionService';
import { deriveSessionReleaseState, getEffectiveReleaseState } from '../types/releaseState.types';
import CustomAvatar from '../components/CustomAvatar.jsx';
import { TestResultsModal } from '../components/test/TestResultsModal';
import '../components/test/live-session-surfaces.css';

const ArrowLeftIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M19 12H5" />
    <path d="M12 19l-7-7 7-7" />
  </svg>
);

const ResultsChartIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 3v18h18" />
    <path d="M18 17V9" />
    <path d="M13 17V5" />
    <path d="M8 17v-3" />
  </svg>
);

const StudentWaitingRoomPage = () => {
  const [gameSession, setGameSession] = useState(null);
  const [players, setPlayers] = useState([]);
  const [test, setTest] = useState(null);
  const [, setIsJoining] = useState(false);
  const { gameSessionId } = useParams();
  const { navigateTo } = useNavigation('student');
  const { user } = useAuth(); // Get Firebase Auth user
  const location = useLocation();

  // PRD-TEST-END-FLOW: Results modal state
  const [showResultsModal, setShowResultsModal] = useState(false);
  const [hasRecentResults, setHasRecentResults] = useState(false);

  // PRD-0040 Phase 2: Release-state governance for student result visibility
  const [reviewReleaseState, setReviewReleaseState] = useState(
    () => getEffectiveReleaseState(location.state?.reviewReleaseState)
  );

  // PRD-0019 FIX: Track which test the student has already completed.
  // This prevents the waiting room from navigating back to the test page
  // when the session is still 'in-progress' but the student already submitted.
  // Without this, there's a navigation loop:
  //   WaitingRoom → (in-progress) → TestPage → (already completed) → WaitingRoom → ...
  // We store the testId so that if the teacher starts a NEW test, the student can join it.
  const completedTestIdRef = React.useRef(null);
  const lastSubmissionResetAtRef = React.useRef(0);
  const recentResultsAutoOpenedRef = React.useRef(false);

  // PRD-TEST-END-FLOW: Auto-open results modal when arriving from teacher-end redirect
  useEffect(() => {
    if (location.state?.showResults && gameSessionId) {
      console.log('📊 [WaitingRoom] Arrived with showResults flag, opening results modal');
      setShowResultsModal(true);
      setHasRecentResults(true);
      recentResultsAutoOpenedRef.current = true;
      // PRD-0040: Update release state from navigation state
      if (location.state?.reviewReleaseState) {
        setReviewReleaseState(getEffectiveReleaseState(location.state.reviewReleaseState));
      }
      // Store the testId we know the student completed (we'll check it from session data)
      // If the location state includes a testId, use it; otherwise mark as 'unknown' to block all
      completedTestIdRef.current = location.state?.testId || 'completed';
      // Clear the state so refresh doesn't re-trigger
      window.history.replaceState({}, document.title);
    }
  }, [location.state, gameSessionId]);

  // PRD-0040 Phase 2: Live listener for release-state changes from teacher monitor
  useEffect(() => {
    if (!gameSessionId || !hasRecentResults) return;

    const releaseRef = ref(database, `game_sessions/${gameSessionId}`);
    const unsubRelease = onValue(
      releaseRef,
      (snapshot) => {
        const effective = deriveSessionReleaseState(snapshot.val());
        console.log(`🔓 [WaitingRoom] Release state updated: ${effective}`);
        setReviewReleaseState(effective);
      },
      (error) => {
        console.warn('[WaitingRoom] Could not load release state, falling back to locked review.', error);
        setReviewReleaseState(getEffectiveReleaseState('locked-review'));
      }
    );

    return () => unsubRelease();
  }, [gameSessionId, hasRecentResults]);

  useEffect(() => {
    // Check for existing session data OR authenticated user
    let playerId = sessionService.getPlayerId();
    let playerName = sessionService.getPlayerName();

    // If missing session data but user is authenticated via Firebase Auth,
    // set session data from Auth profile
    if ((!playerId || !playerName) && user) {
      console.log('📝 Setting session data from Firebase Auth user:', user.displayName || user.email);
      playerId = user.uid;
      playerName = user.displayName || user.email?.split('@')[0] || 'Student';

      // Persist to sessionStorage for test page authentication
      sessionService.setPlayerData(playerId, playerName, gameSessionId);

      // Also register this player in the session if not already present
      const registerPlayer = async () => {
        setIsJoining(true);
        try {
          const playerRef = ref(database, `game_sessions/${gameSessionId}/players/${playerId}`);
          const existingPlayer = await get(playerRef);

          if (!existingPlayer.exists()) {
            await set(playerRef, {
              name: playerName,
              id: playerId,
              joinedAt: Date.now(),
              isConnected: true,
              score: 0
            });
            console.log('✅ Registered authenticated user in session');
          } else {
            // Update connection status
            await update(playerRef, { isConnected: true });
            console.log('✅ Reconnected authenticated user to session');
          }
        } catch (error) {
          console.error('Failed to register player:', error);
        } finally {
          setIsJoining(false);
        }
      };
      registerPlayer();
    } else if (!playerId || !playerName) {
      // No session data AND no Firebase Auth - redirect to login
      console.warn('⚠️ Student not authenticated (no session data and not logged in), redirecting to login');
      navigateTo('LOGIN', {}, { reason: 'not_authenticated', replace: true });
      return;
    }

    // Ensure sessionCode is synced with URL parameter
    sessionService.setPlayerData(playerId, playerName, gameSessionId);

    const gameSessionRef = ref(database, `game_sessions/${gameSessionId}`);
    const unsubscribe = onValue(gameSessionRef, (snapshot) => {
      const sessionData = snapshot.val();
      setGameSession(sessionData);

      if (!sessionData) {
        navigateTo('LOGIN', {}, { reason: 'session_not_found', replace: true });
        return;
      }

      // Defense-in-depth: if session exists but is completed/ended, redirect to dashboard
      const activeStatuses = ['waiting', 'in-progress'];
      if (sessionData.status && !activeStatuses.includes(sessionData.status)) {
        console.warn('⚠️ [WaitingRoom] Session is no longer active (status:', sessionData.status, '), redirecting to dashboard');
        navigateTo('STUDENT_DASHBOARD', {}, { reason: 'session_ended', replace: true });
        return;
      }

      const currentPlayerData = playerId ? sessionData.players?.[playerId] : null;
      const submissionResetAt = currentPlayerData?.submissionResetAt;

      if (
        typeof submissionResetAt === 'number' &&
        submissionResetAt > lastSubmissionResetAtRef.current
      ) {
        lastSubmissionResetAtRef.current = submissionResetAt;
        completedTestIdRef.current = null;
        setHasRecentResults(false);
        setShowResultsModal(false);
        recentResultsAutoOpenedRef.current = false;

        if (
          sessionData.mode === 'test' &&
          sessionData.testId &&
          sessionData.testId !== 'pending' &&
          sessionData.status === 'in-progress'
        ) {
          console.log('🔄 [WaitingRoom] Teacher reset submission, resuming active test');
          navigateTo(
            'STUDENT_TEST',
            { sessionCode: gameSessionId },
            { reason: 'submission_reset_resume' }
          );
          return;
        }
      }

      const hasPersistentResultTrail = Boolean(
        currentPlayerData?.lastTestId &&
        (!currentPlayerData?.lastTestSessionCode || currentPlayerData.lastTestSessionCode === gameSessionId)
      );
      const canShowPersistentResults = sessionData.status === 'waiting'
        && !sessionData.testId
        && hasPersistentResultTrail;

      if (canShowPersistentResults) {
        if (!hasRecentResults) {
          console.log('📚 [WaitingRoom] Restoring recent-results entry from persistent player breadcrumbs');
          setHasRecentResults(true);
        }

        setReviewReleaseState(deriveSessionReleaseState(sessionData));

        const lastEndedAt = currentPlayerData?.lastTestEndedAt;
        const endedRecently = typeof lastEndedAt === 'number' && (Date.now() - lastEndedAt) < 30000;
        if (endedRecently && !recentResultsAutoOpenedRef.current) {
          recentResultsAutoOpenedRef.current = true;
          setShowResultsModal(true);
        }
      }

      // Navigate to test page when content is selected AND status is 'in-progress'
      // CRITICAL: Only navigate when status === 'in-progress' to prevent A→B→A loops
      // StudentTestPage navigates here when status === 'waiting'
      // These conditions are mutually exclusive, preventing loops
      if (sessionData.mode === 'test' &&
        sessionData.testId &&
        sessionData.testId !== 'pending' &&
        sessionData.status === 'in-progress') {

        // PRD-0019 FIX: Don't navigate to test page if student already submitted THIS test
        // If it's a different testId (teacher started a new test), allow navigation
        if (completedTestIdRef.current &&
          (completedTestIdRef.current === sessionData.testId || completedTestIdRef.current === 'completed')) {
          console.log('⏸️ [WaitingRoom] Session in-progress but student already completed this test, staying in waiting room');
          return;
        }

        console.log('➡️ Test started (status: in-progress), navigating to test page');

        // PRD-TEST-END-FLOW: Clear results state when new test starts
        setHasRecentResults(false);
        setShowResultsModal(false);
        recentResultsAutoOpenedRef.current = false;

        navigateTo(
          'STUDENT_TEST',
          { sessionCode: gameSessionId },
          { reason: 'test_started' }
        );
      } else if (sessionData.status === 'waiting') {
        console.log('⏸️ Staying in waiting room (status: waiting)');
        // PRD-0019 FIX: Reset completion flag when session goes to 'waiting'
        // This allows the student to join if the teacher starts a new test
        if (completedTestIdRef.current) {
          console.log('🔄 [WaitingRoom] Session back to waiting, resetting completion flag for next test');
          completedTestIdRef.current = null;
        }
      }
    });

    // Set up presence detection for current player
    const currentPlayerId = playerId; // Use the auth-checked playerId from above
    if (currentPlayerId) {
      const playerRef = ref(database, `game_sessions/${gameSessionId}/players/${currentPlayerId}`);
      // Mark as disconnected instead of removing (preserves player data)
      onDisconnect(playerRef).update({ isConnected: false, disconnectedAt: Date.now() });
    }

    return () => unsubscribe();
  }, [gameSessionId, hasRecentResults, navigateTo, user]);

  useEffect(() => {
    if (gameSession) {
      // Clear test state when testId is removed (test ended)
      if (!gameSession.testId && test) {
        setTest(null);
      }
      // Load test if in test mode
      if (gameSession.testId && !test) {
        const testRef = ref(database, `tests/${gameSession.testId}`);
        get(testRef).then((testSnapshot) => {
          if (testSnapshot.exists()) {
            setTest({ id: testSnapshot.key, ...testSnapshot.val() });
          }
        });
      }

      if (gameSession.players) {
        const playerList = Object.keys(gameSession.players).map((key) => ({
          id: key,
          ...gameSession.players[key],
        }));
        setPlayers(playerList);
      } else {
        setPlayers([]);
      }
    }
  }, [gameSession, test]);

  // Handle leaving the session to return to dashboard
  const handleLeaveSession = () => {
    // Clear session data
    sessionService.clearSession();
    // Navigate to student dashboard
    navigateTo('STUDENT_DASHBOARD', {}, { reason: 'leave_session', replace: true });
  };

  const renderHeader = () => (
    <header className="ls-wr-header">
      <div className="ls-wr-header-brand">
        <h1 className="ls-wr-header-title">Waiting Room</h1>
        {gameSessionId && (
          <span className="ls-wr-session-pill" aria-label={`Session code ${gameSessionId}`}>
            {gameSessionId}
          </span>
        )}
      </div>
      <button
        type="button"
        className="ls-wr-leave-btn"
        onClick={handleLeaveSession}
      >
        <ArrowLeftIcon />
        <span>Leave Session</span>
      </button>
    </header>
  );

  // Show waiting screen if no test is selected yet
  if (!gameSession?.testId) {
    return (
      <div className="ls-waiting-room">
        {renderHeader()}
        <main className="ls-wr-state-main">
          <section className="ls-wr-state-card" aria-live="polite">
            <span className="ls-spinner ls-spinner--lg" role="status" aria-label="Waiting for teacher" />
            <h2 className="ls-wr-state-title">
              Waiting for teacher to select a test...
            </h2>
            <p className="ls-wr-state-subtitle">
              Stay on this page — your session will begin automatically as soon as your teacher starts the test.
            </p>

            {/* PRD-TEST-END-FLOW: View Last Results button */}
            {hasRecentResults && (
              <button
                type="button"
                className="ls-wr-results-btn"
                onClick={() => setShowResultsModal(true)}
              >
                <ResultsChartIcon />
                <span>View Last Results</span>
              </button>
            )}
          </section>
        </main>

        {/* PRD-TEST-END-FLOW: Results Modal */}
        <TestResultsModal
          opened={showResultsModal}
          onClose={() => setShowResultsModal(false)}
          sessionCode={gameSessionId}
          reviewReleaseState={reviewReleaseState}
        />
      </div>
    );
  }

  // Show loading screen while content is being loaded
  if (gameSession?.testId && !test) {
    return (
      <div className="ls-waiting-room">
        {renderHeader()}
        <main className="ls-wr-state-main">
          <section className="ls-wr-state-card" aria-live="polite">
            <span className="ls-spinner ls-spinner--lg" role="status" aria-label="Loading test" />
            <h2 className="ls-wr-state-title">Loading test...</h2>
            <p className="ls-wr-state-subtitle">
              Preparing your session materials.
            </p>
          </section>
        </main>
      </div>
    );
  }

  // Get the test content
  const content = test;
  const contentType = 'test';

  return (
    <div className="ls-waiting-room">
      {renderHeader()}

      <main className="ls-wr-main">
        <section className="ls-wr-sheet">
          <div className="ls-wr-test-header">
            <span className="ls-wr-status-chip">
              <span className="ls-wr-status-dot" aria-hidden="true" />
              <span>Live Session Ready</span>
            </span>
            <h2 className="ls-wr-test-title">{content.title}</h2>
            <p className="ls-wr-test-status">
              {gameSession?.status === 'completed'
                ? 'The session has been completed. Thank you for participating!'
                : gameSession?.lastTestCompletedAt
                  ? `The ${contentType} has finished. Waiting for the teacher to select a new ${contentType}...`
                  : `Waiting for the teacher to start the ${contentType}...`}
            </p>
          </div>

          <div className="ls-wr-divider" role="separator">
            <span>Players Joined ({players.length})</span>
          </div>

          <div className="ls-wr-players-grid">
            {players.map((player) => (
              <div key={player.id} className="ls-wr-player-card">
                <CustomAvatar name={player.name || 'Player'} />
                <p className="ls-wr-player-name">{player.name || 'Player'}</p>
              </div>
            ))}
          </div>
        </section>
      </main>

      {/* PRD-TEST-END-FLOW: Results Modal (also available in full layout) */}
      <TestResultsModal
        opened={showResultsModal}
        onClose={() => setShowResultsModal(false)}
        sessionCode={gameSessionId}
        reviewReleaseState={reviewReleaseState}
      />
    </div>
  );
};

export default StudentWaitingRoomPage;
