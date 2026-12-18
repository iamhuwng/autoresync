/**
 * useNavigation Hook
 * React integration layer for navigation service
 * 
 * Usage:
 *   const { navigateTo, handleSessionChange } = useNavigation('student');
 *   navigateTo('STUDENT_TEST', { sessionCode: 'ABC123' }, { reason: 'test_started' });
 */

import { useEffect, useCallback, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { navigationService } from '../services/navigation.service';
import { RouteName, RouteParams } from '../constants/routes';
import type {
  UserRole,
  SessionStatus,
  NavigationOptions,
  NavigationResult,
  NavigationContext,
  NavigationRecord,
} from '../types/navigation.types';

export interface UseNavigationReturn {
  navigateTo: (destination: RouteName, params?: RouteParams, options?: NavigationOptions) => NavigationResult;
  handleSessionChange: (status: SessionStatus, sessionCode?: string) => void;
  currentPath: string;
  isNavigating: boolean;
  navigationHistory: NavigationRecord[];
  context: NavigationContext;
}

/**
 * Hook for accessing centralized navigation
 * @deprecated For ordinary UI links and programmatic navigation, prefer `<AppLink>`
 * (`src/components/navigation/AppLink.tsx`) or `useAppNavigate()` (`src/hooks/useAppNavigate.ts`).
 * `useNavigation` remains reserved for legacy callers and active test-taking / live-session guards
 * (e.g., `ListeningTestPage` `handleSessionChange`, `StudentLayout` handshake).
 * @param role - User role for role-based navigation
 * @returns Navigation utilities and state
 */
export const useNavigation = (role: UserRole = 'student'): UseNavigationReturn => {
  const navigate = useNavigate();
  const location = useLocation();
  const consumerTokenRef = useRef<object>({});

  // Track active hook consumers with an object token so mid-test resets never underflow
  useEffect(() => {
    const token = consumerTokenRef.current;
    navigationService.registerConsumer(token);
    return () => {
      navigationService.unregisterConsumer(token);
    };
  }, []);

  // Initialize service with navigate function
  useEffect(() => {
    navigationService.initialize(navigate, role);
  }, [navigate, role]);

  // Keep NavigationService's current URL synchronized with React Router location
  useEffect(() => {
    navigationService.syncLocation({
      pathname: location.pathname,
      search: location.search ?? '',
      hash: location.hash ?? '',
    });
  }, [location.pathname, location.search, location.hash]);

  // Memoized navigation function
  const navigateTo = useCallback((
    destination: RouteName,
    params?: RouteParams,
    options?: NavigationOptions,
  ): NavigationResult => {
    return navigationService.navigateTo(destination, params, options);
  }, []);

  // Memoized session change handler
  const handleSessionChange = useCallback((
    status: SessionStatus,
    sessionCode?: string,
  ): void => {
    navigationService.handleSessionStateChange(status, sessionCode);
  }, []);

  return {
    navigateTo,
    handleSessionChange,
    currentPath: location.pathname,
    isNavigating: navigationService.getContext().isNavigating,
    navigationHistory: navigationService.getHistory(),
    context: navigationService.getContext(),
  };
};
