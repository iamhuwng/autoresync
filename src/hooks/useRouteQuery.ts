/**
 * Schema-Typed Route Query Hook (`useRouteQuery`)
 *
 * Wraps React Router's `useSearchParams()` + `useLocation()` with:
 * - Distinct parsed read-output vs write-input schema typing
 * - Referentially stable `useMemo` parsed output and `useCallback` setter
 * - Default `location.state` preservation on query updates
 */

import { useCallback, useMemo } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import {
  ROUTE_QUERY_SCHEMAS,
  type RouteQueryInputMap,
  type RouteQueryParsedMap,
  type RouteQuerySchema,
  type RouteQuerySchemaKey,
} from '../constants/routeQuerySchemas';

export interface SetRouteQueryOptions {
  readonly replace?: boolean;
  readonly state?: unknown;
  readonly preserveUnknown?: boolean;
}

export function useRouteQuery<K extends RouteQuerySchemaKey>(
  route: K,
): readonly [
  RouteQueryParsedMap[K],
  (patch: RouteQueryInputMap[K], options?: SetRouteQueryOptions) => void,
] {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const searchKey = searchParams.toString();

  const parsed = useMemo(() => {
    const schema = ROUTE_QUERY_SCHEMAS[route] as RouteQuerySchema<K>;
    return schema.parse(new URLSearchParams(searchKey));
  }, [route, searchKey]);

  const setQuery = useCallback(
    (patch: RouteQueryInputMap[K], options?: SetRouteQueryOptions) => {
      const schema = ROUTE_QUERY_SCHEMAS[route] as RouteQuerySchema<K>;
      const replace = options?.replace ?? true;
      const nextState = options && 'state' in options ? options.state : location.state;
      const preserveUnknown = options?.preserveUnknown ?? true;

      setSearchParams(
        (currentParams) => schema.apply(currentParams, patch, { preserveUnknown }),
        { replace, state: nextState },
      );
    },
    [route, setSearchParams, location.state],
  );

  return [parsed, setQuery] as const;
}

export default useRouteQuery;
