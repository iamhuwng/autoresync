import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import {
  externalNotificationClient,
  resolveNotificationPlan,
  summarizeDeliveryOutcomes,
  type ClientDeliveryRun,
  type DeliveryOutcomeRecord,
} from '@/services/externalNotifications';
import { toast } from '@/components/modern/ToastNotification';
import { TeacherHomeworkDeliveryPanel } from '../TeacherHomeworkDeliveryPanel';

vi.mock('@/hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: vi.fn() }),
}));

function buildSampleRun(overrides: Partial<ClientDeliveryRun> = {}): ClientDeliveryRun {
  const now = Date.now();
  const outcomes: DeliveryOutcomeRecord[] = [
    {
      destinationKey: 'group:zalo-grp-10a',
      destinationKind: 'zalo_group',
      destinationId: 'zalo-grp-10a',
      status: 'accepted',
      attemptedAt: now - 5000,
    },
    {
      destinationKey: 'student:s1',
      destinationKind: 'email_fallback',
      studentId: 's1',
      status: 'fallback_email',
      reason: 'Student Zalo unlinked; sent verified email fallback.',
      attemptedAt: now - 4000,
    },
    {
      destinationKey: 'student:s2',
      destinationKind: 'zalo_private',
      studentId: 's2',
      status: 'skipped',
      reason: 'Rate limited during batch.',
      attemptedAt: now - 3000,
    },
    {
      destinationKey: 'student:s3',
      destinationKind: 'zalo_private',
      studentId: 's3',
      status: 'failed',
      reason: 'Zalo API timeout.',
      attemptedAt: now - 2000,
    },
    {
      destinationKey: 'student:s4',
      destinationKind: 'zalo_private',
      studentId: 's4',
      status: 'unavailable',
      reason: 'No confirmed Zalo or verified email.',
      attemptedAt: now - 1500,
    },
    {
      destinationKey: 'student:s5',
      destinationKind: 'zalo_private',
      studentId: 's5',
      status: 'opted_out',
      reason: 'Student opted out of external notifications.',
      attemptedAt: now - 1000,
    },
  ];

  const plan = resolveNotificationPlan({
    eventKind: 'homework_assigned',
    audience: {
      kind: 'class',
      classId: 'class-10a',
      className: 'Class 10A',
      studentIds: ['s1', 's2', 's3', 's4', 's5'],
    },
    homeworkFlow: 'standard',
    now,
  });

  return {
    runId: 'run-1',
    eventId: 'hw-assign_hw-1',
    eventKind: 'homework_assigned',
    runType: 'assignment',
    homeworkId: 'hw-1',
    homeworkTitle: 'Unit 1 Homework',
    teacherId: 'teacher-1',
    plan,
    outcomes,
    summary: summarizeDeliveryOutcomes(outcomes),
    createdAt: now - 6000,
    updatedAt: now - 1000,
    ...overrides,
  };
}

