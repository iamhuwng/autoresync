import React from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useRouteQuery } from './useRouteQuery';

function useRouteQueryWithLocation<K extends Parameters<typeof useRouteQuery>[0]>(route: K) {
  const [query, setQuery] = useRouteQuery(route);
  const location = useLocation();
  return { query, setQuery, location };
}

describe('useRouteQuery', () => {
  it('maintains useMemo/useCallback stability and preserves location.state by default', () => {
    const initialState = { originRoute: 'TEACHER_HOME', scrollTop: 120 };
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter
        initialEntries={[
          { pathname: '/admin/settings', search: '?tab=notifications&utm=keep', state: initialState },
        ]}
      >
        {children}
      </MemoryRouter>
    );

    const { result, rerender } = renderHook(
      () => useRouteQueryWithLocation('ADMIN_SETTINGS'),
      { wrapper },
    );

    const firstQueryRef = result.current.query;
    const firstSetterRef = result.current.setQuery;
    expect(firstQueryRef).toEqual({ tab: 'notifications' });

    rerender();
    expect(result.current.query).toBe(firstQueryRef);
    expect(result.current.setQuery).toBe(firstSetterRef);

    // Update query: preserves unknown keys (?utm=keep) and location.state by default
    act(() => {
      result.current.setQuery({ tab: 'maintenance' });
    });
    expect(result.current.query).toEqual({ tab: 'maintenance' });
    expect(result.current.location.search).toBe('?tab=maintenance&utm=keep');
    expect(result.current.location.state).toEqual(initialState);

    // Explicit preserveUnknown: false and state: null override
    act(() => {
      result.current.setQuery({ tab: 'ai' }, { preserveUnknown: false, state: null });
    });
    expect(result.current.query).toEqual({ tab: 'ai' });
    expect(result.current.location.search).toBe('?tab=ai');
    expect(result.current.location.state).toBeNull();
  });

  it('handles bidirectional STUDENT_PRACTICE Book <-> non-Book transitions cleanly without leaking keys', () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter
        initialEntries={['/student/practice/mat-1?courseId=c1&moduleId=m1&extra=stay']}
      >
        {children}
      </MemoryRouter>
    );

    const { result } = renderHook(
      () => useRouteQueryWithLocation('STUDENT_PRACTICE'),
      { wrapper },
    );

    expect(result.current.query).toEqual({
      kind: 'practice',
      courseId: 'c1',
      moduleId: 'm1',
    });

    // Non-Book -> Book: clears all non-Book AND unknown keys so Book parser stays valid
    act(() => {
      result.current.setQuery({ bookSurface: 'public', bookId: 'book-9' });
    });
    expect(result.current.location.search).toBe('?bookSurface=public&bookId=book-9');
    expect(result.current.query).toEqual({
      kind: 'book',
      launch: {
        kind: 'public',
        surface: 'public',
        explicit: true,
        bookId: 'book-9',
      },
    });

    // Book surface switch (public -> homework): clears prior bookId cleanly
    act(() => {
      result.current.setQuery({ bookSurface: 'homework', homeworkId: 'hw-7' });
    });
    expect(result.current.location.search).toBe('?bookSurface=homework&homeworkId=hw-7');
    expect(result.current.query).toEqual({
      kind: 'book',
      launch: {
        kind: 'homework',
        surface: 'homework',
        explicit: true,
        homeworkId: 'hw-7',
      },
    });

    // Book -> Non-Book: explicitly deletes all 10 BOOK_LAUNCH_QUERY_KEYS even when preserveUnknown is true
    act(() => {
      result.current.setQuery({ courseId: 'c2', placementId: 'p2' });
    });
    expect(result.current.location.search).toBe('?courseId=c2&placementId=p2');
    expect(result.current.query).toEqual({
      kind: 'practice',
      courseId: 'c2',
      placementId: 'p2',
    });
  });

  it('fails closed via parseBookPlacementLaunchQuery on malformed, extra, or duplicate Book query keys', () => {
    const extraWrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter
        initialEntries={['/student/practice/mat-1?bookSurface=public&bookId=b1&courseId=c1']}
      >
        {children}
      </MemoryRouter>
    );
    const { result: extraResult } = renderHook(
      () => useRouteQuery('STUDENT_PRACTICE'),
      { wrapper: extraWrapper },
    );
    expect(extraResult.current[0]).toEqual({
      kind: 'book',
      launch: { kind: 'invalid', explicit: true, reason: 'unexpected-parameter' },
    });

    const dupWrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter
        initialEntries={['/student/practice/mat-1?bookSurface=public&bookId=b1&bookId=b2']}
      >
        {children}
      </MemoryRouter>
    );
    const { result: dupResult } = renderHook(
      () => useRouteQuery('STUDENT_PRACTICE'),
      { wrapper: dupWrapper },
    );
    expect(dupResult.current[0]).toEqual({
      kind: 'book',
      launch: { kind: 'invalid', explicit: true, reason: 'duplicate-parameter' },
    });
  });

  it('normalizes TEACHER_INVITE code/invite and filters invalid TEACHER_SEARCH and ADMIN_SETTINGS tokens', () => {
    const inviteWrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter initialEntries={['/teacher-invite?invite=abc123']}>
        {children}
      </MemoryRouter>
    );
    const { result: inviteResult } = renderHook(
      () => useRouteQuery('TEACHER_INVITE'),
      { wrapper: inviteWrapper },
    );
    expect(inviteResult.current[0]).toEqual({
      invite: 'abc123',
      normalizedCode: 'ABC123',
    });

    const badInviteWrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter initialEntries={['/teacher-invite?code=BAD!CODE']}>
        {children}
      </MemoryRouter>
    );
    const { result: badInviteResult } = renderHook(
      () => useRouteQuery('TEACHER_INVITE'),
      { wrapper: badInviteWrapper },
    );
    expect(badInviteResult.current[0].normalizedCode).toBe('');

    const shortInviteWrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter initialEntries={['/teacher-invite?code=ab1']}>
        {children}
      </MemoryRouter>
    );
    const { result: shortInviteResult } = renderHook(
      () => useRouteQuery('TEACHER_INVITE'),
      { wrapper: shortInviteWrapper },
    );
    expect(shortInviteResult.current[0].normalizedCode).toBe('');

    const searchWrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter
        initialEntries={['/teacher/search?q=ielts&type=Bogus&types=Materials,InvalidKind,Homework&source=BadSource,Your+work']}
      >
        {children}
      </MemoryRouter>
    );
    const { result: searchResult } = renderHook(
      () => useRouteQuery('TEACHER_SEARCH'),
      { wrapper: searchWrapper },
    );
    expect(searchResult.current[0]).toEqual({
      q: 'ielts',
      types: ['Materials', 'Homework'],
      source: ['Your work'],
    });

    const validTypeWrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter initialEntries={['/teacher/search?q=grammar&type=Homework']}>
        {children}
      </MemoryRouter>
    );
    const { result: validTypeResult } = renderHook(
      () => useRouteQuery('TEACHER_SEARCH'),
      { wrapper: validTypeWrapper },
    );
    expect(validTypeResult.current[0]).toEqual({
      q: 'grammar',
      type: 'Homework',
      types: [],
      source: [],
    });

    const badTabWrapper = ({ children }: { children: React.ReactNode }) => (
      <MemoryRouter initialEntries={['/admin/settings?tab=bogus']}>
        {children}
      </MemoryRouter>
    );
    const { result: badTabResult } = renderHook(
      () => useRouteQuery('ADMIN_SETTINGS'),
      { wrapper: badTabWrapper },
    );
    expect(badTabResult.current[0]).toEqual({ tab: 'ai' });
  });
});
