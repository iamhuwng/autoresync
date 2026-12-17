import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { database } from '../../services/firebase';
import { ref, onValue, update as dbUpdate } from 'firebase/database';
import { createSession } from '../../services/sessionManager';
import { getClasses } from '../../services/classManager';
import { isPermissionDeniedError } from '../../utils/rtdbAccessLost';

export interface ClassLaunchContext {
  id: string;
  name: string;
  classCode: string;
}

interface UseSessionManagerParams {
  sessionCode: string | undefined;
  userId: string;
  userRole: string;
  tests: any[];
  navigateTo: Function;
  defaultClassId?: string | null;
  defaultClassName?: string | null;
  defaultClassCode?: string | null;
}

function matchOwnedClassByCodeOrId(classList: any[], code: string): ClassLaunchContext | null {
  const trimmed = code.trim();
  const normalized = trimmed.toUpperCase();
  if (!normalized) return null;

  const matched = classList.find((c: any) => (
    (typeof c?.classCode === 'string' && c.classCode.trim().toUpperCase() === normalized)
    || (typeof c?.id === 'string' && c.id.trim() === trimmed)
  ));
  if (!matched) return null;

  return {
    id: String(matched.id),
    name: String(matched.name || matched.classCode || 'Unnamed'),
    classCode: String(matched.classCode || matched.id || trimmed),
  };
}