describe('TeacherHomeworkDeliveryPanel', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders nothing and makes zero requests when feature flag is OFF', () => {
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(false);
    const spy = vi.spyOn(externalNotificationClient, 'getDeliveriesResult');

    const { container } = render(<TeacherHomeworkDeliveryPanel homeworkId="hw-1" />);
    expect(container.firstChild).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it('renders empty state when no deliveries are recorded', async () => {
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
    vi.spyOn(externalNotificationClient, 'getDeliveriesResult').mockResolvedValue({
      status: 'empty',
    });

    render(<TeacherHomeworkDeliveryPanel homeworkId="hw-1" />);
    expect(
      await screen.findByText('No external notifications recorded for this assignment.'),
    ).toBeInTheDocument();
  });

  it('renders permission denied state distinctly', async () => {
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
    vi.spyOn(externalNotificationClient, 'getDeliveriesResult').mockResolvedValue({
      status: 'denied',
      error: 'Not authorized to view this homework.',
    });

    render(<TeacherHomeworkDeliveryPanel homeworkId="hw-1" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Access denied: Not authorized to view this homework.',
    );
  });

  it('renders offline/error state with Retry Load button', async () => {
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
    const spy = vi
      .spyOn(externalNotificationClient, 'getDeliveriesResult')
      .mockResolvedValueOnce({
        status: 'offline',
        error: 'External notification worker is unreachable.',
      })
      .mockResolvedValueOnce({ status: 'empty' });

    render(<TeacherHomeworkDeliveryPanel homeworkId="hw-1" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'External notification worker is unreachable.',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Retry Load' }));
    expect(
      await screen.findByText('No external notifications recorded for this assignment.'),
    ).toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('renders all 6 delivery outcomes and retries only when hasRetryableTargets is true', async () => {
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
    const toastSuccessSpy = vi.spyOn(toast, 'success').mockReturnValue('toast-retry');

    const initialRun = buildSampleRun();
    const completedOutcomes: DeliveryOutcomeRecord[] = [
      {
        destinationKey: 'group:zalo-grp-10a',
        destinationKind: 'zalo_group',
        destinationId: 'zalo-grp-10a',
        status: 'accepted',
        attemptedAt: Date.now(),
      },
    ];
    const completedRun = buildSampleRun({
      outcomes: completedOutcomes,
      summary: summarizeDeliveryOutcomes(completedOutcomes),
    });

    const getSpy = vi
      .spyOn(externalNotificationClient, 'getDeliveriesResult')
      .mockResolvedValueOnce({ status: 'ok', data: [initialRun] })
      .mockResolvedValueOnce({ status: 'ok', data: [completedRun] });

    const retrySpy = vi.spyOn(externalNotificationClient, 'retryRun').mockResolvedValue({
      outcomes: completedOutcomes,
      summary: completedRun.summary,
      runId: 'run-1',
    });

    const studentNames = new Map([
      ['s1', 'Alice'],
      ['s2', 'Bob'],
      ['s3', 'Charlie'],
      ['s4', 'Dana'],
      ['s5', 'Evan'],
    ]);

    render(<TeacherHomeworkDeliveryPanel homeworkId="hw-1" studentNames={studentNames} />);

    expect(await screen.findByTestId('delivery-summary-badge-run-1')).toHaveTextContent('Partial');
    expect(screen.getByText('Accepted')).toBeInTheDocument();
    expect(
      screen.getByText('Email fallback', { selector: '.ext-notif-pill--fallback_email' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Skipped')).toBeInTheDocument();
    expect(screen.getByText('Failed')).toBeInTheDocument();
    expect(screen.getByText('Unavailable')).toBeInTheDocument();
    expect(screen.getByText('Opted out')).toBeInTheDocument();
    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('Zalo API timeout.')).toBeInTheDocument();

    const retryButton = screen.getByRole('button', { name: 'Retry Failed / Skipped' });
    fireEvent.click(retryButton);

    await waitFor(() => {
      expect(retrySpy).toHaveBeenCalledWith('hw-1', 'run-1');
    });
    expect(toastSuccessSpy).toHaveBeenCalledWith(expect.stringContaining('Retry completed:'));
    expect(await screen.findByTestId('delivery-summary-badge-run-1')).toHaveTextContent(
      'Completed',
    );
    expect(
      screen.queryByRole('button', { name: 'Retry Failed / Skipped' }),
    ).not.toBeInTheDocument();
    expect(getSpy).toHaveBeenCalledTimes(2);
  });

  it('labels update runs as Assignment update', async () => {
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
    const run = buildSampleRun({ runType: 'update', eventKind: 'homework_updated' });
    vi.spyOn(externalNotificationClient, 'getDeliveriesResult').mockResolvedValue({ status: 'ok', data: [run] });

    render(<TeacherHomeworkDeliveryPanel homeworkId="hw-1" />);

    expect(await screen.findByText('Assignment update')).toBeInTheDocument();
  });
});

it('keeps both the failed attempt and accepted retry for the same destination', async () => {
  vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
  const failure: DeliveryOutcomeRecord = {
    destinationKey: 'student:s1', destinationKind: 'zalo_private', studentId: 's1',
    status: 'failed', reason: 'Provider timeout', attemptedAt: 1000, attemptNumber: 1,
  };
  const success = { ...failure, status: 'accepted' as const, reason: undefined, attemptedAt: 2000, attemptNumber: 2 };
  const allOutcomes = [failure, success];
  const failedRun = buildSampleRun({ outcomes: [failure], summary: summarizeDeliveryOutcomes([failure]) });
  const acceptedRun = buildSampleRun({ outcomes: allOutcomes, summary: summarizeDeliveryOutcomes(allOutcomes) });
  vi.spyOn(externalNotificationClient, 'getDeliveriesResult')
    .mockResolvedValueOnce({ status: 'ok', data: [failedRun] })
    .mockResolvedValueOnce({ status: 'ok', data: [acceptedRun] });
  vi.spyOn(externalNotificationClient, 'retryRun').mockResolvedValue({
    outcomes: allOutcomes, summary: acceptedRun.summary,
  });
  const errors = vi.spyOn(console, 'error');

  render(<TeacherHomeworkDeliveryPanel homeworkId="hw-1" studentNames={new Map([['s1', 'Alice']])} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Retry Failed / Skipped' }));

  expect(await screen.findByText('Accepted')).toBeInTheDocument();
  expect(screen.getByText('Provider timeout')).toBeInTheDocument();
  expect(screen.getAllByText('Alice')).toHaveLength(2);
  expect(errors).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});
