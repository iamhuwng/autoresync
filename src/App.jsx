import { BrowserRouter, useLocation } from 'react-router-dom';
import { useEffect, useLayoutEffect, Suspense } from 'react';
import { ToastContainer } from './components/modern';
import RouteLoadingFallback from './components/RouteLoadingFallback';
import { initBreadcrumbs } from './hooks/useBreadcrumbs';
import { useDocumentInputMode } from './hooks/useDocumentInputMode';
import { reportingService } from './services/reportingService';
import { ConfirmDialog } from './components/modals/ConfirmDialog.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import PublicRoutes from './routes/PublicRoutes.tsx';
import { formatDocumentTitle } from './core/platform';

function RoutedAppContent() {
  const location = useLocation();

  useLayoutEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }

    // Reset to the app brand on route changes so pages without explicit titles
    // do not keep the previous route's tab title.
    document.title = formatDocumentTitle();
  }, [location.key]);

  return (
    <>
      {/* One stable boundary lets BrowserRouter retain the visible route while the next chunk loads. */}
      <ErrorBoundary resetKey={location.key}>
        <Suspense fallback={<RouteLoadingFallback />}>
          <PublicRoutes />
          <ConfirmDialog />
        </Suspense>
      </ErrorBoundary>
      <ToastContainer />
    </>
  );
}

function App() {
  useDocumentInputMode();

  useEffect(() => {
    reportingService.initCore();
    initBreadcrumbs();
  }, []);

  return (
    <BrowserRouter>
      <RoutedAppContent />
    </BrowserRouter>
  );
}

export default App;
