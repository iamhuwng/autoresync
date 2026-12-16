import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeworkAssignment } from '../../types/homework.types';

const mockUpdateHomework = vi.fn();
const mockClearSubsumedOverrides = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastWarning = vi.fn();
const mockToastError = vi.fn();
const mockToastInfo = vi.fn();
const mockGetClass = vi.fn();

const mockExternalClient = {
  isEnabled: vi.fn(() => true),
  getTeacherPreference: vi.fn(),
  checkReadiness: vi.fn(),
  dispatch: vi.fn(),
};

vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'teacher-1' } }),
}));

vi.mock('../../hooks/useHomeworkTags', () => ({
  useHomeworkTags: () => ({
    tags: [
      { id: 'tag-midterm', label: 'Midterm', color: '#3f6a58' },
      { id: 'tag-grammar', label: 'Grammar', color: '#8c4a2f' },
    ],
  }),
}));

vi.mock('../../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: vi.fn() }),
}));

vi.mock('../../services/homeworkManager', () => ({
  updateHomework: (...args: unknown[]) => mockUpdateHomework(...args),
  clearSubsumedOverrides: (...args: unknown[]) => mockClearSubsumedOverrides(...args),
}));

vi.mock('../../services/classManager', () => ({
  getClass: (...args: unknown[]) => mockGetClass(...args),
}));

vi.mock('../modern/ToastNotification', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    warning: (...args: unknown[]) => mockToastWarning(...args),
    error: (...args: unknown[]) => mockToastError(...args),
    info: (...args: unknown[]) => mockToastInfo(...args),
  },
}));

vi.mock('@/services/externalNotifications', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/externalNotifications')>();
  return {
    ...actual,
    externalNotificationClient: {
      isEnabled: () => mockExternalClient.isEnabled(),
      getTeacherPreference: (...args: unknown[]) => mockExternalClient.getTeacherPreference(...args),
      checkReadiness: (...args: unknown[]) => mockExternalClient.checkReadiness(...args),
      dispatch: (...args: unknown[]) => mockExternalClient.dispatch(...args),
    },
  };
});

import { HomeworkEditModal } from './HomeworkEditModal';

const BASE_DUE = new Date('2026-04-20T16:59:00.000Z').getTime();
const BASE_AVAILABLE = new Date('2026-04-10T00:00:00.000Z').getTime();

function createHomework(overrides: Partial<HomeworkAssignment> = {}): HomeworkAssignment {
  return {
    id: 'hw-1',
    createdBy: 'teacher-1',
    createdAt: BASE_AVAILABLE - 10_000,
    updatedAt: BASE_AVAILABLE,
    materialId: 'mat-1',
    materialTitle: 'Midterm Practice Test 3',
    materialType: 'thcs-test',
    materialSkill: 'reading',
    title: 'Midterm Practice Test 3',
    description: '',
    target: {
      type: 'class',
      classId: 'class-9a',
      className: 'Grade 9A',
    },
    scheduling: {
      availableFrom: BASE_AVAILABLE,
      dueDate: BASE_DUE,
    },
    config: {
      timerMinutes: 60,
      maxAttempts: 1,
      feedbackTiming: 'after_completion',
      lateSubmissionAllowed: true,
    },
    visibility: {
      showTimer: true,
      showAttempts: true,
      showDueDate: true,
      showQuestionCount: true,
      showDuration: true,
    },
    status: 'active',
    tags: [],
    stats: {
      totalAssigned: 2,
      started: 1,
      submitted: 0,
      lateSubmissions: 0,
    },
    ...overrides,
  };
}

