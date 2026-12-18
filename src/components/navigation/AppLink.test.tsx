import React, { createRef } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AppLink, isPlainLeftClick } from './AppLink';
import type { RouteName } from '../../constants/routes';

describe('AppLink', () => {
  it('renders a real anchor with href for paramless and parameterized routes', () => {
    render(
      <MemoryRouter>
        <AppLink to="LOGIN_PAGE">Sign in</AppLink>
        <AppLink to="MATERIAL_PROFILE" params={{ materialId: 'mat/1 2' }} hash="overview">
          Open material
        </AppLink>
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: 'Open material' })).toHaveAttribute(
      'href',
      '/material/mat%2F1%202#overview',
    );
  });

  it('serializes schema-typed array and Book queries consistently', () => {
    render(
      <MemoryRouter>
        <AppLink
          to="TEACHER_SEARCH"
          query={{ q: 'ielts', types: ['Materials', 'Homework'], source: ['Your work'] }}
        >
          Search link
        </AppLink>
        <AppLink
          to="STUDENT_PRACTICE"
          params={{ materialId: 'book-42' }}
          query={{ bookSurface: 'public', bookId: 'book-42' }}
        >
          Book link
        </AppLink>
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: 'Search link' })).toHaveAttribute(
      'href',
      '/teacher/search?q=ielts&types=Materials%2CHomework&source=Your+work',
    );
    expect(screen.getByRole('link', { name: 'Book link' })).toHaveAttribute(
      'href',
      '/student/practice/book-42?bookSurface=public&bookId=book-42',
    );
  });

  it('forwards ref directly to the underlying HTMLAnchorElement without React.forwardRef', () => {
    const ref = createRef<HTMLAnchorElement>();
    render(
      <MemoryRouter>
        <AppLink to="LOGIN_PAGE" ref={ref}>
          Ref link
        </AppLink>
      </MemoryRouter>,
    );

    expect(ref.current).toBeInstanceOf(HTMLAnchorElement);
    expect(ref.current?.getAttribute('href')).toBe('/login');
  });

  it('renders an inert aria-disabled anchor and strips router-only props on missing dynamic params or unknown route', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onClick = vi.fn();
    const ref = createRef<HTMLAnchorElement>();

    try {
      const dynamicMissingRoute: RouteName = 'MATERIAL_PROFILE';
      const unknownRoute = 'NOT_A_REAL_ROUTE' as RouteName;

      render(
        <MemoryRouter>
          <AppLink
            to={dynamicMissingRoute}
            params={{}}
            replace
            state={{ secret: true }}
            preventScrollReset
            reloadDocument
            onClick={onClick}
            ref={ref}
            data-testid="inert-missing"
          >
            Broken material
          </AppLink>
          <AppLink to={unknownRoute} data-testid="inert-unknown">
            Unknown route
          </AppLink>
        </MemoryRouter>,
      );

      const missingEl = screen.getByTestId('inert-missing');
      expect(missingEl.tagName).toBe('A');
      expect(missingEl).toHaveAttribute('aria-disabled', 'true');
      expect(missingEl).not.toHaveAttribute('href');
      expect(missingEl).not.toHaveAttribute('replace');
      expect(missingEl).not.toHaveAttribute('state');
      expect(missingEl).not.toHaveAttribute('preventScrollReset');
      expect(missingEl).not.toHaveAttribute('reloadDocument');
      expect(ref.current).toBe(missingEl);

      const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
      fireEvent(missingEl, clickEvent);
      expect(clickEvent.defaultPrevented).toBe(true);
      expect(onClick).not.toHaveBeenCalled();

      const unknownEl = screen.getByTestId('inert-unknown');
      expect(unknownEl).toHaveAttribute('aria-disabled', 'true');
      expect(unknownEl).not.toHaveAttribute('href');

      // Ensure React emitted zero invalid-DOM-attribute warnings (only our [AppLink] logs)
      const reactWarnings = errorSpy.mock.calls.filter(
        ([firstArg]) => typeof firstArg === 'string' && !firstArg.startsWith('[AppLink]'),
      );
      expect(reactWarnings).toEqual([]);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('classifies plain left-clicks vs modified, non-primary, and default-prevented clicks', () => {
    const base = {
      button: 0,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      defaultPrevented: false,
    };

    expect(isPlainLeftClick(base)).toBe(true);
    expect(isPlainLeftClick({ ...base, metaKey: true })).toBe(false);
    expect(isPlainLeftClick({ ...base, ctrlKey: true })).toBe(false);
    expect(isPlainLeftClick({ ...base, shiftKey: true })).toBe(false);
    expect(isPlainLeftClick({ ...base, altKey: true })).toBe(false);
    expect(isPlainLeftClick({ ...base, button: 1 })).toBe(false);
    expect(isPlainLeftClick({ ...base, button: 2 })).toBe(false);
    expect(isPlainLeftClick({ ...base, defaultPrevented: true })).toBe(false);
  });
});
