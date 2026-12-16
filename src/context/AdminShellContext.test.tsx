import React from 'react';
import { act, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AdminShellProvider,
  evaluateShellPipelineHealth,
  useAdminShell,
} from './AdminShellContext';

type SnapshotCallback = (snapshot: { val: () => unknown }) => void;
type ErrorCallback = (error: Error) => void;

const listeners = new Map<string, { onData: SnapshotCallback; onError?: ErrorCallback }>();

vi.mock('firebase/database', () => ({
  ref: (_db: unknown, path?: string) => ({ path: path ?? '' }),
  onValue: (
    targetRef: { path: string },
    onData: SnapshotCallback,
    onError?: ErrorCallback,
  ) => {
    listeners.set(targetRef.path, { onData, onError });
    return vi.fn();
  },
}));

vi.mock('../services/firebase', () => ({
  database: {},
}));

vi.mock('../hooks/useSecureService', () => ({
  useSecureService: () => ({
    authContext: {
      userId: 'admin-1',
      userRole: 'super_admin',
      activeRole: 'super_admin',
      roles: ['super_admin'],
      isActive: true,
    },
  }),
}));

vi.mock('../services/userService', () => ({
  getAllUsersSecure: vi.fn(async () => []),
}));

vi.mock('../services/classManager', () => ({
  getClasses: vi.fn(async () => []),
}));

vi.mock('../services/courseManager', () => ({
  getAllCourses: vi.fn(async () => []),
}));

vi.mock('../services/firebaseQueryOptimizer', () => ({
  default: { getAllTests: vi.fn(async () => []) },
}));

const HealthObserver: React.FC = () => {
  const { pipelineHealth } = useAdminShell();
  return (
    <div data-testid="shell-health" data-state={pipelineHealth.state}>
      {pipelineHealth.label}
    </div>
  );
};

describe('AdminShellContext pipeline health', () => {
  beforeEach(() => {
    listeners.clear();
  });

  it('evaluates freshness transitions accurately against now timestamp', () => {
    const t0 = Date.UTC(2026, 11, 16, 11, 0, 0);
    const snapshot = {
      check2: { checkedAt: t0 - 2 * 60_000, status: 'passing' },
      check3: { checkedAt: t0 - 5 * 60_000, status: 'passing' },
    };

    expect(evaluateShellPipelineHealth('errors-only', snapshot, false, t0)).toEqual({
      state: 'healthy',
      label: 'Healthy',
    });

    // 14 minutes later, check2 is 16m old (>15m limit)
    expect(evaluateShellPipelineHealth('errors-only', snapshot, false, t0 + 14 * 60_000)).toEqual({
      state: 'no_telemetry',
      label: 'No telemetry',
    });

    expect(evaluateShellPipelineHealth('off', snapshot, false, t0)).toEqual({
      state: 'reporting_unavailable',
      label: 'Reporting unavailable',
    });
  });

  it('re-evaluates freshness on the 60s timer tick and recovers cleanly from transient RTDB read errors', () => {
    vi.useFakeTimers();
    try {
      const t0 = Date.UTC(2026, 11, 16, 11, 0, 0);
      vi.setSystemTime(t0);

      render(
        <AdminShellProvider>
          <HealthObserver />
        </AdminShellProvider>,
      );

      act(() => {
        listeners.get('/reports/config/mode')?.onData({ val: () => 'errors-only' });
        listeners.get('/reports/synthetic_status')?.onData({
          val: () => ({
            check2: { checkedAt: t0 - 2 * 60_000, status: 'passing' },
            check3: { checkedAt: t0 - 5 * 60_000, status: 'passing' },
          }),
        });
      });

      expect(screen.getByTestId('shell-health')).toHaveAttribute('data-state', 'healthy');

      // Transient RTDB read error flips to Reporting unavailable
      act(() => {
        listeners.get('/reports/synthetic_status')?.onError?.(new Error('network blip'));
      });
      expect(screen.getByTestId('shell-health')).toHaveAttribute(
        'data-state',
        'reporting_unavailable',
      );

      // Next successful snapshot clears the read error cleanly
      act(() => {
        listeners.get('/reports/synthetic_status')?.onData({
          val: () => ({
            check2: { checkedAt: t0 - 2 * 60_000, status: 'passing' },
            check3: { checkedAt: t0 - 5 * 60_000, status: 'passing' },
          }),
        });
      });
      expect(screen.getByTestId('shell-health')).toHaveAttribute('data-state', 'healthy');

      // Advance 14 minutes without RTDB events -> 60s clock tick flips Healthy to No telemetry
      act(() => {
        vi.advanceTimersByTime(14 * 60_000);
      });
      expect(screen.getByTestId('shell-health')).toHaveAttribute('data-state', 'no_telemetry');
    } finally {
      vi.useRealTimers();
    }
  });
});
