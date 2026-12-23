import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  reauthenticateWithPopup,
  signOut as firebaseSignOut,
  signInWithEmailAndPassword,
  signInWithCustomToken,
  sendEmailVerification,
  updatePassword,
  updateProfile as updateAuthProfile,
  sendPasswordResetEmail,
} from 'firebase/auth';
import { ref, get, set, serverTimestamp, onValue, remove } from 'firebase/database';
import * as firebaseCore from '../services/firebaseCore';
import { normalizeDisplayName, normalizeNamePart } from '../services/studentRegistrationValidation';

const { auth, database, googleProvider, isLocalDevelopment } = firebaseCore;

const prewarmRealtimeDatabase = () => {
  try {
    firebaseCore.warmRealtimeDatabaseConnection?.();
  } catch {
    // Allow partial test mocks of firebaseCore that omit warmRealtimeDatabaseConnection.
  }
};

const studentAuthWorkerUrl = () => String(import.meta.env.VITE_R2_UPLOAD_WORKER_URL || '').trim().replace(/\/$/u, '');

const DEV_VERIFIED_EMAILS = import.meta.env.MODE === 'production'
  ? new Set()
  : new Set(['teacher@test.com', 'teacher2@test.com', 'student@test.com']);
const isDevVerifiedAccount = (email) => import.meta.env.DEV && DEV_VERIFIED_EMAILS.has(String(email || '').trim().toLowerCase());

const createAuthError = (code, message) => Object.assign(new Error(message), { code });

const studentAuthError = (code) => {
  const errors = {
    invalid_credentials: ['auth/invalid-credential', 'The email or student ID and password do not match.'],
    email_or_password_invalid: ['auth/invalid-credential', 'The email or password is incorrect, or this account uses Google sign-in.'],
    student_id_unavailable: ['auth/student-id-unavailable', 'That student ID is already in use. Please choose another.'],
    student_id_already_assigned: ['auth/student-id-unavailable', 'This account already has a different student ID.'],
    registration_in_progress: ['auth/registration-in-progress', 'This account is already being registered. Please wait a moment and try again.'],
    invalid_student_id: ['auth/invalid-argument', 'Use 3–32 letters, numbers, dots, underscores or hyphens for the student ID.'],
    invalid_email: ['auth/invalid-email', 'Enter a valid email address.'],
    weak_password: ['auth/weak-password', 'Choose a password with 6–128 characters.'],
    invalid_display_name: ['auth/invalid-argument', 'Enter your name.'],
    account_unavailable: ['auth/user-disabled', 'This account is unavailable. Please contact an administrator.'],
    rate_limited: ['auth/too-many-requests', 'Too many attempts. Please wait a moment and try again.'],
    unauthorized: ['auth/unauthorized', 'Please sign in again and retry.'],
    registration_unavailable: ['auth/student-auth-unavailable', 'Student registration is temporarily unavailable. Please try again later.'],
    student_auth_unavailable: ['auth/student-auth-unavailable', 'Student ID authentication is temporarily unavailable. Please try again later.'],
  };
  const [firebaseCode, message] = errors[code] || errors.student_auth_unavailable;
  return createAuthError(firebaseCode, message);
};

