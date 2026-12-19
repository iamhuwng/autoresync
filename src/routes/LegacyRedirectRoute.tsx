import React from 'react';
import { Navigate, useLocation, useParams } from 'react-router-dom';
import type { LegacyRedirectEntry } from '../constants/routeManifest.ts';
import { buildRoute, type RouteParams } from '../constants/routes.ts';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function mergeRedirectSearch(
  defaultQuery: Readonly<Record<string, string>> | undefined,
  incomingSearch: string,
): string {
  const incomingParams = new URLSearchParams(incomingSearch);
  const mergedParams = new URLSearchParams();

  if (defaultQuery) {
    for (const [key, value] of Object.entries(defaultQuery)) {
      if (!incomingParams.has(key)) {
        mergedParams.set(key, value);
      }
    }
  }

  for (const [key, value] of incomingParams.entries()) {
    mergedParams.append(key, value);
  }

  const serialized = mergedParams.toString();
  return serialized ? `?${serialized}` : '';
}

function mergeRedirectState(
  defaultState: Readonly<Record<string, unknown>> | undefined,
  incomingState: unknown,
): unknown {
  if (!defaultState) {
    return incomingState ?? undefined;
  }
  if (isPlainObject(incomingState)) {
    return { ...defaultState, ...incomingState };
  }
  return { ...defaultState };
}

export interface LegacyRedirectRouteProps {
  readonly entry: LegacyRedirectEntry;
}

/**
 * Shared declarative redirect route for retired historical URLs.
 *
 * Always mount INSIDE `asAdminPage` / `asTeacherPage` / `asStudentPage` so
 * unauthenticated and blocked visitors hit `<PrivateRoute>` first and retain
 * their original `state.from`.
 */
export default function LegacyRedirectRoute({
  entry,
}: LegacyRedirectRouteProps): React.ReactElement {
  const params = useParams();
  const location = useLocation();

  const matchedParams: RouteParams = {};
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'string' && key !== '*') {
      matchedParams[key as keyof RouteParams] = value;
    }
  }

  const basePath = buildRoute(entry.to, matchedParams, { strict: true });
  const search = mergeRedirectSearch(entry.defaultQuery, location.search);
  const hash = location.hash || '';
  const targetUrl = `${basePath}${search}${hash}`;
  const mergedState = mergeRedirectState(entry.defaultState, location.state);

  return <Navigate to={targetUrl} state={mergedState} replace />;
}
