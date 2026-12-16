import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { fireEvent, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaptureContext } from '@sentry/react';
import { ErrorBoundary } from './ErrorBoundary';
import {
  __resetSentryClientForTests,
  createSentryReactErrorHandler,
  initSentry,
  setSentryTelemetryMode,
  type SentryInitOptions,
  type SentrySdkLike,
} from '../services/sentryClient';
import { reportingService } from '../services/reportingService';

interface CapturedException {
  readonly error: unknown;
  readonly context?: CaptureContext;
}

function createFakeSentrySdk() {
  const initOptions: SentryInitOptions[] = [];
  const exceptions: CapturedException[] = [];

  const sdk: SentrySdkLike = {
    init(options) {
      initOptions.push(options);
      return {};
    },
    captureException(error, context) {
      exceptions.push({ error, context });
      return `sentry-evt-${exceptions.length}`;
    },
    captureMessage() {
      return 'sentry-msg-1';
    },
    setUser() {},
    setTag() {},
  };

  return { sdk, initOptions, exceptions };
}

function CrashableChild({ shouldThrowRef, message }: { shouldThrowRef: { current: boolean }; message: string }) {
  if (shouldThrowRef.current) {
    throw new Error(message);
  }
  return <div data-testid="healthy-child">Healthy content rendered</div>;
}

describe('ErrorBoundary', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    __resetSentryClientForTests();
    container = document.createElement('div');
    document.body.appendChild(container);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
    container.remove();
    __resetSentryClientForTests();
    vi.restoreAllMocks();
  });

  it('reports a caught render crash once via React 19 onCaughtError without duplicate reportingService.reportError and recovers on retry', async () => {
    const fakeSentry = createFakeSentrySdk();
    await initSentry({
      env: {
        MODE: 'spare',
        DEV: true,
        VITE_SENTRY_DSN: 'https://publickey@o450000.ingest.de.sentry.io/999',
      },
      loadSdk: async () => fakeSentry.sdk,
    });

    const reportErrorSpy = vi.spyOn(reportingService, 'reportError');
    const boundaryOnErrorCalls: Array<{ error: Error; componentStack?: string | null }> = [];
    const shouldThrowRef = { current: true };

    function Host() {
      return (
        <ErrorBoundary
          onError={(error, errorInfo) => {
            boundaryOnErrorCalls.push({ error, componentStack: errorInfo.componentStack });
          }}
        >
          <CrashableChild shouldThrowRef={shouldThrowRef} message="Unexpected render crash" />
        </ErrorBoundary>
      );
    }

    await act(async () => {
      root = createRoot(container, {
        onCaughtError: createSentryReactErrorHandler('caught'),
        onUncaughtError: createSentryReactErrorHandler('uncaught'),
        onRecoverableError: createSentryReactErrorHandler('recoverable'),
      });
      root.render(<Host />);
    });

    const view = within(container);
    expect(view.getByText('Oops! Something went wrong')).toBeInTheDocument();
    expect(boundaryOnErrorCalls).toHaveLength(1);
    expect(boundaryOnErrorCalls[0]?.error.message).toBe('Unexpected render crash');
    expect(boundaryOnErrorCalls[0]?.componentStack).toContain('CrashableChild');

    // ErrorBoundary must NOT call reportingService.reportError anymore (single Sentry owner)
    expect(reportErrorSpy).toHaveBeenCalledTimes(0);

    // React 19 createRoot onCaughtError sends exactly 1 exception with componentStack to Sentry
    expect(fakeSentry.exceptions).toHaveLength(1);
    const captured = fakeSentry.exceptions[0]!;
    expect(captured.error).toBeInstanceOf(Error);
    expect((captured.error as Error).message).toBe('Unexpected render crash');
    expect(captured.context?.tags).toMatchObject({ react_error_kind: 'caught' });
    expect(String(captured.context?.extra?.componentStack ?? '')).toContain('CrashableChild');

    // Clicking "Try Again" after fault clears resets boundary and renders healthy content
    shouldThrowRef.current = false;
    await act(async () => {
      fireEvent.click(view.getByRole('button', { name: 'Try Again' }));
    });

    expect(view.getByTestId('healthy-child')).toHaveTextContent('Healthy content rendered');
    expect(fakeSentry.exceptions).toHaveLength(1);
  });

  it('renders fallback UI while sending zero Sentry events when telemetry kill switch is off', async () => {
    const fakeSentry = createFakeSentrySdk();
    await initSentry({
      env: {
        MODE: 'production',
        DEV: false,
        VITE_SENTRY_DSN: 'https://publickey@o450000.ingest.de.sentry.io/999',
      },
      loadSdk: async () => fakeSentry.sdk,
    });
    setSentryTelemetryMode('off');

    const reportErrorSpy = vi.spyOn(reportingService, 'reportError');

    await act(async () => {
      root = createRoot(container, {
        onCaughtError: createSentryReactErrorHandler('caught'),
      });
      root.render(
        <ErrorBoundary fallback={<div data-testid="custom-fallback">Safe fallback</div>}>
          <CrashableChild shouldThrowRef={{ current: true }} message="Muted crash" />
        </ErrorBoundary>,
      );
    });

    const view = within(container);
    expect(view.getByTestId('custom-fallback')).toHaveTextContent('Safe fallback');
    expect(reportErrorSpy).toHaveBeenCalledTimes(0);
    expect(fakeSentry.exceptions).toHaveLength(0);
  });
});
