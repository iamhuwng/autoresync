import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import {
  TeacherShellProvider,
  useTeacherShellContext,
  useTeacherShellHeader,
  type TeacherShellHeaderConfig,
} from './TeacherShellContext';

const HOME_HEADER: TeacherShellHeaderConfig = {
  route: 'TEACHER_HOME',
  pageTitle: 'Home',
};

const CLASSES_HEADER: TeacherShellHeaderConfig = {
  route: 'TEACHER_CLASSES',
  pageTitle: 'Classes',
};

const ShellHeaderProbe: React.FC = () => {
  const shell = useTeacherShellContext();
  const title = shell?.headerConfig?.pageTitle ?? null;

  return (
    <div data-testid="shell-header-title">
      {title ?? 'none'}
    </div>
  );
};

const HeaderPage: React.FC<{ config: TeacherShellHeaderConfig | null }> = ({ config }) => {
  useTeacherShellHeader(config);
  return <div data-testid="page-content">{config?.pageTitle ?? 'empty'}</div>;
};

describe('TeacherShellContext', () => {
  it('registers header config synchronously via useLayoutEffect before paint without waiting for passive effects', () => {
    const prevActEnv = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = false;
      // flushSync flushes synchronous render + useLayoutEffect updates while
      // leaving passive useEffect hooks unflushed (matching the pre-paint DOM).
      flushSync(() => {
        root.render(
          <TeacherShellProvider>
            <ShellHeaderProbe />
            <HeaderPage config={HOME_HEADER} />
          </TeacherShellProvider>,
        );
      });

      expect(container.querySelector('[data-testid="shell-header-title"]')?.textContent).toBe('Home');
    } finally {
      flushSync(() => {
        root.unmount();
      });
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
      container.remove();
    }
  });

  it('clears header config cleanly on unmount', () => {
    const Harness: React.FC = () => {
      const [mounted, setMounted] = useState(true);
      return (
        <TeacherShellProvider>
          <ShellHeaderProbe />
          {mounted && <HeaderPage config={HOME_HEADER} />}
          <button type="button" onClick={() => setMounted(false)}>Unmount</button>
        </TeacherShellProvider>
      );
    };

    render(<Harness />);
    expect(screen.getByTestId('shell-header-title')).toHaveTextContent('Home');

    fireEvent.click(screen.getByRole('button', { name: 'Unmount' }));
    expect(screen.getByTestId('shell-header-title')).toHaveTextContent('none');
  });

  it('does not clobber a newer header owner when an older owner unmounts', () => {
    const Harness: React.FC = () => {
      const [showA, setShowA] = useState(true);
      const [showB, setShowB] = useState(false);
      return (
        <TeacherShellProvider>
          <ShellHeaderProbe />
          {showA && <HeaderPage config={HOME_HEADER} />}
          {showB && <HeaderPage config={CLASSES_HEADER} />}
          <button type="button" onClick={() => setShowB(true)}>Mount B</button>
          <button type="button" onClick={() => setShowA(false)}>Unmount A</button>
        </TeacherShellProvider>
      );
    };

    render(<Harness />);
    expect(screen.getByTestId('shell-header-title')).toHaveTextContent('Home');

    fireEvent.click(screen.getByRole('button', { name: 'Mount B' }));
    expect(screen.getByTestId('shell-header-title')).toHaveTextContent('Classes');

    fireEvent.click(screen.getByRole('button', { name: 'Unmount A' }));
    expect(screen.getByTestId('shell-header-title')).toHaveTextContent('Classes');
  });

  it('acts as a safe no-op when rendered outside TeacherShellProvider', () => {
    expect(() => {
      act(() => {
        render(<HeaderPage config={HOME_HEADER} />);
      });
    }).not.toThrow();
    expect(screen.getByTestId('page-content')).toHaveTextContent('Home');
  });
});
