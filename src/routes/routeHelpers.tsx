import React from 'react';
import type { FeatureId } from '../config/featureRegistry';
import { TrackedRoute } from '../components/TrackedRoute.tsx';

export function withTrackedRoute(children: React.ReactNode, featureName?: FeatureId) {
  return <TrackedRoute featureName={featureName}>{children}</TrackedRoute>;
}
