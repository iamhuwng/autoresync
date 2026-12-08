import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor, fireEvent } from '@testing-library/react';
import {
  GROUP_VISIBILITY_NOTICE,
  externalNotificationClient,
  resolveNotificationPlan,
  type NotificationAudienceInput,
  type ReadinessReport,
} from '@/services/externalNotifications';
import { toast } from '@/components/modern/ToastNotification';
import {
  ExternalNotificationPlanPanel,
  dispatchExternalNotificationSafely,
} from '../index';

vi.mock('@/hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: vi.fn() }),
}));
// JSDOM's style engine throws on the border shorthand with a custom-property fallback.
vi.mock('../ExternalNotificationPanel.css', () => ({}));

const CLASS_AUDIENCE: NotificationAudienceInput = {
  kind: 'class',
  classId: 'class-10a',
  className: 'Class 10A',
  studentIds: ['s1', 's2'],
};

const READY_REPORT: ReadinessReport = {
  ready: true,
  compactSummary: 'Ready: Linked Zalo group "Class 10A Zalo".',
  warnings: [],
  groupReady: true,
  readyPrivateCount: 0,
  emailFallbackCount: 0,
  optedOutCount: 0,
  unreachableCount: 0,
  requiresGroupVisibilityNotice: true,
};

const MISSING_GROUP_REPORT: ReadinessReport = {
  ready: false,
  compactSummary: 'Attention needed: Class Zalo group is not linked.',
  warnings: [
    {
      code: 'missing_group_connection',
      severity: 'blocking',
      message: 'No Zalo group is linked to Class 10A yet.',
    },
  ],
  groupReady: false,
  readyPrivateCount: 0,
  emailFallbackCount: 0,
  optedOutCount: 0,
  unreachableCount: 1,
  requiresGroupVisibilityNotice: true,
};

