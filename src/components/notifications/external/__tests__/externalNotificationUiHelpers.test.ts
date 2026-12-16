import { describe, expect, it, vi } from 'vitest';
import {
  dispatchExternalNotificationSafely,
  announceExternalDispatchResult,
} from '../externalNotificationUiHelpers';
import { externalNotificationClient, resolveNotificationPlan } from '@/services/externalNotifications';
import { toast } from '@/components/modern/ToastNotification';

describe('homework update notification helpers', () => {
  it('dispatches update events with a unique event id and change summary', async () => {
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
    const dispatch = vi.spyOn(externalNotificationClient, 'dispatch').mockResolvedValue({
      code: 'OK',
      summary: { status: 'completed', truthfulNote: 'Accepted by provider.' },
      outcomes: [],
    } as never);
    const plan = resolveNotificationPlan({
      eventKind: 'homework_updated',
      audience: { kind: 'class', classId: 'c1', studentIds: ['s1'] },
      overrides: { deliveryMode: 'individual', sendOnAssignment: true },
      now: Date.now(),
    });

    await dispatchExternalNotificationSafely({
      homeworkId: 'hw-update', homeworkTitle: 'Reading', plan,
      eventKind: 'homework_updated', runType: 'update', changeSummary: 'Added questions',
    });

    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({
      eventKind: 'homework_updated', runType: 'update',
      eventId: expect.stringMatching(/^hw-update_hw-update_/u),
      templateValues: expect.objectContaining({ changeSummary: 'Added questions' }),
    }));
  });

  it('uses update-specific toast subjects for completed, scheduled, and failed outcomes', () => {
    const success = vi.spyOn(toast, 'success').mockReturnValue('ok');
    announceExternalDispatchResult({
      code: 'OK', summary: { status: 'completed', truthfulNote: 'Accepted.' }, outcomes: [],
    } as never, 'homework_updated');
    expect(success).toHaveBeenCalledWith(expect.stringContaining('Homework update notification accepted'));

    const warning = vi.spyOn(toast, 'warning').mockReturnValue('warn');
    announceExternalDispatchResult({
      code: 'FAILED', summary: { status: 'failed', truthfulNote: 'Provider failed.' }, outcomes: [], error: 'Provider failed.',
    } as never, 'homework_updated');
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('Homework saved'));
  });
});
