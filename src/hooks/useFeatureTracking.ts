/**
 * useFeatureTracking — React hook for tracking user actions (and route-owned page views)
 * PRD-0037 / Phase 0A Single Page-View Owner
 *
 * Usage:
 *   const { trackAction } = useFeatureTracking(FEATURE_IDS.testTaking);
 *   trackAction('submitAnswer', { questionId: '123' });
 *
 * Page views are owned exclusively by `<TrackedRoute>`, which explicitly passes
 * `{ trackPageView: true }`. Component callers default to `{ trackPageView: false }`
 * so nested components never emit duplicate page views.
 */

import { useEffect, useRef, useCallback } from 'react';
import { resolveFeatureFromRoute, validateFeatureId, type FeatureId } from '../config/featureRegistry';
import { reportingService } from '../services/reportingService';
import { parameterizeRoutePath } from '../services/telemetryRedaction';
import { addNavigationBreadcrumb } from './useBreadcrumbs';

export interface UseFeatureTrackingOptions {
  trackPageView?: boolean;
}

export function useFeatureTracking(
  featureName?: FeatureId,
  { trackPageView = false }: UseFeatureTrackingOptions = {},
) {
  const resolvedFeatureRef = useRef<string>('unregistered');

  useEffect(() => {
    let feature: string;

    if (featureName) {
      validateFeatureId(featureName);
      feature = featureName;
    } else {
      feature = resolveFeatureFromRoute(window.location.pathname) || 'unregistered';
    }

    resolvedFeatureRef.current = feature;
    if (!trackPageView) return;

    const parameterizedPath = parameterizeRoutePath(window.location.pathname);

    // Track page view (in-memory boundary; zero RTDB /reports/events writes)
    reportingService.trackPageView(feature, parameterizedPath);

    // Also record parameterized navigation breadcrumb in-memory
    addNavigationBreadcrumb(window.location.pathname);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const trackAction = useCallback(
    (actionName: string, metadata?: Record<string, unknown>) => {
      reportingService.trackAction(
        resolvedFeatureRef.current,
        actionName,
        metadata,
      );
    },
    [],
  );

  return { trackAction };
}