describe('ExternalNotificationPlanPanel', () => {
  const futureDueMs = Date.now() + 72 * 60 * 60 * 1000;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders nothing and makes zero requests when feature flag is OFF', () => {
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(false);
    const prefSpy = vi.spyOn(externalNotificationClient, 'getTeacherPreference');
    const readinessSpy = vi.spyOn(externalNotificationClient, 'checkReadiness');

    const { container } = render(
      <ExternalNotificationPlanPanel
        teacherId="teacher-1"
        audience={CLASS_AUDIENCE}
        homeworkFlow="standard"
        homeworkTitle="Unit 1 Reading"
        dueAt={futureDueMs}
      />,
    );

    expect(container.firstChild).toBeNull();
    expect(prefSpy).not.toHaveBeenCalled();
    expect(readinessSpy).not.toHaveBeenCalled();
  });

  it('shows compact ready confirmation and group visibility notice when ready', async () => {
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
    vi.spyOn(externalNotificationClient, 'getTeacherPreference').mockResolvedValue(null);
    const plan = resolveNotificationPlan({
      eventKind: 'homework_assigned',
      audience: CLASS_AUDIENCE,
      homeworkFlow: 'standard',
      dueAt: futureDueMs,
      now: Date.now(),
    });
    vi.spyOn(externalNotificationClient, 'checkReadiness').mockResolvedValue({
      ok: true,
      plan,
      readiness: READY_REPORT,
      zaloConfigured: true,
    });

    render(
      <ExternalNotificationPlanPanel
        teacherId="teacher-1"
        audience={CLASS_AUDIENCE}
        homeworkFlow="standard"
        homeworkTitle="Unit 1 Reading"
        dueAt={futureDueMs}
      />,
    );

    expect(await screen.findByTestId('readiness-compact-ready')).toHaveTextContent(
      'Ready: Linked Zalo group "Class 10A Zalo".',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
    fireEvent.click(screen.getByRole('button', { name: 'Preview message' }));
    expect(screen.getByTestId('group-visibility-notice')).toHaveTextContent(
      GROUP_VISIBILITY_NOTICE,
    );
    expect(screen.getByTestId('external-notification-preview')).toHaveTextContent(
      'Unit 1 Reading',
    );
  });

  it('supports expandable warnings and in-context group connection repair without losing draft', async () => {
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
    vi.spyOn(externalNotificationClient, 'getTeacherPreference').mockResolvedValue(null);
    const toastSuccessSpy = vi.spyOn(toast, 'success').mockReturnValue('toast-1');
    const plan = resolveNotificationPlan({
      eventKind: 'homework_assigned',
      audience: CLASS_AUDIENCE,
      homeworkFlow: 'standard',
      dueAt: futureDueMs,
      now: Date.now(),
    });

    let finishRefresh!: (value: Awaited<ReturnType<typeof externalNotificationClient.checkReadiness>>) => void;
    const pendingRefresh = new Promise<Awaited<ReturnType<typeof externalNotificationClient.checkReadiness>>>((resolve) => {
      finishRefresh = resolve;
    });
    const readinessSpy = vi
      .spyOn(externalNotificationClient, 'checkReadiness')
      .mockResolvedValueOnce({
        ok: true,
        plan,
        readiness: MISSING_GROUP_REPORT,
        zaloConfigured: true,
      })
      .mockReturnValueOnce(pendingRefresh)
      .mockResolvedValueOnce({
        ok: true,
        plan,
        readiness: MISSING_GROUP_REPORT,
        zaloConfigured: true,
      });

    const expiresAt = Date.now() + 300_000;
    const issueSpy = vi
      .spyOn(externalNotificationClient, 'issueLinkCode')
      .mockResolvedValue({
        ok: true,
        codeSessionId: 'lcode-repair-1',
        displayCode: 'HT-ABCD-EFGH-JKLM',
        expiresAt,
        botDisplayName: 'MsLanBot',
        targetType: 'class_group',
        targetId: 'class-10a',
        teacherBotConnectionId: 'zbot-1',
      });
    vi.spyOn(externalNotificationClient, 'getLinkCodeSession').mockResolvedValue({
      status: 'ok',
      data: {
        codeSessionId: 'lcode-repair-1',
        targetType: 'class_group',
        targetId: 'class-10a',
        teacherBotConnectionId: 'zbot-1',
        status: 'awaiting_confirmation',
        expiresAt,
        botDisplayName: 'MsLanBot',
        receiptSentAt: Date.now(),
        candidateLabel: 'Group message received from Teacher Lan',
      },
    });
    const confirmSpy = vi
      .spyOn(externalNotificationClient, 'confirmLinkCodeSession')
      .mockResolvedValue({
        ok: true,
        session: {
          codeSessionId: 'lcode-repair-1',
          targetType: 'class_group',
          targetId: 'class-10a',
          teacherBotConnectionId: 'zbot-1',
          status: 'confirmed',
          expiresAt,
          botDisplayName: 'MsLanBot',
        },
        connection: {
          teacherBotConnectionId: 'zbot-1',
          destinationRevision: 1,
          status: 'verified',
          displayName: 'Class 10A Zalo',
        },
      });

    render(
      <ExternalNotificationPlanPanel
        teacherId="teacher-1"
        audience={CLASS_AUDIENCE}
        homeworkFlow="standard"
        homeworkTitle="Preserved Draft Title"
        dueAt={futureDueMs}
      />,
    );

    expect(await screen.findByTestId('readiness-warnings-box')).toHaveTextContent(
      'No Zalo group is linked to Class 10A yet.',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit message' }));
    const editor = screen.getByTestId('zalo-rich-editor-input');
    editor.textContent = 'Preserved draft: {{homeworkTitle}}';
    fireEvent.input(editor);

    fireEvent.click(screen.getByRole('button', { name: 'Connect Zalo group now' }));
    const repairForm = screen.getByTestId('group-connection-repair-form');
    expect(repairForm).toBeInTheDocument();
    expect(screen.queryByLabelText(/Zalo group chat ID/i)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Group label/i), {
      target: { value: 'Class 10A Zalo' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Generate group link code' }));

    expect(await screen.findByTestId('group-link-code-value')).toHaveTextContent('HT-ABCD-EFGH-JKLM');
    expect(issueSpy).toHaveBeenCalledWith({
      targetType: 'class_group',
      targetId: 'class-10a',
      displayName: 'Class 10A Zalo',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Check now' }));
    expect(await screen.findByTestId('group-link-receipt-card')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm group link' }));

    await waitFor(() => {
      expect(confirmSpy).toHaveBeenCalledWith('lcode-repair-1');
    });

    expect(toastSuccessSpy).toHaveBeenCalledWith(
      expect.stringContaining('Class 10A Zalo'),
    );
    expect(screen.getByTestId('readiness-status-dot')).toHaveTextContent('Checking destination readiness...');
    expect(screen.getByTestId('zalo-rich-editor-input')).toBe(editor);
    await act(async () => finishRefresh({ ok: true, plan, readiness: READY_REPORT, zaloConfigured: true }));

    expect(await screen.findByTestId('readiness-compact-ready')).toHaveTextContent(
      'Ready: Linked Zalo group "Class 10A Zalo".',
    );
    expect(readinessSpy).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('zalo-rich-editor-input')).toBe(editor);
    expect(editor).toHaveTextContent('Preserved draft: {{homeworkTitle}}');
    fireEvent.click(screen.getByRole('button', { name: 'Preview message' }));
    expect(screen.getByTestId('external-notification-preview')).toHaveTextContent(
      'Preserved Draft Title',
    );

    const toggle = screen.getByRole('button', { name: 'Notifications' });
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('radio', { name: 'Group + Individual' }));
    await waitFor(() => expect(screen.getByTestId('readiness-status-dot')).toHaveTextContent('Attention needed'));
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('detaches saved group and locks delivery to individual when selected students change', async () => {
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
    vi.spyOn(externalNotificationClient, 'getTeacherPreference').mockResolvedValue(null);
    vi.spyOn(externalNotificationClient, 'checkReadiness').mockResolvedValue({
      ok: true,
      plan: resolveNotificationPlan({
        eventKind: 'homework_assigned',
        audience: {
          kind: 'saved_group',
          groupId: 'grp-1',
          groupName: 'Advanced Readers',
          persistedStudentIds: ['s1', 's2'],
          selectedStudentIds: ['s1'],
        },
        homeworkFlow: 'standard',
        dueAt: futureDueMs,
        now: Date.now(),
      }),
      readiness: {
        ...READY_REPORT,
        groupReady: false,
        requiresGroupVisibilityNotice: false,
        compactSummary: 'Ready: 1 student via individual delivery.',
      },
      zaloConfigured: true,
    });

    render(
      <ExternalNotificationPlanPanel
        teacherId="teacher-1"
        audience={{
          kind: 'saved_group',
          groupId: 'grp-1',
          groupName: 'Advanced Readers',
          persistedStudentIds: ['s1', 's2'],
          selectedStudentIds: ['s1'],
        }}
        homeworkFlow="standard"
        homeworkTitle="Detached Group Task"
        dueAt={futureDueMs}
      />,
    );

    expect(await screen.findByTestId('saved-group-detachment-banner')).toHaveTextContent(
      'Advanced Readers',
    );
    expect(screen.getByRole('radio', { name: 'Zalo group' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'Group + Individual' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'Individual' })).toBeChecked();
    expect(screen.queryByTestId('group-visibility-notice')).not.toBeInTheDocument();
  });

  it('shows validation errors for unsupported placeholders and over-limit templates', async () => {
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
    vi.spyOn(externalNotificationClient, 'getTeacherPreference').mockResolvedValue(null);
    const plan = resolveNotificationPlan({
      eventKind: 'homework_assigned',
      audience: CLASS_AUDIENCE,
      homeworkFlow: 'book',
      finalDueAt: futureDueMs,
      now: Date.now(),
    });
    vi.spyOn(externalNotificationClient, 'checkReadiness').mockResolvedValue({
      ok: true,
      plan,
      readiness: READY_REPORT,
      zaloConfigured: true,
    });

    render(
      <ExternalNotificationPlanPanel
        teacherId="teacher-1"
        audience={CLASS_AUDIENCE}
        homeworkFlow="book"
        homeworkTitle="Book Unit 2"
        finalDueAt={futureDueMs}
      />,
    );

    await screen.findByTestId('readiness-compact-ready');
    fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit message' }));

    const editor = screen.getByRole('textbox', { name: 'Notification template' });
    editor.textContent = 'Hello {{secretToken}}';
    fireEvent.input(editor);
    expect(screen.getByRole('alert')).toHaveTextContent('Unsupported template placeholder');

    editor.textContent = 'a'.repeat(2050);
    fireEvent.input(editor);
    expect(screen.getByRole('alert')).toHaveTextContent('exceeds the 2000-character limit');

    editor.textContent = 'Visit https://example.com';
    fireEvent.input(editor);
    expect(screen.getByRole('alert')).toHaveTextContent('Message text must use {{homeworkLink}} for the homework link.');
    fireEvent.click(screen.getByRole('button', { name: 'Preview message' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Message text must use {{homeworkLink}} for the homework link.');
  });

  it('preserves assignment independence when external dispatch fails or worker is offline', async () => {
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
    const warningSpy = vi.spyOn(toast, 'warning').mockReturnValue('toast-warn');
    vi.spyOn(externalNotificationClient, 'dispatch').mockRejectedValue(
      new Error('Worker offline'),
    );

    const plan = resolveNotificationPlan({
      eventKind: 'homework_assigned',
      audience: CLASS_AUDIENCE,
      homeworkFlow: 'standard',
      dueAt: futureDueMs,
      now: Date.now(),
    });

    const result = await dispatchExternalNotificationSafely({
      homeworkId: 'hw-123',
      homeworkTitle: 'Unit 1 Reading',
      plan,
      homeworkFlow: 'standard',
    });

    expect(result).toBeNull();
    expect(warningSpy).toHaveBeenCalledWith(
      expect.stringContaining('Homework assigned, but external notification could not be sent'),
    );
  });

  it('disables email fallback and 24h reminder controls when server readiness reports them unconfigured', async () => {
    vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
    const planFromServer = resolveNotificationPlan({
      eventKind: 'homework_assigned',
      audience: { kind: 'students', studentIds: ['stu-1'] },
      homeworkFlow: 'standard',
      dueAt: futureDueMs,
      now: Date.now(),
      overrides: { deliveryMode: 'individual', emailFallbackEnabled: false, send24hReminder: false },
    });
    vi.spyOn(externalNotificationClient, 'checkReadiness').mockResolvedValue({
      ok: true,
      plan: planFromServer,
      zaloConfigured: true,
      emailFallbackConfigured: false,
      automatedRemindersConfigured: false,
      readiness: {
        ready: false,
        compactSummary: '1 student has no reachable Zalo destination.',
        warnings: [],
        groupReady: false,
        readyPrivateCount: 0,
        emailFallbackCount: 0,
        optedOutCount: 0,
        unreachableCount: 1,
      },
    });
    const onPlanChange = vi.fn();

    render(
      <ExternalNotificationPlanPanel
        teacherId="teacher-1"
        audience={{ kind: 'students', studentIds: ['stu-1'] }}
        homeworkFlow="standard"
        homeworkTitle="Unit 2"
        dueAt={futureDueMs}
        onPlanChange={onPlanChange}
      />,
    );

    const toggle = await screen.findByRole('button', { name: /Notifications/i });
    if (toggle.getAttribute('aria-expanded') !== 'true') {
      fireEvent.click(toggle);
    }

    const emailCheckbox = await screen.findByLabelText(/Email fallback unavailable/i);
    expect(emailCheckbox).toBeDisabled();
    expect(emailCheckbox).not.toBeChecked();

    const reminderCheckbox = screen.getByLabelText(/Send 24-hour deadline reminder \(not enabled yet\)/i);
    expect(reminderCheckbox).toBeDisabled();
    expect(reminderCheckbox).not.toBeChecked();

    const latestPlan = onPlanChange.mock.calls.at(-1)?.[0];
    expect(latestPlan).toMatchObject({ emailFallbackEnabled: false, send24hReminder: false });
  });
});
