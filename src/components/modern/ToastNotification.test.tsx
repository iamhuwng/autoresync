import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastContainer, toast, useDialogToastTarget } from './ToastNotification';

describe('ToastNotification shared announcement system', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    toast.clear();
  });

  afterEach(() => {
    act(() => {
      toast.clear();
      vi.runOnlyPendingTimers();
    });
    vi.useRealTimers();
  });

  it('renders success announcements in the bottom-right toast region', () => {
    const { container } = render(<ToastContainer />);

    act(() => {
      toast.success('Saved changes.');
    });

    const toastRegion = container.querySelector('.toast-container');
    expect(toastRegion).toBeInTheDocument();
    expect(getComputedStyle(toastRegion as Element).right).toBe('1rem');
    expect(getComputedStyle(toastRegion as Element).bottom).toBe('1rem');
    expect(screen.getByRole('status')).toHaveTextContent('Saved changes.');
    expect(screen.getByRole('button', { name: 'Dismiss announcement' })).toBeInTheDocument();
  });

  it('uses alert semantics for failure announcements', () => {
    render(<ToastContainer />);

    act(() => {
      toast.error('Failed to save changes.');
    });

    expect(screen.getByRole('alert')).toHaveTextContent('Failed to save changes.');
  });

  it('moves the shared announcement to the dialog and restores it after close', () => {
    function Surface({ open }: { open: boolean }) {
      const target = React.useRef<HTMLDivElement>(null);
      useDialogToastTarget(target, open);
      return <><div data-testid="dialog-announcements" ref={target} /><ToastContainer /></>;
    }
    const { rerender } = render(<Surface open />);
    act(() => { toast.success('Connected.'); });
    expect(screen.getByTestId('dialog-announcements')).toContainElement(screen.getByRole('status'));
    rerender(<Surface open={false} />);
    expect(screen.getByTestId('dialog-announcements')).not.toContainElement(screen.getByRole('status'));
  });

  it('restores the parent dialog toast host when a nested dialog host closes', () => {
    function NestedSurface({ childOpen }: { childOpen: boolean }) {
      const parentTarget = React.useRef<HTMLDivElement>(null);
      const childTarget = React.useRef<HTMLDivElement>(null);
      useDialogToastTarget(parentTarget, true);
      useDialogToastTarget(childTarget, childOpen);
      return (
        <>
          <div data-testid="parent-dialog-host" ref={parentTarget} />
          <div data-testid="child-dialog-host" ref={childTarget} />
          <ToastContainer />
        </>
      );
    }

    const { rerender } = render(<NestedSurface childOpen />);
    act(() => { toast.info('Nested alert.'); });
    expect(screen.getByTestId('child-dialog-host')).toContainElement(screen.getByRole('status'));

    rerender(<NestedSurface childOpen={false} />);
    expect(screen.getByTestId('parent-dialog-host')).toContainElement(screen.getByRole('status'));
  });

  it('keeps the toast visible through the readable duration before fading out', () => {
    render(<ToastContainer />);

    act(() => {
      toast.info('Material archived.');
    });

    expect(screen.getByRole('status')).toHaveTextContent('Material archived.');

    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(screen.getByRole('status')).toHaveClass('toast-card--leaving');

    act(() => {
      vi.advanceTimersByTime(700);
    });

    expect(screen.queryByText('Material archived.')).not.toBeInTheDocument();
  });

  it('supports stable ids, persistent duration: 0, action buttons, and toast.dismiss(id)', () => {
    const onRetry = vi.fn();
    render(<ToastContainer />);

    act(() => {
      const id = toast.show({
        id: 'offline-notification',
        title: 'You are offline',
        message: 'Some features may not be available.',
        tone: 'warning',
        duration: 0,
        action: { label: 'Retry', onClick: onRetry },
      });
      expect(id).toBe('offline-notification');
    });

    // Re-showing with the same stable id updates in place instead of duplicating.
    act(() => {
      toast.show({
        id: 'offline-notification',
        title: 'You are offline',
        message: 'Still offline.',
        tone: 'warning',
        duration: 0,
        action: { label: 'Retry', onClick: onRetry },
      });
    });

    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveTextContent('Still offline.');

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByRole('status')).not.toHaveClass('toast-card--leaving');

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    act(() => {
      toast.dismiss('offline-notification');
    });
    expect(screen.getByRole('status')).toHaveClass('toast-card--leaving');

    act(() => {
      vi.advanceTimersByTime(700);
    });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('disables the action button during the 650ms leaving fade-out window to prevent double-fire', () => {
    const onUndo = vi.fn();
    render(<ToastContainer />);

    let id = '';
    act(() => {
      id = toast.show({
        id: 'undo-toast-1',
        title: 'Comment updated',
        message: 'Comment resolved.',
        tone: 'info',
        action: { label: 'Undo', onClick: onUndo },
      });
    });

    const undoBtn = screen.getByRole('button', { name: 'Undo' });
    expect(undoBtn).toBeEnabled();

    act(() => {
      toast.dismiss(id);
    });

    expect(screen.getByRole('status')).toHaveClass('toast-card--leaving');
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onUndo).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(700);
    });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