export function useSessionManager({
  sessionCode,
  userId,
  userRole,
  tests,
  navigateTo,
  defaultClassId = null,
  defaultClassName = null,
  defaultClassCode = null,
}: UseSessionManagerParams) {
  // Class selection state
  const [classes, setClasses] = useState<any[]>([]);
  const [rawClasses, setRawClasses] = useState<any[]>([]);
  const [showClassModal, setShowClassModal] = useState(false);
  const [pendingSession, setPendingSession] = useState<any>(null);
  const [selectedClassId, setSelectedClassId] = useState<string | null>(null);
  const [fallbackClassContext, setFallbackClassContext] = useState<ClassLaunchContext | null>(null);

  const isMountedRef = useRef(true);
  const rawClassesRef = useRef<any[]>([]);
  const classesLoadedKeyRef = useRef<string | null>(null);
  const inFlightClassesRef = useRef<{ key: string; promise: Promise<any[]> } | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Audio mode state
  const [selectedAudioMode, setSelectedAudioMode] = useState<string | null>(null);
  const [lastUsedAudioMode, setLastUsedAudioMode] = useState<string | null>(null);
  const [showAudioModeError, setShowAudioModeError] = useState(false);

  // Exam mode state
  const [examMode, setExamMode] = useState(false);

  // Session data state
  const [sessionData, setSessionData] = useState<any>(null);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);

  // Load last used audio mode from localStorage
  useEffect(() => {
    const savedMode = localStorage.getItem('lastUsedAudioMode');
    if (savedMode === 'online' || savedMode === 'offline') {
      setLastUsedAudioMode(savedMode);
    }
  }, []);

  const loadOwnedClasses = useCallback(async (): Promise<any[]> => {
    if (!userId) return [];
    const cacheKey = `${userId}:${userRole}`;
    if (classesLoadedKeyRef.current === cacheKey) {
      return rawClassesRef.current;
    }
    if (inFlightClassesRef.current?.key === cacheKey) {
      return inFlightClassesRef.current.promise;
    }

    const filterTeacherId = userRole === 'super_admin' ? undefined : userId;
    const promise = (async () => {
      const classList = await getClasses(filterTeacherId, { throwOnError: true });
      const safeList = Array.isArray(classList) ? classList : [];
      rawClassesRef.current = safeList;
      classesLoadedKeyRef.current = cacheKey;
      if (isMountedRef.current) {
        setRawClasses(safeList);
        setClasses(safeList.map((c: any) => ({
          value: c.id,
          label: `${c.name || 'Unnamed'} (${c.classCode || 'N/A'})`,
        })));
      }
      return safeList;
    })().finally(() => {
      if (inFlightClassesRef.current?.key === cacheKey) {
        inFlightClassesRef.current = null;
      }
    });

    inFlightClassesRef.current = { key: cacheKey, promise };
    return promise;
  }, [userId, userRole]);

  // Load classes for selection
  useEffect(() => {
    if (!userId) {
      rawClassesRef.current = [];
      classesLoadedKeyRef.current = null;
      inFlightClassesRef.current = null;
      setRawClasses([]);
      setClasses([]);
      return;
    }

    void loadOwnedClasses().catch((error) => {
      console.error('📚 [TeacherLobby] ERROR loading classes:', error);
    });
  }, [userId, userRole, loadOwnedClasses]);

  // Load session data if sessionCode exists - with real-time updates and owned-class fallback
  useEffect(() => {
    if (!sessionCode) {
      setSessionData(null);
      setSessionLoading(false);
      setSessionError(null);
      setFallbackClassContext(null);
      return;
    }

    let cancelled = false;
    let redirectTimer: ReturnType<typeof setTimeout> | null = null;
    const clearRedirectTimer = () => {
      if (redirectTimer !== null) {
        clearTimeout(redirectTimer);
        redirectTimer = null;
      }
    };

    setSessionLoading(true);
    setSessionError(null);
    setFallbackClassContext(null);
    const sessionRef = ref(database, `game_sessions/${sessionCode}`);

    const resolveFallbackOrFail = async (failureKind: 'not_found' | 'error', error?: unknown) => {
      const allowClassFallback = failureKind === 'not_found' || isPermissionDeniedError(error);
      let classLookupFailed = false;
      if (allowClassFallback && userId) {
        try {
          const ownedClasses = await loadOwnedClasses();
          if (cancelled) return;
          const matchedClass = matchOwnedClassByCodeOrId(ownedClasses, sessionCode);
          if (matchedClass) {
            clearRedirectTimer();
            setSessionData(null);
            setSessionError(null);
            setFallbackClassContext(matchedClass);
            setSessionLoading(false);
            return;
          }
        } catch (classLoadError) {
          console.error('📚 [TeacherLobby] ERROR resolving class fallback:', classLoadError);
          if (cancelled) return;
          classLookupFailed = true;
        }
      }

      if (cancelled) return;
      setSessionData(null);
      setFallbackClassContext(null);
      setSessionLoading(false);

      if (classLookupFailed) {
        clearRedirectTimer();
        setSessionError('Could not verify session or class. Please try again.');
        return;
      }

      if (failureKind === 'not_found') {
        setSessionError('Session not found or has expired');
        clearRedirectTimer();
        redirectTimer = setTimeout(() => {
          if (!cancelled) {
            navigateTo('SESSIONS', {}, { reason: 'lobby_session_not_found', replace: true });
          }
        }, 2000);
      } else {
        setSessionError('Failed to load session. Please try again.');
      }
    };

    const unsubscribe = onValue(sessionRef, (snapshot) => {
      if (cancelled) return;
      const session = snapshot.val();
      if (session) {
        clearRedirectTimer();
        setSessionData(session);
        setSessionError(null);
        setFallbackClassContext(null);
        setSessionLoading(false);
      } else {
        console.error('Session not found:', sessionCode);
        void resolveFallbackOrFail('not_found');
      }
    }, (error) => {
      if (cancelled) return;
      console.error('Firebase error loading session:', error);
      void resolveFallbackOrFail('error', error);
    });

    return () => {
      cancelled = true;
      clearRedirectTimer();
      unsubscribe();
    };
  }, [sessionCode, userId, loadOwnedClasses, navigateTo]);

  const activeClassContext = useMemo<ClassLaunchContext | null>(() => {
    if (fallbackClassContext) {
      return fallbackClassContext;
    }
    if (!sessionCode && defaultClassId) {
      const matched = rawClasses.find((c: any) => c?.id === defaultClassId);
      return {
        id: defaultClassId,
        name: defaultClassName || matched?.name || defaultClassCode || matched?.classCode || 'Selected class',
        classCode: defaultClassCode || matched?.classCode || '',
      };
    }
    return null;
  }, [fallbackClassContext, sessionCode, defaultClassId, defaultClassName, defaultClassCode, rawClasses]);

  const startSession = async (contentId: string, mode: string) => {
    // If already in a live session (and not class-context fallback), update that session
    if (sessionCode && !fallbackClassContext) {
      try {
        const sessionRef = ref(database, `game_sessions/${sessionCode}`);
        const updateData = { testId: contentId, mode: 'test' };
        await dbUpdate(sessionRef, updateData);
        navigateTo('TEACHER_TEST_MONITOR', { sessionCode }, { reason: 'teacher_start_test' });
      } catch (error) {
        console.error('❌ Error starting test:', error);
        alert('Failed to start test. Please try again.');
      }
      return;
    }

    // Starting a new session: open modal with class pre-selected if launched from class context
    const resolvedDefaultClassId = fallbackClassContext?.id ?? (!sessionCode ? (defaultClassId || null) : null);
    const test = tests.find((t: any) => t.id === contentId);
    const isListeningTest = mode === 'test' && test?.skill === 'Listening';

    setPendingSession({ contentId, mode, isListening: isListeningTest });
    setSelectedClassId(resolvedDefaultClassId);
    setSelectedAudioMode(null);
    setShowAudioModeError(false);
    setShowClassModal(true);
  };

  const confirmSession = async () => {
    if (!pendingSession) return;
    const { contentId, mode, isListening } = pendingSession;

    // Validate audio mode for listening tests
    if (isListening && !selectedAudioMode) {
      setShowAudioModeError(true);
      return;
    }

    setShowClassModal(false);

    // Save audio mode preference
    if (isListening && selectedAudioMode) {
      localStorage.setItem('lastUsedAudioMode', selectedAudioMode);
      setLastUsedAudioMode(selectedAudioMode);
    }

    try {
      const newSessionData: any = {
        testId: contentId,
        mode: 'test',
        classId: selectedClassId,
        createdBy: userId,
        ...(isListening && {
          settings: {
            audioMode: selectedAudioMode || 'online',
            examMode: examMode,
          }
        }),
        ...(!isListening && examMode && {
          settings: {
            examMode: examMode,
          }
        })
      };

      const result = await createSession(newSessionData);
      if (result.success) {
        navigateTo('TEACHER_TEST_MONITOR', { sessionCode: result.sessionCode }, { reason: 'teacher_new_test_session' });
      } else {
        alert('Failed to create test session. Please try again.');
      }
    } catch (error) {
      console.error('❌ Error starting test:', error);
      alert('Failed to start test. Please try again.');
    }
  };

  const cancelSession = () => setShowClassModal(false);

  return {
    sessionCode,
    sessionData,
    sessionLoading,
    sessionError,
    fallbackClassContext,
    activeClassContext,
    classes,
    showClassModal,
    pendingSession,
    selectedClassId,
    selectedAudioMode,
    lastUsedAudioMode,
    showAudioModeError,
    examMode,
    isSessionActive: !!sessionData,
    startSession,
    confirmSession,
    cancelSession,
    setSelectedClassId,
    setSelectedAudioMode,
    setShowAudioModeError,
    setExamMode,
  };
}