const callStudentAuthWorker = async (path, body, authorization) => {
  const baseUrl = studentAuthWorkerUrl();
  if (!baseUrl) throw studentAuthError('student_auth_unavailable');
  let response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authorization ? { Authorization: `Bearer ${authorization}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw studentAuthError('student_auth_unavailable');
  }
  let payload = {};
  try {
    payload = await response.json();
  } catch {
    // Keep a stable auth error when the Worker returns a non-JSON response.
  }
  if (!response.ok) throw studentAuthError(payload?.code || 'student_auth_unavailable');
  return payload;
};

let securityLoggerPromise = null;

const getSecurityLogger = async () => {
  if (!securityLoggerPromise) {
    securityLoggerPromise = import('../services/auditService')
      .then((module) => module.logSecurityEvent)
      .catch((error) => {
        console.warn('[Audit] Failed to load security logger:', error);
        return null;
      });
  }

  return securityLoggerPromise;
};

const logSecurityEventAsync = (eventName, ...args) => {
  void getSecurityLogger().then((logger) => {
    const logEvent = logger?.[eventName];
    if (typeof logEvent === 'function') {
      logEvent(...args);
    }
  });
};

const ACTIVE_AUTH_UID_STORAGE_KEY = 'luyentap:auth:active_uid';
const SESSION_AUTH_STORAGE_KEYS = [
  'kahoot_active_role',
  'kahoot_last_role_switch',
  'activeRole',
];

const readOriginActiveUid = () => {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(ACTIVE_AUTH_UID_STORAGE_KEY);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
};

const writeOriginActiveUid = (uid) => {
  try {
    if (typeof localStorage === 'undefined' || !uid) return;
    localStorage.setItem(ACTIVE_AUTH_UID_STORAGE_KEY, uid);
  } catch {
    // Storage can be restricted in incognito or embedded contexts.
  }
};

const clearOriginActiveUidIfMatches = (uid) => {
  try {
    if (typeof localStorage === 'undefined' || !uid) return;
    if (readOriginActiveUid() === uid) {
      localStorage.removeItem(ACTIVE_AUTH_UID_STORAGE_KEY);
    }
  } catch {
    // Storage can be restricted in incognito or embedded contexts.
  }
};

const clearSessionAuthState = () => {
  try {
    if (typeof sessionStorage === 'undefined') return;
    SESSION_AUTH_STORAGE_KEYS.forEach((key) => {
      sessionStorage.removeItem(key);
    });
  } catch {
    // Ignore sessionStorage restrictions.
  }
};

const AuthContext = createContext();

/**
 * AuthProvider with RBAC Security Hardening
 * 
 * Features (PRD-0016, Task 5.0):
 * - Force re-authentication on role/status changes
 * - Immediate logout on account block
 * - Prevent blocked users from logging in
 * - Real-time profile monitoring
 */
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [studentId, setStudentId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Security state (Task 5.0)
  const [isBlocked, setIsBlocked] = useState(false);
  const [forceLogoutReason, setForceLogoutReason] = useState(null);

  // Multi-role context switching (Task 7.0)
  const [activeRole, setActiveRoleState] = useState(() => {
    // Restore from sessionStorage on mount (Task 7.4)
    try {
      return sessionStorage.getItem('kahoot_active_role') || null;
    } catch {
      return null;
    }
  });

  // Track in-flight force-logout per session so a stale account never suppresses a newer session
  const forceLogoutSessionRef = useRef(null);
  const isMountedRef = useRef(true);
  const authSessionRef = useRef(0);
  const profileSessionRef = useRef(0);
  const activeAuthUidRef = useRef(null);
  const unsubscribeProfileRef = useRef(null);
  const unsubscribeStudentIdentifierRef = useRef(null);

  const detachProfileListeners = useCallback(() => {
    profileSessionRef.current += 1;
    if (unsubscribeProfileRef.current) {
      unsubscribeProfileRef.current();
      unsubscribeProfileRef.current = null;
    }
    if (unsubscribeStudentIdentifierRef.current) {
      unsubscribeStudentIdentifierRef.current();
      unsubscribeStudentIdentifierRef.current = null;
    }
  }, []);

  const deactivateStaleTabSession = useCallback(() => {
    detachProfileListeners();
    authSessionRef.current += 1;
    activeAuthUidRef.current = null;
    setUser(null);
    setProfile(null);
    setStudentId(null);
    setActiveRoleState(null);
    clearSessionAuthState();
    setLoading(false);
  }, [detachProfileListeners]);

  const isStillActiveForUser = useCallback((targetUid, expectedAuthSession, expectedProfileSession) => {
    if (!isMountedRef.current || !targetUid) return false;
    if (authSessionRef.current !== expectedAuthSession) return false;
    if (profileSessionRef.current !== expectedProfileSession) return false;
    if (activeAuthUidRef.current !== targetUid) return false;
    // Partial unit test mocks may leave auth.currentUser undefined; real Firebase Auth sets User or null.
    if (auth.currentUser !== undefined && auth.currentUser?.uid !== targetUid) return false;
    const originUid = readOriginActiveUid();
    if (originUid && originUid !== targetUid) return false;
    return true;
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      detachProfileListeners();
      authSessionRef.current += 1;
      activeAuthUidRef.current = null;
    };
  }, [detachProfileListeners]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
      return undefined;
    }
    const handleStorageEvent = (event) => {
      if (event.key !== ACTIVE_AUTH_UID_STORAGE_KEY) return;
      // Read the current persisted UID directly so delayed events can never deactivate a newer session.
      const currentOriginUid = readOriginActiveUid();
      if (currentOriginUid && activeAuthUidRef.current && activeAuthUidRef.current !== currentOriginUid) {
        console.warn('[Security] Detected active account switch in another tab; detaching stale tab listeners');
        deactivateStaleTabSession();
      }
    };
    window.addEventListener('storage', handleStorageEvent);
    return () => window.removeEventListener('storage', handleStorageEvent);
  }, [deactivateStaleTabSession]);


  /**
   * Handle force logout with reason
   * Task 5.3, 5.4: Auto-logout when forceReauth or blocked
   * Guards every step so a stale tab or mid-switch async race never signs out a newer account.
   */
  const handleForceLogout = useCallback(async (reason, userId, expectedAuthSession, expectedProfileSession) => {
    const logoutKey = `${expectedAuthSession}:${expectedProfileSession}:${userId || ''}`;
    if (forceLogoutSessionRef.current === logoutKey) return;
    if (!isStillActiveForUser(userId, expectedAuthSession, expectedProfileSession)) {
      console.warn('[Security] Ignoring stale force-logout event for inactive account');
      if (
        activeAuthUidRef.current === userId
        && authSessionRef.current === expectedAuthSession
        && profileSessionRef.current === expectedProfileSession
      ) {
        deactivateStaleTabSession();
      }
      return;
    }

    forceLogoutSessionRef.current = logoutKey;

    try {
      // Clear forceReauth flag if that was the trigger (Task 5.4), only while this account is still active.
      if (reason === 'account_updated' && userId) {
        const forceReauthRef = ref(database, `users/${userId}/forceReauth`);
        await remove(forceReauthRef).catch(() => { });
      }

      // Re-verify after awaiting RTDB removal so a concurrent account switch is never signed out.
      if (!isStillActiveForUser(userId, expectedAuthSession, expectedProfileSession)) {
        console.warn('[Security] Aborting force logout because active account changed during cleanup');
        if (
          activeAuthUidRef.current === userId
          && authSessionRef.current === expectedAuthSession
          && profileSessionRef.current === expectedProfileSession
        ) {
          deactivateStaleTabSession();
        }
        return;
      }

      detachProfileListeners();
      authSessionRef.current += 1;
      activeAuthUidRef.current = null;
      clearOriginActiveUidIfMatches(userId);

      console.warn(`[Security] Force logout triggered: ${reason}`);
      setForceLogoutReason(reason);

      // Perform logout
      await firebaseSignOut(auth);

      // Clear local state
      setUser(null);
      setProfile(null);
      setStudentId(null);
      setActiveRoleState(null);
      setIsBlocked(reason === 'blocked');

      // Clear only auth/role session storage keys
      clearSessionAuthState();
    } catch (err) {
      console.error('Force logout error:', err);
    } finally {
      if (forceLogoutSessionRef.current === logoutKey) {
        forceLogoutSessionRef.current = null;
        setLoading(false);
      }
    }
  }, [deactivateStaleTabSession, detachProfileListeners, isStillActiveForUser]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (authUser) => {
      detachProfileListeners();
      const currentProfileSession = profileSessionRef.current;
      const nextUid = authUser?.uid ?? null;
      if (activeAuthUidRef.current !== nextUid) {
        authSessionRef.current += 1;
        activeAuthUidRef.current = nextUid;
      }
      const currentAuthSession = authSessionRef.current;
      try {
        // Firebase publishes sign-in before the verification-email request finishes.
        if (authUser && !authUser.emailVerified && !isDevVerifiedAccount(authUser.email)) {
          activeAuthUidRef.current = null;
          setUser(null);
          setProfile(null);
          setStudentId(null);
          setLoading(false);
          return;
        }
        if (authUser) {
          writeOriginActiveUid(authUser.uid);
          setUser(null);
          setProfile(null);
          setStudentId(null);

          // Check for existing profile
          const userRef = ref(database, `users/${authUser.uid}`);
          const studentIdentifierRef = ref(database, `student_identifiers/${authUser.uid}`);

          unsubscribeStudentIdentifierRef.current = onValue(studentIdentifierRef, (snapshot) => {
            if (currentProfileSession !== profileSessionRef.current) return;
            const identifier = snapshot.val();
            setStudentId(typeof identifier?.studentId === 'string' ? identifier.studentId : null);
          });

          // Real-time listener for profile changes (including security flags)
          unsubscribeProfileRef.current = onValue(userRef, async (snapshot) => {
            if (currentProfileSession !== profileSessionRef.current) return;
            const data = snapshot.val();

            if (data) {
              // ===== SECURITY CHECKS (Task 5.0) =====

              // Task 5.7: Check if user is blocked - immediate logout
              if (['blocked', 'disabled', 'inactive', 'suspended'].includes(String(data.status ?? 'active'))) {
                if (!isStillActiveForUser(authUser.uid, currentAuthSession, currentProfileSession)) {
                  deactivateStaleTabSession();
                  return;
                }
                console.warn('[Security] User is blocked, triggering force logout');
                setIsBlocked(true);
                await handleForceLogout('blocked', authUser.uid, currentAuthSession, currentProfileSession);
                return;
              }

              // Task 5.2, 5.3: Check forceReauth flag
              if (data.forceReauth === true) {
                console.warn('[Security] Force reauth flag detected');
                await handleForceLogout('account_updated', authUser.uid, currentAuthSession, currentProfileSession);
                return;
              }

              // ===== END SECURITY CHECKS =====

              // Profile exists and is valid
              const mergedProfile = {
                ...data,
                uid: authUser.uid,
                email: authUser.email || data.email, // Custom-token sign-in may not expose email on the client user object.
              };
              setProfile(mergedProfile);
              setIsBlocked(false);
              setForceLogoutReason(null);
            } else {
              // No profile exists yet - will be created during login/registration flow
              setProfile(null);
            }
            // A signed-in user with no profile means RTDB confirmed a missing record.
            setUser(authUser);
            setLoading(false);
          }, (profileError) => {
            if (currentProfileSession !== profileSessionRef.current) return;
            setError(profileError);
            setUser(null);
            setProfile(null);
            setStudentId(null);
            setLoading(false);
          });

        } else {
          setUser(null);
          setProfile(null);
          setStudentId(null);
          setLoading(false);
        }
      } catch (err) {
        console.error("Auth state change error:", err);
        setError(err);
        setLoading(false);
      }
    });

    return () => {
      detachProfileListeners();
      unsubscribe();
    };
  }, [deactivateStaleTabSession, detachProfileListeners, handleForceLogout, isStillActiveForUser]);

  const ensureStudentId = useCallback(async (authUser) => {
    if (!studentAuthWorkerUrl() || !authUser?.getIdToken) return null;
    try {
      const idToken = await authUser.getIdToken();
      const payload = await callStudentAuthWorker('/auth/student/ensure-id', null, idToken);
      return typeof payload.studentId === 'string' ? payload.studentId : null;
    } catch (ensureError) {
      // Existing Google/email sign-in must remain available if the optional ID
      // assignment endpoint has not yet been deployed or is temporarily down.
      console.warn('[Auth] Student ID assignment could not be completed:', ensureError?.code || 'unavailable');
      return null;
    }
  }, []);

  const ensureStudentIdIfMissing = useCallback(async (authUser, expectedSession) => {
    if (!studentAuthWorkerUrl() || !authUser?.uid || !authUser?.getIdToken) return null;
    const isCurrentSession = () => (
      isMountedRef.current
      && authSessionRef.current === expectedSession
      && (!auth.currentUser || auth.currentUser.uid === authUser.uid)
    );
    try {
      const existing = await get(ref(database, `student_identifiers/${authUser.uid}`));
      if (!isCurrentSession()) return null;
      const existingId = existing?.val?.()?.studentId;
      if (typeof existingId === 'string' && existingId.trim()) {
        setStudentId(existingId);
        return existingId;
      }
    } catch {
      if (!isCurrentSession()) return null;
      // Fall through to ensure-id if the local read failed transiently.
    }
    const assignedStudentId = await ensureStudentId(authUser);
    if (!isCurrentSession()) return null;
    if (assignedStudentId) setStudentId(assignedStudentId);
    return assignedStudentId;
  }, [ensureStudentId]);

  const finalizeAuthenticatedLogin = useCallback(async (result) => {
    const authUser = result.user;
    const priorOriginUid = readOriginActiveUid();
    const isStillCurrentLoginUser = () => {
      if (!isMountedRef.current) return false;
      if (auth.currentUser !== undefined && auth.currentUser?.uid !== authUser.uid) return false;
      if (activeAuthUidRef.current && activeAuthUidRef.current !== authUser.uid) return false;
      const currentOriginUid = readOriginActiveUid();
      if (currentOriginUid && currentOriginUid !== authUser.uid && currentOriginUid !== priorOriginUid) {
        return false;
      }
      return true;
    };

    if (result.requireVerifiedEmail && authUser.email && !authUser.emailVerified && !isDevVerifiedAccount(authUser.email)) {
      try {
        await sendEmailVerification(authUser, {
          url: `${window.location.origin}/login`,
          handleCodeInApp: false,
        });
      } catch (verificationError) {
        console.warn('[Auth] Verification email could not be sent:', verificationError?.code || 'unavailable');
      }
      if (isStillCurrentLoginUser()) {
        await firebaseSignOut(auth);
      }
      throw createAuthError('auth/email-not-verified', 'Check your email and verify your address before signing in.');
    }

    const userRef = ref(database, `users/${authUser.uid}`);
    const snapshot = await get(userRef);
    if (!isStillCurrentLoginUser()) {
      return result;
    }
    let userData = snapshot.exists() ? snapshot.val() : null;

    if (userData && ['blocked', 'disabled', 'inactive', 'suspended'].includes(String(userData.status ?? 'active'))) {
      console.warn('[Security] Unavailable user attempted to login');
      if (isStillCurrentLoginUser()) {
        setIsBlocked(true);
        await firebaseSignOut(auth);
      }
      throw createAuthError('auth/user-disabled', 'Your account is unavailable. Please contact an administrator.');
    }

    const hasGoogleIdentity = result.deferNewGoogleProfile
      || authUser.providerData?.some((provider) => provider.providerId === 'google.com');
    if (!userData && hasGoogleIdentity) {
      return { ...result, needsStudentRegistration: true };
    }

    if (!userData) {
      // Accounts without a profile default to student. Privileged roles are
      // assigned only by the existing trusted administration workflows.
      userData = {
        uid: authUser.uid,
        email: authUser.email,
        displayName: authUser.displayName,
        photoURL: authUser.photoURL,
        role: 'student',
        createdAt: serverTimestamp(),
        lastLoginAt: serverTimestamp(),
        status: 'active',
        forceReauth: false,
      };
      await set(userRef, userData);
      if (!isStillCurrentLoginUser()) {
        return result;
      }
    } else {
      void Promise.resolve(set(ref(database, `users/${authUser.uid}/lastLoginAt`), serverTimestamp())).catch(() => { });
      if (userData.forceReauth) {
        void Promise.resolve(remove(ref(database, `users/${authUser.uid}/forceReauth`))).catch(() => { });
      }
    }

    if ((userData.role || 'student') === 'student' && !result.skipEnsureStudentId) {
      if (activeAuthUidRef.current !== authUser.uid) {
        authSessionRef.current += 1;
        activeAuthUidRef.current = authUser.uid;
      }
      const loginSession = authSessionRef.current;
      void ensureStudentIdIfMissing(authUser, loginSession);
    }

    if (userData?.isSyntheticProbe !== true) {
      logSecurityEventAsync('login', authUser.uid, userData.role || 'student');
    }
    writeOriginActiveUid(authUser.uid);
    return result;
  }, [ensureStudentIdIfMissing]);

  /** Google OAuth login. */
  const login = async () => {
    try {
      setError(null);
      setForceLogoutReason(null);
      prewarmRealtimeDatabase();
      const result = await signInWithPopup(auth, googleProvider);
      return await finalizeAuthenticatedLogin({ ...result, requireVerifiedEmail: false, deferNewGoogleProfile: true });
    } catch (err) {
      setError(err);
      throw err;
    }
  };

  /** Email/password login for existing accounts. */
  const loginWithEmail = async (email, password) => {
    try {
      setError(null);
      setForceLogoutReason(null);
      prewarmRealtimeDatabase();
      const result = await signInWithEmailAndPassword(auth, email.trim(), password);
      return await finalizeAuthenticatedLogin({ ...result, requireVerifiedEmail: true });
    } catch (err) {
      setError(err);
      throw err;
    }
  };

  /** Student ID login. The Worker resolves the private ID index without exposing account email addresses. */
  const loginWithStudentId = async (studentId, password) => {
    try {
      setError(null);
      setForceLogoutReason(null);
      prewarmRealtimeDatabase();
      const payload = await callStudentAuthWorker('/auth/student/login', { studentId, password });
      let result;
      if (typeof payload.customToken === 'string') {
        result = await signInWithCustomToken(auth, payload.customToken);
      } else if (isLocalDevelopment && typeof payload.email === 'string') {
        // The local emulator returns the resolved email only inside the isolated demo project.
        result = await signInWithEmailAndPassword(auth, payload.email, password);
      } else {
        throw studentAuthError('student_auth_unavailable');
      }
      return await finalizeAuthenticatedLogin({ ...result, requireVerifiedEmail: true, skipEnsureStudentId: true });
    } catch (err) {
      setError(err);
      throw err;
    }
  };

  /** Student-only email/password registration with a unique student ID. */
  const registerWithEmail = async (email, password, displayName, studentId) => {
    try {
      setError(null);
      prewarmRealtimeDatabase();
      const payload = await callStudentAuthWorker('/auth/student/register', {
        email: email.trim().toLowerCase(),
        password,
        displayName: displayName.trim(),
        studentId: studentId.trim(),
      });
      let result;
      if (typeof payload.customToken === 'string') {
        result = await signInWithCustomToken(auth, payload.customToken);
      } else if (isLocalDevelopment && typeof payload.email === 'string') {
        result = await signInWithEmailAndPassword(auth, payload.email, password);
      } else {
        throw studentAuthError('student_auth_unavailable');
      }
      await finalizeAuthenticatedLogin({ ...result, requireVerifiedEmail: true, skipEnsureStudentId: true });
      return result;
    } catch (err) {
      setError(err);
      throw err;
    }
  };

  /** Send a Firebase-managed password reset email. */
  const sendPasswordReset = async (email) => {
    try {
      setError(null);
      await sendPasswordResetEmail(auth, email.trim(), {
        url: `${window.location.origin}/login`,
        handleCodeInApp: false,
      });
    } catch (err) {
      // Do not reveal whether an email address has an account.
      if (err?.code === 'auth/user-not-found') return;
      setError(err);
      throw err;
    }
  };

  const setupStudentCredentials = async ({ studentId, password, firstName, familyName }, { registerGoogle = false } = {}) => {
    const authUser = auth.currentUser;
    if (!authUser?.getIdToken || (registerGoogle && !authUser.email)) throw studentAuthError('unauthorized');
    const currentIdentifier = await get(ref(database, `student_identifiers/${authUser.uid}`));
    const assignedId = currentIdentifier.val()?.studentId;
    if (assignedId && assignedId.trim().normalize('NFKC').toLowerCase() !== studentId.trim().normalize('NFKC').toLowerCase()) {
      throw studentAuthError('student_id_already_assigned');
    }
    try {
      await updatePassword(authUser, password);
    } catch (error) {
      if (error?.code !== 'auth/requires-recent-login') throw error;
      await reauthenticateWithPopup(authUser, googleProvider);
      await updatePassword(authUser, password);
    }
    await authUser.reload?.();
    const normalizedFirstName = normalizeNamePart(firstName);
    const normalizedFamilyName = normalizeNamePart(familyName);
    const displayName = normalizeDisplayName(`${normalizedFirstName} ${normalizedFamilyName}`);
    if (registerGoogle) await updateAuthProfile(authUser, { displayName });
    const idToken = await authUser.getIdToken();
    if (auth.currentUser !== authUser) throw studentAuthError('unauthorized');
    setUser(authUser);
    setProfile((currentProfile) => currentProfile ? { ...currentProfile } : currentProfile);
    await callStudentAuthWorker('/auth/student/ensure-id', {
      studentId,
      firstName: normalizedFirstName,
      familyName: normalizedFamilyName,
      displayName,
      ...(registerGoogle ? { registerGoogle: true } : {}),
    }, idToken);
    if (!registerGoogle) await updateAuthProfile(authUser, { displayName });
  };

  const completeGoogleRegistration = (credentials) => setupStudentCredentials(credentials, { registerGoogle: true });

  /**
   * Manual logout
   */
  const logout = async () => {
    try {
      const signingOutUid = activeAuthUidRef.current || user?.uid || auth.currentUser?.uid || null;
      const originUid = readOriginActiveUid();
      const isStaleTab = Boolean(
        signingOutUid
        && (
          (originUid && originUid !== signingOutUid)
          || (auth.currentUser !== undefined && auth.currentUser?.uid && auth.currentUser.uid !== signingOutUid)
        )
      );

      if (isStaleTab) {
        deactivateStaleTabSession();
        return;
      }

      detachProfileListeners();
      authSessionRef.current += 1;
      activeAuthUidRef.current = null;
      clearOriginActiveUidIfMatches(signingOutUid);

      // Log logout event before signing out (Task 6.9)
      if (user?.uid && profile?.role && profile?.isSyntheticProbe !== true) {
        logSecurityEventAsync('logout', user.uid, profile.role, 'manual');
      }

      await firebaseSignOut(auth);

      // Clear local state immediately
      setUser(null);
      setProfile(null);
      setStudentId(null);
      setActiveRoleState(null);
      setForceLogoutReason(null);

      // Clear only auth/role session storage keys
      clearSessionAuthState();
    } catch (err) {
      console.error("Logout error:", err);
      throw err;
    }
  };

  /**
   * Get available roles for the current user (Task 7.0)
   * Combines primary role with any additional roles from the roles array
   */
  const getAvailableRoles = useCallback(() => {
    if (!profile) return [];

    const roles = new Set();

    // Add primary role
    if (profile.role) {
      roles.add(profile.role);
    }

    // Add additional roles if present
    if (profile.roles && Array.isArray(profile.roles)) {
      profile.roles.forEach(r => roles.add(r));
    }

    // Super admin always has all roles
    if (profile.role === 'super_admin') {
      roles.add('teacher');
      roles.add('student');
    }

    return Array.from(roles);
  }, [profile]);

  /**
   * Get the effective role (Task 7.0)
   * Returns activeRole if set and valid, otherwise falls back to profile.role
   */
  const getEffectiveRole = useCallback(() => {
    if (!profile) return null;

    // If activeRole is set and is valid for this user, use it
    if (activeRole && getAvailableRoles().includes(activeRole)) {
      return activeRole;
    }

    // Fall back to primary role
    return profile.role;
  }, [profile, activeRole, getAvailableRoles]);

  /**
   * Switch to a different role (Task 7.3)
   * Only allowed if the role is in the user's available roles list
   */
  const switchRole = useCallback(async (newRole) => {
    if (!profile) {
      throw new Error('Cannot switch role: No user profile');
    }

    const availableRoles = getAvailableRoles();

    // Task 7.8: Validate role is in allowed list
    if (!availableRoles.includes(newRole)) {
      throw new Error(`Role '${newRole}' is not available for this user`);
    }

    const previousRole = getEffectiveRole();

    // Task 7.4: Store in sessionStorage for persistence
    try {
      sessionStorage.setItem('kahoot_active_role', newRole);
      sessionStorage.setItem('kahoot_last_role_switch', Date.now().toString());
    } catch (e) {
      console.warn('Failed to persist role to sessionStorage:', e);
    }

    setActiveRoleState(newRole);

    // Task 7.9: Log role switch event with normalized SecurityAuthContext
    const actorUserId = user?.uid || profile.uid;
    logSecurityEventAsync(
      'roleChange',
      {
        userId: actorUserId,
        userRole: newRole,
        activeRole: newRole,
        roles: availableRoles,
        isActive: profile.status === 'active',
      },
      actorUserId,
      previousRole,
      newRole
    );

    console.log(`[Security] User switched role from ${previousRole} to ${newRole}`);
  }, [profile, user, getAvailableRoles, getEffectiveRole]);

  // Task 7.11: Handle edge case when user's role list changes while session is active
  useEffect(() => {
    if (profile && activeRole) {
      const availableRoles = getAvailableRoles();
      if (!availableRoles.includes(activeRole)) {
        // Active role is no longer valid, reset to default
        console.warn(`[Security] Active role '${activeRole}' no longer available, resetting`);
        setActiveRoleState(null);
        try {
          sessionStorage.removeItem('kahoot_active_role');
        } catch { }
      }
    }
  }, [profile, activeRole, getAvailableRoles]);

  const availableRoles = getAvailableRoles();
  const hasMultipleRoles = availableRoles.length > 1;
  const effectiveRole = getEffectiveRole();

  const value = {
    user,
    profile,
    studentId,
    loading,
    error,
    login,
    loginWithEmail,
    loginWithStudentId,
    registerWithEmail,
    sendPasswordReset,
    setupStudentCredentials,
    completeGoogleRegistration,
    logout,

    // Security state (Task 5.0)
    isBlocked,
    forceLogoutReason,

    // Multi-role context switching (Task 7.0)
    activeRole: effectiveRole,
    availableRoles,
    hasMultipleRoles,
    switchRole,
    getEffectiveRole,

    // Role helpers (updated to use effectiveRole)
    isAdmin: effectiveRole === 'super_admin',
    isTeacher: effectiveRole === 'teacher' || effectiveRole === 'super_admin',
    isStudent: effectiveRole === 'student',

    // Original role (regardless of active role)
    primaryRole: profile?.role,

    // User status
    isActive: profile?.status === 'active',
  };

  return (
    <AuthContext.Provider value={value}>
      {!loading && children}
    </AuthContext.Provider>
  );
}

// Custom hook to use the AuthContext
export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

export default AuthContext;
