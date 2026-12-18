/**
 * Component-scoped Type-Safe Router Navigation (`useAppNavigate`)
 *
 * Wraps React Router's local `useNavigate()` + `useLocation()` directly:
 * - Zero global singleton, zero 300ms navigation lock
 * - Native same-URL intent handoffs without `force`
 * - Compile-time required route params & typed query serialization
 * - Strict fail-closed runtime validation on unknown routes or missing params
 * - Contamination-free `goBack()` across BrowserRouter and MemoryRouter
 */

import { useCallback, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  buildRoute,
  type ExtractRouteParamNames,
  type RouteName,
  type RouteParams,
  type RoutePath,
} from '../constants/routes';
import {
  serializeRouteQuery,
  type RouteQueryInputFor,
} from '../constants/routeQuerySchemas';

export interface AppNavigateOptions<R extends RouteName = RouteName> {
  readonly query?: RouteQueryInputFor<R>;
  readonly hash?: string;
  readonly replace?: boolean;
  readonly state?: unknown;
}

type IsUnion<T, U = T> = T extends unknown ? ([U] extends [T] ? false : true) : never;

export type AppNavigateArgs<R extends RouteName> =
  [IsUnion<R>] extends [true]
    ? [params?: RouteParams, options?: AppNavigateOptions<RouteName>]
    : [ExtractRouteParamNames<RoutePath<R>>] extends [never]
      ? [params?: Record<string, never>, options?: AppNavigateOptions<R>]
      : [
          params: { readonly [K in ExtractRouteParamNames<RoutePath<R>>]: string },
          options?: AppNavigateOptions<R>,
        ];

export interface AppNavigateResult {
  readonly success: boolean;
  readonly to?: string;
  readonly reason?: 'missing_route_params' | 'invalid_route' | 'history_back';
}

export interface UseAppNavigateReturn {
  readonly navigateTo: <R extends RouteName>(
    route: R,
    ...args: AppNavigateArgs<R>
  ) => AppNavigateResult;
  readonly goBack: <R extends RouteName>(
    fallbackRoute: R,
    ...args: AppNavigateArgs<R>
  ) => AppNavigateResult;
}

export function useAppNavigate(): UseAppNavigateReturn {
  const navigate = useNavigate();
  const location = useLocation();

  const navigateTo = useCallback(
    <R extends RouteName>(route: R, ...args: AppNavigateArgs<R>): AppNavigateResult => {
      const [params, options] = args as [
        RouteParams | undefined,
        AppNavigateOptions<RouteName> | undefined,
      ];

      let to: string;
      try {
        const serializedQuery = serializeRouteQuery(route, options?.query as RouteQueryInputFor<R>);
        to = buildRoute(route as RouteName, params, {
          query: serializedQuery,
          hash: options?.hash,
          strict: true,
        });
      } catch (error) {
        if (import.meta.env.DEV || import.meta.env.MODE === 'test') {
          console.error('[useAppNavigate] Failed to build route:', error);
        }
        const message = error instanceof Error ? error.message : '';
        const reason = message.includes('Missing required route params')
          ? 'missing_route_params'
          : 'invalid_route';
        return { success: false, reason };
      }

      const hasReplace = options?.replace !== undefined;
      const hasState = Boolean(options && 'state' in options);

      if (!hasReplace && !hasState) {
        navigate(to);
      } else {
        const navOptions: { replace?: boolean; state?: unknown } = {};
        if (hasReplace) {
          navOptions.replace = options.replace;
        }
        if (hasState) {
          navOptions.state = options?.state;
        }
        navigate(to, navOptions);
      }

      return { success: true, to };
    },
    [navigate],
  );

  const goBack = useCallback(
    <R extends RouteName>(fallbackRoute: R, ...args: AppNavigateArgs<R>): AppNavigateResult => {
      const historyState =
        typeof window !== 'undefined'
          ? (window.history.state as { idx?: unknown; key?: unknown } | null)
          : null;
      // In BrowserRouter, React Router writes { idx, key: location.key, usr } into
      // window.history.state so idx > 0 is exact (including across F5 reloads and custom keys).
      // In non-browser routers (MemoryRouter), standard entry 0 uses key === 'default'.
      const isSyncedBrowserHistory =
        historyState !== null
        && typeof historyState.idx === 'number'
        && historyState.key === location.key;
      const hasInAppBackEntry = isSyncedBrowserHistory
        ? (historyState.idx as number) > 0
        : location.key !== 'default';

      if (hasInAppBackEntry) {
        navigate(-1);
        return { success: true, reason: 'history_back' };
      }

      const [params, options] = args as [
        RouteParams | undefined,
        AppNavigateOptions<RouteName> | undefined,
      ];
      const fallbackOptions: AppNavigateOptions<RouteName> = {
        ...(options ?? {}),
        replace: options?.replace ?? true,
      };
      return navigateTo(
        fallbackRoute,
        ...([params, fallbackOptions] as unknown as AppNavigateArgs<R>),
      );
    },
    [location.key, navigate, navigateTo],
  );

  return useMemo(
    () => ({
      navigateTo,
      goBack,
    }),
    [navigateTo, goBack],
  );
}

export default useAppNavigate;