describe('HomeworkEditModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockExternalClient.isEnabled.mockReturnValue(true);
    mockExternalClient.getTeacherPreference.mockResolvedValue({
      deliveryMode: 'group',
      emailFallbackEnabled: true,
      sendOnAssignment: true,
      send24hReminder: true,
    });
    mockExternalClient.checkReadiness.mockResolvedValue({
      ok: true,
      readiness: {
        ready: true,
        compactSummary: 'Zalo group connected',
        warnings: [],
        groupReady: true,
        readyPrivateCount: 2,
        emailFallbackCount: 0,
        optedOutCount: 0,
        unreachableCount: 0,
        requiresGroupVisibilityNotice: false,
      },
      plan: {
        eventKind: 'homework_updated',
        privacyClass: 'group_safe',
        audience: {
          kind: 'class',
          classId: 'class-9a',
          className: 'Grade 9A',
          studentIds: ['stu-1', 'stu-2'],
        },
        effectiveDeliveryMode: 'group',
        emailFallbackEnabled: true,
        sendOnAssignment: true,
        send24hReminder: false,
        effectiveDeadlineAt: BASE_DUE,
        assignmentReferenceAt: Date.now(),
        scheduledAvailableFrom: BASE_AVAILABLE,
        notifyTeacherOnGroupFailure: true,
        isDualSend: false,
        groupVisibilityNoticeRequired: true,
        savedGroupDetached: false,
      },
      emailFallbackConfigured: true,
      automatedRemindersConfigured: false,
    });
    mockExternalClient.dispatch.mockResolvedValue({
      ok: true,
      summary: {
        status: 'completed',
        truthfulNote: '1 Zalo group notified',
      },
    });
    mockGetClass.mockResolvedValue({
      id: 'class-9a',
      name: 'Grade 9A',
      students: {
        'stu-1': { uid: 'stu-1', status: 'active' },
        'stu-2': { uid: 'stu-2', status: 'active' },
      },
    });
    mockUpdateHomework.mockResolvedValue(undefined);
    mockClearSubsumedOverrides.mockResolvedValue(undefined);
  });

  it('renders simplified layout with header badges, visible Title & Schedule, collapsed More settings, and no redundant context strip or orientation prose', async () => {
    const { container } = render(
      <HomeworkEditModal
        isOpen
        homework={createHomework()}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(mockExternalClient.getTeacherPreference).toHaveBeenCalled();
    });

    // Header badges include material type, status badge, and compact target chip
    expect(screen.getByText('THCS-THPT')).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByText('Class: Grade 9A')).toBeInTheDocument();

    // Redundant context strip and orientation prose are gone
    expect(container.querySelector('.hw-context-strip')).toBeNull();
    expect(
      screen.queryByText(/Status updates automatically based on Available From and Due Date/i),
    ).not.toBeInTheDocument();

    // Core fields are immediately visible
    expect(screen.getByLabelText('Title')).toHaveValue('Midterm Practice Test 3');
    expect(screen.getByText('Schedule')).toBeInTheDocument();

    // Secondary settings are collapsed by default in <details class="hw-sd-opt"> with concise summary preview
    const details = container.querySelector('details.hw-sd-opt') as HTMLDetailsElement | null;
    expect(details).not.toBeNull();
    expect(details?.open).toBe(false);
    expect(screen.getByText('More settings')).toBeInTheDocument();
    expect(screen.getByText('60 min · 1 attempt · Late allowed')).toBeInTheDocument();
  });

  it('auto-opens More settings disclosure and disables save when a secondary validation error occurs', async () => {
    const { container } = render(
      <HomeworkEditModal
        isOpen
        homework={createHomework()}
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(mockExternalClient.getTeacherPreference).toHaveBeenCalled();
    });

    const details = container.querySelector('details.hw-sd-opt') as HTMLDetailsElement;
    expect(details.open).toBe(false);

    // Trigger an invalid Max Attempts value (> 5 for THCS)
    const attemptsInput = screen.getByLabelText('Max Attempts');
    fireEvent.change(attemptsInput, { target: { value: '9' } });

    expect(details.open).toBe(true);
    expect(attemptsInput).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent(/Max attempts/i);
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeDisabled();
  });

  it('defaults change notifications to Do not send and skips dispatch on save unless teacher opts in', async () => {
    const onClose = vi.fn();
    const onSuccess = vi.fn();
    render(
      <HomeworkEditModal
        isOpen
        homework={createHomework()}
        onClose={onClose}
        onSuccess={onSuccess}
      />,
    );

    expect(screen.getByTestId('external-notification-panel')).toBeInTheDocument();
    expect(screen.getByText('Notify affected recipients')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Do not send' })).toBeChecked();

    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'Midterm Practice Test 3 (Updated)' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => {
      expect(mockUpdateHomework).toHaveBeenCalledWith(
        'hw-1',
        expect.objectContaining({ title: 'Midterm Practice Test 3 (Updated)' }),
      );
    });

    expect(mockExternalClient.dispatch).not.toHaveBeenCalled();
    expect(mockToastSuccess).toHaveBeenCalledWith('Homework updated.');
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('dispatches homework_updated notification with changeSummary after updateHomework succeeds when teacher opts in', async () => {
    const callOrder: string[] = [];
    mockUpdateHomework.mockImplementation(async () => {
      callOrder.push('updateHomework');
    });
    mockExternalClient.dispatch.mockImplementation(async () => {
      callOrder.push('dispatch');
      return {
        ok: true,
        summary: { status: 'completed', truthfulNote: '1 Zalo group notified' },
      };
    });

    const onClose = vi.fn();
    const onSuccess = vi.fn();
    render(
      <HomeworkEditModal
        isOpen
        homework={createHomework()}
        onClose={onClose}
        onSuccess={onSuccess}
      />,
    );

    // Edit title so changeSummary is populated
    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'Midterm Revised' },
    });

    // Opt in to Zalo group notification
    fireEvent.click(screen.getByRole('radio', { name: 'Zalo group' }));
    expect(screen.getByRole('radio', { name: 'Zalo group' })).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => {
      expect(mockUpdateHomework).toHaveBeenCalledTimes(1);
      expect(mockExternalClient.dispatch).toHaveBeenCalledTimes(1);
    });

    expect(callOrder).toEqual(['updateHomework', 'dispatch']);
    expect(mockExternalClient.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        eventKind: 'homework_updated',
        runType: 'update',
        entityId: 'hw-1',
        homeworkTitle: 'Midterm Revised',
        homeworkFlow: 'thcs',
        templateValues: expect.objectContaining({
          changeSummary: 'Title: Midterm Revised',
        }),
      }),
    );
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('preserves clearSubsumedOverrides when due date changes and blocks book_activity_bundle saves', async () => {
    const onClose = vi.fn();
    const onSuccess = vi.fn();
    const { rerender } = render(
      <HomeworkEditModal
        isOpen
        homework={createHomework()}
        onClose={onClose}
        onSuccess={onSuccess}
      />,
    );

    // Change due date via quick preset (+1 week)
    fireEvent.click(screen.getByRole('button', { name: '+1 week' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => {
      expect(mockUpdateHomework).toHaveBeenCalledTimes(1);
      expect(mockClearSubsumedOverrides).toHaveBeenCalledTimes(1);
    });

    // Book activity bundle: hides external notification panel and warns on save
    vi.clearAllMocks();
    const bookHomework = {
      ...createHomework({ id: 'hw-book' }),
      assignmentKind: 'book_activity_bundle',
    } as unknown as HomeworkAssignment;

    rerender(
      <HomeworkEditModal
        isOpen
        homework={bookHomework}
        onClose={onClose}
        onSuccess={onSuccess}
      />,
    );

    expect(screen.queryByTestId('external-notification-panel')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(mockUpdateHomework).not.toHaveBeenCalled();
    expect(mockExternalClient.dispatch).not.toHaveBeenCalled();
    expect(mockToastWarning).toHaveBeenCalledWith(
      expect.stringContaining('trusted 33D command'),
    );
  });

  it('skips homework_updated dispatch and informs the teacher when opting in without effective field changes', async () => {
    const onClose = vi.fn();
    const onSuccess = vi.fn();
    render(
      <HomeworkEditModal
        isOpen
        homework={createHomework()}
        onClose={onClose}
        onSuccess={onSuccess}
      />,
    );

    fireEvent.click(screen.getByRole('radio', { name: 'Zalo group' }));
    await waitFor(() => {
      expect(mockExternalClient.checkReadiness).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => {
      expect(mockUpdateHomework).toHaveBeenCalledTimes(1);
    });

    expect(mockExternalClient.dispatch).not.toHaveBeenCalled();
    expect(mockToastInfo).toHaveBeenCalledWith(
      'No homework fields changed, so no update notification was sent.',
    );
  });
});
