import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.jsx';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthProvider } from './contexts/AuthContext.jsx';
import { registerVitePreloadErrorHandler } from './utils/preloadErrorRecovery';
import { reportingService } from './services/reportingService';
import { createSentryReactErrorHandler, initSentry } from './services/sentryClient';

registerVitePreloadErrorHandler();
void initSentry();

const reportInterimReactFallback = (error, info) => {
  reportingService.reportError(error, {
    componentStack: info.componentStack ?? undefined,
    isBoundary: info.reactErrorKind === 'caught',
    reactErrorKind: info.reactErrorKind,
  });
};

createRoot(document.getElementById('root'), {
  onUncaughtError: createSentryReactErrorHandler('uncaught', {
    onFallbackError: reportInterimReactFallback,
  }),
  onCaughtError: createSentryReactErrorHandler('caught', {
    onFallbackError: reportInterimReactFallback,
  }),
  onRecoverableError: createSentryReactErrorHandler('recoverable'),
}).render(
  <StrictMode>
    <ErrorBoundary>
      <AuthProvider>
        <App />
      </AuthProvider>
    </ErrorBoundary>
  </StrictMode>,
);
