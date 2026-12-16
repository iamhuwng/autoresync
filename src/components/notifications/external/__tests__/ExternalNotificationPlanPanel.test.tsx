import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ExternalNotificationPlanPanel } from '../ExternalNotificationPlanPanel';
import { externalNotificationClient } from '@/services/externalNotifications';

vi.mock('@/hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: vi.fn() }),
}));

vi.mock('../useExternalNotificationPlan', () => ({
  useExternalNotificationPlan: (input: { eventKind?: string }) => ({
    isCourseUnsupported: false,
    preferenceLoading: false,
    readiness: null,
    readinessLoading: false,
    readinessError: null,
    emailFallbackConfigured: true,
    automatedRemindersConfigured: true,
    refreshReadiness: vi.fn(),
    updateDeliveryMode: vi.fn(),
    updateEmailFallback: vi.fn(),
    updateSendOnAssignment: vi.fn(),
    updateSend24hReminder: vi.fn(),
    updateCustomTemplate: vi.fn(),
    plan: {
      eventKind: input.eventKind ?? 'homework_assigned',
      homeworkFlow: 'standard',
      audience: { kind: 'class', classId: 'c1', className: 'Class 1', studentIds: ['s1'] },
      effectiveDeliveryMode: 'group',
      sendOnAssignment: true,
      send24hReminder: false,
      reminderDisabledReason: undefined,
      emailFallbackEnabled: true,
      customTemplate: undefined,
      effectiveDeadlineAt: null,
      scheduledAvailableFrom: undefined,
      privacyClass: 'group_safe',
      savedGroupDetached: false,
    },
  }),
}));

describe('ExternalNotificationPlanPanel homework updates', () => {
  it('shows update timing copy, hides deadline reminder, honors disabled controls, and previews summary', () => {
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
    render(
      <ExternalNotificationPlanPanel
        teacherId="teacher-1"
        audience={{ kind: 'class', classId: 'c1', className: 'Class 1', studentIds: ['s1'] }}
        homeworkFlow="standard"
        eventKind="homework_updated"
        homeworkTitle="Reading"
        changeSummary="Added questions"
        disabled
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
    fireEvent.click(screen.getByRole('button', { name: 'Preview message' }));
    expect(screen.getByText('Notify recipients when saved')).toBeInTheDocument();
    expect(screen.queryByText(/24-hour deadline reminder/u)).not.toBeInTheDocument();
    expect(screen.getByText(/Added questions/u)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Zalo group' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'Notify recipients when saved' })).toBeDisabled();
  });
});
