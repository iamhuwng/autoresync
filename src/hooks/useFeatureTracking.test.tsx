import React from 'react';
import { render, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TrackedRoute } from '../components/TrackedRoute';
import {
  CRITICAL_JOURNEY_ACTIONS,
  CRITICAL_JOURNEYS,
  FEATURE_IDS,
  MAX_CRITICAL_JOURNEY_ACTIONS,
  resolveFeatureFromRoute,
} from '../config/featureRegistry';
import { reportingService } from '../services/reportingService';
import * as breadcrumbsModule from './useBreadcrumbs';
import { useFeatureTracking } from './useFeatureTracking';

function NestedChildPanel() {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.testCreation);
  return (
    <button
      type="button"
      data-testid="child-action-btn"
      onClick={() => trackAction('saveDraft', { source: 'nested_panel' })}
    >
      Save
    </button>
  );
}

function NestedPageWithChildren() {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.testCreation);
  return (
    <div>
      <button
        type="button"
        data-testid="page-action-btn"
        onClick={() => trackAction('createTest')}
      >
        Create
      </button>
      <NestedChildPanel />
    </div>
  );
}

describe('Single page-view ownership (TrackedRoute + useFeatureTracking) & /lobby route mapping', () => {
  beforeEach(() => {
    vi.spyOn(reportingService, 'trackPageView').mockImplementation(() => {});
    vi.spyOn(reportingService, 'trackAction').mockImplementation(() => {});
    vi.spyOn(breadcrumbsModule, 'addNavigationBreadcrumb').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('emits exactly 1 page view from TrackedRoute while nested useFeatureTracking calls emit 0 extra page views', () => {
    window.history.replaceState({}, '', '/teacher/courses/course-42?tab=materials');

    const { getByTestId } = render(
      <TrackedRoute featureName={FEATURE_IDS.courses}>
        <NestedPageWithChildren />
      </TrackedRoute>,
    );

    expect(reportingService.trackPageView).toHaveBeenCalledTimes(1);
    expect(reportingService.trackPageView).toHaveBeenCalledWith(
      FEATURE_IDS.courses,
      '/teacher/courses/:id',
    );
    expect(breadcrumbsModule.addNavigationBreadcrumb).toHaveBeenCalledTimes(1);

    fireEvent.click(getByTestId('page-action-btn'));
    fireEvent.click(getByTestId('child-action-btn'));

    expect(reportingService.trackAction).toHaveBeenNthCalledWith(
      1,
      FEATURE_IDS.testCreation,
      'createTest',
      undefined,
    );
    expect(reportingService.trackAction).toHaveBeenNthCalledWith(
      2,
      FEATURE_IDS.testCreation,
      'saveDraft',
      { source: 'nested_panel' },
    );
  });

  it('resolves /lobby cleanly to a registered FeatureId (never unregistered) when TrackedRoute auto-resolves', () => {
    const resolvedLobby = resolveFeatureFromRoute('/lobby');
    expect(resolvedLobby).toBe(FEATURE_IDS.testCreation);
    expect(resolvedLobby).not.toBeNull();
    expect(resolvedLobby).not.toBe('unregistered');

    window.history.replaceState({}, '', '/lobby?tab=drafts');

    render(
      <TrackedRoute>
        <NestedChildPanel />
      </TrackedRoute>,
    );

    expect(reportingService.trackPageView).toHaveBeenCalledTimes(1);
    expect(reportingService.trackPageView).toHaveBeenCalledWith(
      FEATURE_IDS.testCreation,
      '/lobby',
    );
  });

  it('keeps the critical-journey action catalog bounded to <= 30 unique actions across 7 journeys', () => {
    expect(CRITICAL_JOURNEYS).toHaveLength(7);
    expect(new Set(CRITICAL_JOURNEY_ACTIONS).size).toBe(CRITICAL_JOURNEY_ACTIONS.length);
    expect(CRITICAL_JOURNEY_ACTIONS.length).toBeGreaterThan(0);
    expect(CRITICAL_JOURNEY_ACTIONS.length).toBeLessThanOrEqual(MAX_CRITICAL_JOURNEY_ACTIONS);
  });
});
