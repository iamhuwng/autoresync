/**
 * Type-safe Declarative Router Link (`<AppLink>`)
 *
 * Direct import ONLY (`import { AppLink } from '@/components/navigation/AppLink'`).
 * Never re-export from `src/components/navigation/index.ts`.
 * Never wrap in `React.forwardRef` (breaks `<R>` generic narrowing under tsc 5.9+).
 */

import React from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import {
  buildRoute,
  type ExtractRouteParamNames,
  type RouteName,
  type RouteParams,
  type RoutePath,
} from '../../constants/routes';
import {
  serializeRouteQuery,
  type RouteQueryInputFor,
} from '../../constants/routeQuerySchemas';

type AppLinkParamProps<R extends RouteName> =
  [RouteName] extends [R]
    ? { params?: RouteParams }
    : [ExtractRouteParamNames<RoutePath<R>>] extends [never]
      ? { params?: Record<string, never> }
      : { params: { readonly [K in ExtractRouteParamNames<RoutePath<R>>]: string } };

export type AppLinkProps<R extends RouteName = RouteName> =
  Omit<LinkProps, 'to'> &
  React.RefAttributes<HTMLAnchorElement> & {
    to: R;
    query?: RouteQueryInputFor<R>;
    hash?: string;
  } & AppLinkParamProps<R>;

type RuntimeAppLinkProps = Omit<LinkProps, 'to'> &
  React.RefAttributes<HTMLAnchorElement> & {
    to: RouteName;
    params?: RouteParams;
    query?: RouteQueryInputFor<RouteName>;
    hash?: string;
    unstable_viewTransition?: boolean;
  };

export function isPlainLeftClick(
  event: Pick<
    React.MouseEvent,
    'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'defaultPrevented'
  >,
): boolean {
  return (
    !event.defaultPrevented
    && event.button === 0
    && !event.metaKey
    && !event.ctrlKey
    && !event.shiftKey
    && !event.altKey
  );
}

export function AppLink<R extends RouteName>(props: AppLinkProps<R>): React.JSX.Element {
  const {
    to,
    params,
    query,
    hash,
    replace,
    state,
    preventScrollReset,
    relative,
    reloadDocument,
    viewTransition,
    discover,
    unstable_viewTransition: _unstableViewTransition,
    onClick,
    ...anchorProps
  } = props as RuntimeAppLinkProps;

  let href: string | null = null;
  try {
    const serializedQuery = serializeRouteQuery(to, query);
    href = buildRoute(to, params, {
      query: serializedQuery,
      hash,
      strict: true,
    });
  } catch (error) {
    if (import.meta.env.DEV || import.meta.env.MODE === 'test') {
      console.error('[AppLink] Failed to build route:', error);
    }
  }

  if (!href) {
    return (
      <a
        {...anchorProps}
        aria-disabled="true"
        onClick={(event) => {
          event.preventDefault();
        }}
      />
    );
  }

  return (
    <Link
      {...anchorProps}
      to={href}
      replace={replace}
      state={state}
      preventScrollReset={preventScrollReset}
      relative={relative}
      reloadDocument={reloadDocument}
      viewTransition={viewTransition}
      discover={discover}
      onClick={onClick}
    />
  );
}

export default AppLink;
