import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const probe = vi.hoisted(() => vi.fn());
vi.mock('./ai-port/client', () => ({ getAiGatewayStatus: probe }));

beforeEach(() => {
  vi.resetModules();
  probe.mockReset().mockResolvedValue({ available: true, checkedAt: 1 });
  vi.useFakeTimers();
});
afterEach(() => { vi.useRealTimers(); });

it('coalesces probes and expires the cache after 15 seconds', async () => {
  const { getAIAvailability } = await import('./ai-status.service');
  const [first, second] = await Promise.all([getAIAvailability(), getAIAvailability()]);
  expect(first).toBe(second);
  expect(await getAIAvailability()).toBe(first);
  expect(probe).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(15000);
  await getAIAvailability();
  expect(probe).toHaveBeenCalledTimes(2);
});

it('keeps attempts available on inconclusive probes and supports manual recovery', async () => {
  const service = await import('./ai-status.service');
  probe.mockRejectedValueOnce(new Error('timeout'));
  expect(await service.getAIAvailability()).toMatchObject({ available: true, inconclusive: true });
  service.invalidateAIStatusCache();
  expect(await service.getAIAvailability()).toMatchObject({ available: true, checkedAt: 1 });
  expect(probe).toHaveBeenCalledTimes(2);
});

it('publishes cooldowns, polls while subscribed and stops on unsubscribe', async () => {
  const service = await import('./ai-status.service');
  const listener = vi.fn();
  probe.mockResolvedValueOnce({ available: false, checkedAt: 2, shortestCooldownRemaining: 12 });
  const stop = service.subscribeAIStatus(listener);
  await service.refreshAIStatus();
  expect(service.getAIStatusSnapshot()).toMatchObject({ loaded: true, details: { available: false, shortestCooldownRemaining: 12 } });
  await vi.advanceTimersByTimeAsync(30000);
  expect(service.getAIStatusSnapshot().details?.available).toBe(true);
  stop();
  await vi.advanceTimersByTimeAsync(30000);
  expect(listener).toHaveBeenCalledTimes(2);
});
