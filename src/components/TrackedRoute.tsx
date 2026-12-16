/**
 * TrackedRoute — Single owner wrapper component for automatic page view tracking
 * PRD-0037 / Phase 0A Single Page-View Owner
 *
 * Usage in route tables:
 *   <TrackedRoute>
 *     <SomePage />
 *   </TrackedRoute>
 *
 * If featureName is not passed, auto-resolves from the current URL
 * using resolveFeatureFromRoute from featureRegistry.
 */

import React from 'react';
import type { FeatureId } from '../config/featureRegistry';
import { useFeatureTracking } from '../hooks/useFeatureTracking';

interface TrackedRouteProps {
  children: React.ReactNode;
  featureName?: FeatureId;
}

export function TrackedRoute({ children, featureName }: TrackedRouteProps) {
  useFeatureTracking(featureName, { trackPageView: true });
  return <>{children}</>;
}
