import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { toast } from '@/components/modern/ToastNotification';
import {
  evaluateReadiness,
  externalNotificationClient,
  resolveNotificationPlan,
  summarizeDeliveryOutcomes,
  type ClientReadinessRequest,
} from '@/services/externalNotifications';
import { ExternalNotificationPlanPanel, dispatchExternalNotificationSafely } from '../index';

vi.mock('@/hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: vi.fn() }),
}));
// JSDOM's style engine throws on the border shorthand with a custom-property fallback.
vi.mock('../ExternalNotificationPanel.css', () => ({}));

const future = Date.now() + 3 * 24 * 60 * 60 * 1000;
const classA = { kind: 'class', classId: 'class-a', className: 'Class A', studentIds: ['a1'] } as const;
const classB = { kind: 'class', classId: 'class-b', className: 'Class B', studentIds: ['b1'] } as const;
const panelProps = { teacherId: 'teacher-1', homeworkFlow: 'standard', homeworkTitle: 'Practice' } as const;

function readiness(input: ClientReadinessRequest) {
  const now = Date.now();
  const plan = resolveNotificationPlan({ ...input, now });
  return {
    ok: true as const,
    plan,
    readiness: evaluateReadiness({ plan, students: [], now }),
    zaloConfigured: true,
    emailFallbackConfigured: true,
    automatedRemindersConfigured: true,
  };
}

beforeEach(() => {
  vi.spyOn(externalNotificationClient, 'isEnabled').mockReturnValue(true);
  vi.spyOn(externalNotificationClient, 'getTeacherPreference').mockResolvedValue(null);
});
afterEach(() => vi.restoreAllMocks());

it('publishes the current audience and deadline while its readiness request is pending', async () => {
  const check = vi.spyOn(externalNotificationClient, 'checkReadiness').mockImplementation((input) =>
    input.audience.kind === 'class' && input.audience.classId === classA.classId
      ? Promise.resolve(readiness(input))
      : new Promise(() => {}),
  );
  const onPlanChange = vi.fn();
  const { rerender } = render(
    <ExternalNotificationPlanPanel {...panelProps} audience={classA} dueAt={future} onPlanChange={onPlanChange} />,
  );
  await screen.findByTestId('readiness-warnings-box');

  await act(async () => {
    rerender(<ExternalNotificationPlanPanel {...panelProps} audience={classB} dueAt={future + 1000} onPlanChange={onPlanChange} />);
  });
  expect(check).toHaveBeenLastCalledWith(expect.objectContaining({ audience: classB, dueAt: future + 1000 }));
  expect(onPlanChange).toHaveBeenLastCalledWith(expect.objectContaining({
    audience: classB, effectiveDeadlineAt: future + 1000,
  }));
  expect(screen.getByTestId('readiness-status-dot')).toHaveTextContent('Checking destination readiness...');
  expect(screen.getByRole('button', { name: 'Notifications' })).toHaveAttribute('aria-expanded', 'true');
  expect(screen.queryByRole('button', { name: 'Save as group default' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Preview message' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Edit message' })).toBeInTheDocument();
});

it('keeps server-side saved-group detachment when local choices would allow group delivery', async () => {
  const audience = {
    kind: 'saved_group', groupId: 'group-1', groupName: 'Reading group',
    persistedStudentIds: ['s1'], selectedStudentIds: ['s1'],
  } as const;
  vi.spyOn(externalNotificationClient, 'checkReadiness').mockImplementation(async (input) =>
    readiness({ ...input, audience: { ...audience, persistedStudentIds: ['s1', 's2'] } }),
  );
  const onPlanChange = vi.fn();
  render(<ExternalNotificationPlanPanel {...panelProps} audience={audience} dueAt={future} onPlanChange={onPlanChange} />);

  expect(await screen.findByTestId('saved-group-detachment-banner')).toBeInTheDocument();
  expect(screen.getByRole('radio', { name: 'Individual' })).toBeChecked();
  expect(screen.getByRole('radio', { name: 'Group + Individual' })).toBeDisabled();
  expect(onPlanChange).toHaveBeenLastCalledWith(expect.objectContaining({ savedGroupDetached: true, effectiveDeliveryMode: 'individual' }));
});

it('disables the 24-hour reminder with a tooltip when due too soon and omits Save as group default', async () => {
  vi.spyOn(externalNotificationClient, 'checkReadiness').mockImplementation(async (input) => readiness(input));
  render(<ExternalNotificationPlanPanel {...panelProps} audience={classA} dueAt={Date.now() + 60_000} />);

  const checkbox = await screen.findByRole('checkbox', { name: 'Send 24-hour deadline reminder' });
  expect(checkbox).toBeDisabled();
  expect(checkbox).not.toBeChecked();
  expect(checkbox.closest('label')).toHaveAttribute('title', 'Unavailable when due in less than 24 hours.');
  expect(screen.queryByRole('button', { name: 'Save as group default' })).not.toBeInTheDocument();
});

it('switches between group and individual messages inside the unified popover in Both mode', async () => {
  vi.spyOn(externalNotificationClient, 'checkReadiness').mockImplementation(async (input) => readiness(input));
  render(<ExternalNotificationPlanPanel {...panelProps} audience={classA} dueAt={future} />);
  fireEvent.click(screen.getByRole('radio', { name: 'Group + Individual' }));
  await screen.findByTestId('readiness-warnings-box');

  expect(screen.queryByTestId('zalo-studio-popover')).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Preview message' }));
  const popover = screen.getByTestId('zalo-studio-popover');
  const recipients = popover.querySelector('.zalo-pop__to');
  expect(screen.getByText(/New homework for Class A/)).toBeInTheDocument();
  expect(screen.queryByText(/New homework assigned/)).not.toBeInTheDocument();
  expect(screen.getAllByTestId('group-visibility-notice')).toHaveLength(1);

  fireEvent.click(screen.getByRole('button', { name: 'Individual' }));
  expect(screen.getByText(/New homework assigned/)).toBeInTheDocument();
  expect(screen.queryByText(/New homework for Class A/)).not.toBeInTheDocument();
  expect(recipients).toHaveTextContent('To: 1 student (Private Zalo)');
  expect(recipients).not.toHaveTextContent('Class A');

  fireEvent.click(screen.getByRole('tab', { name: 'Edit message' }));
  expect(screen.getByTestId('zalo-rich-editor-input')).toBeInTheDocument();
  expect(recipients).toHaveTextContent('To: Class A (Zalo group) + 1 student (Private Zalo)');
});

it('keeps invalid edits in the studio and live-syncs only validated templates to the plan', async () => {
  vi.spyOn(externalNotificationClient, 'checkReadiness').mockImplementation(async (input) => readiness(input));
  const onPlanChange = vi.fn();
  render(<ExternalNotificationPlanPanel {...panelProps} audience={classA} dueAt={future} onPlanChange={onPlanChange} />);
  await screen.findByTestId('readiness-warnings-box');
  const editBtn = screen.getByRole('button', { name: 'Edit message' });
  fireEvent.click(editBtn);
  let editor = screen.getByTestId('zalo-rich-editor-input');

  editor.replaceChildren(document.createElement('br'));
  fireEvent.input(editor);
  expect(editor.textContent).toBe('');
  expect(screen.getByRole('alert')).toHaveTextContent('Rendered notification message cannot be empty.');
  expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled();
  expect(onPlanChange).toHaveBeenLastCalledWith(expect.objectContaining({ customTemplate: undefined }));

  editor.textContent = 'Read {{homeworkTitle}}';
  fireEvent.input(editor);
  expect(onPlanChange).toHaveBeenLastCalledWith(expect.objectContaining({ customTemplate: 'Read {{homeworkTitle}}' }));
  expect(screen.getByRole('button', { name: 'Apply' })).toBeEnabled();
  const planChangeCount = onPlanChange.mock.calls.length;

  for (const [markup, error] of [
    ['   ', 'Rendered notification message cannot be empty.'],
    ['Read {{missing}}', 'Unsupported template placeholder(s): missing.'],
    ['a'.repeat(2001), 'exceeds the 2000-character limit'],
    ['See https://example.com', 'Message text must use {{homeworkLink}} for the homework link.'],
  ]) {
    editor.textContent = markup;
    fireEvent.input(editor);
    expect(screen.getByRole('alert')).toHaveTextContent(error);
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled();
    expect(onPlanChange).toHaveBeenCalledTimes(planChangeCount);
  }

  fireEvent.keyDown(editor, { key: 'Escape' });
  expect(editBtn).toHaveClass('has-error');
  expect(editBtn).toHaveAttribute('title', 'Message text must use {{homeworkLink}} for the homework link.');
  fireEvent.click(screen.getByRole('button', { name: 'Preview message' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Message text must use {{homeworkLink}}');
  expect(screen.getByTestId('zalo-studio-popover').querySelector('.zalo-pop__preview-stage'))
    .toHaveTextContent('See https://example.com');

  fireEvent.click(screen.getByRole('tab', { name: 'Edit message' }));
  editor = screen.getByTestId('zalo-rich-editor-input');
  expect(editor).toHaveTextContent('See https://example.com');
  fireEvent.click(screen.getByRole('button', { name: 'Reset default' }));
  expect(editor).toHaveTextContent('New homework for {{className}}');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(editBtn).not.toHaveClass('has-error');
  expect(onPlanChange).toHaveBeenLastCalledWith(expect.objectContaining({ customTemplate: undefined }));
});

it('traps Tab inside the studio and restores focus for Escape and all explicit close buttons', async () => {
  vi.spyOn(externalNotificationClient, 'checkReadiness').mockImplementation(async (input) => readiness(input));
  const parentKeydown = vi.fn();
  window.addEventListener('keydown', parentKeydown);
  try {
    render(<>
      <ExternalNotificationPlanPanel {...panelProps} audience={classA} dueAt={future} />
      <button type="button">Outside Studio</button>
    </>);
    await screen.findByTestId('readiness-warnings-box');
    const previewTrigger = screen.getByRole('button', { name: 'Preview message' });
    const editTrigger = screen.getByRole('button', { name: 'Edit message' });
    fireEvent.click(previewTrigger);
    const popover = screen.getByTestId('zalo-studio-popover');
    const first = screen.getByRole('tab', { name: 'Preview' });
    const last = screen.getByRole('button', { name: 'Close', exact: true });
    expect(popover).toHaveFocus();

    fireEvent.keyDown(popover, { key: 'Tab' });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(first).toHaveFocus();
    const closeIcon = screen.getByRole('button', { name: 'Close message popover' });
    closeIcon.focus();
    fireEvent.keyDown(closeIcon, { key: 'Tab' });
    expect(last).toHaveFocus();

    fireEvent.click(last);
    expect(previewTrigger).toHaveFocus();
    expect(screen.queryByTestId('zalo-studio-popover')).not.toBeInTheDocument();

    fireEvent.click(editTrigger);
    fireEvent.keyDown(screen.getByTestId('zalo-rich-editor-input'), { key: 'Escape' });
    expect(editTrigger).toHaveFocus();
    expect(parentKeydown).not.toHaveBeenCalled();
    expect(screen.queryByTestId('zalo-studio-popover')).not.toBeInTheDocument();

    fireEvent.click(editTrigger);
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(editTrigger).toHaveFocus();
    expect(screen.queryByTestId('zalo-studio-popover')).not.toBeInTheDocument();

    fireEvent.click(previewTrigger);
    fireEvent.click(screen.getByRole('tab', { name: 'Edit message' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close message popover' }));
    expect(previewTrigger).toHaveFocus();
    expect(screen.queryByTestId('zalo-studio-popover')).not.toBeInTheDocument();

    fireEvent.click(editTrigger);
    const outside = screen.getByRole('button', { name: 'Outside Studio' });
    outside.focus();
    fireEvent.pointerDown(outside);
    expect(outside).toHaveFocus();
    expect(screen.queryByTestId('zalo-studio-popover')).not.toBeInTheDocument();
  } finally {
    window.removeEventListener('keydown', parentKeydown);
  }
});

it('dismisses the top-anchored studio once the trigger scrolls fully out of its scroll container', async () => {
  vi.spyOn(externalNotificationClient, 'checkReadiness').mockImplementation(async (input) => readiness(input));
  render(
    <div data-testid="studio-scroll-container" style={{ overflowY: 'auto' }}>
      <ExternalNotificationPlanPanel {...panelProps} audience={classA} dueAt={future} />
    </div>,
  );
  await screen.findByTestId('readiness-warnings-box');
  const scrollContainer = screen.getByTestId('studio-scroll-container');
  const anchor = screen.getByTestId('external-notification-preview');
  vi.spyOn(scrollContainer, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 200, 700, 250));
  const anchorRect = vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 350, 200, 24));
  const previewTrigger = screen.getByRole('button', { name: 'Preview message' });
  fireEvent.click(previewTrigger);
  const popover = screen.getByTestId('zalo-studio-popover');
  expect(popover.style.top).toBe('auto');
  const bottom = popover.style.bottom;
  fireEvent.click(screen.getByRole('tab', { name: 'Edit message' }));
  expect(popover.style.bottom).toBe(bottom);

  anchorRect.mockReturnValue(new DOMRect(100, 190, 200, 24));
  fireEvent.scroll(scrollContainer);
  expect(popover).toBeInTheDocument();
  anchorRect.mockReturnValue(new DOMRect(100, 176, 200, 24));
  fireEvent.scroll(scrollContainer);
  expect(screen.queryByTestId('zalo-studio-popover')).not.toBeInTheDocument();
});

it('keeps soft breaks in formatted lines and restores selection when undoing and redoing edits', async () => {
  vi.spyOn(externalNotificationClient, 'checkReadiness').mockImplementation(async (input) => readiness(input));
  const onPlanChange = vi.fn();
  render(<ExternalNotificationPlanPanel {...panelProps} audience={classA} dueAt={future} onPlanChange={onPlanChange} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit message' }));
  const editor = screen.getByTestId('zalo-rich-editor-input');
  const listItem = document.createElement('li');
  listItem.dataset.list = 'lst_1';
  listItem.dataset.indent = 'ind_2';
  const secondLine = document.createTextNode('Second');
  listItem.append('First', document.createElement('br'), secondLine);
  editor.replaceChildren(listItem);
  fireEvent.input(editor);
  const original = '<z-line st="lst_1,ind_2">First</z-line>\n<z-line st="lst_1,ind_2">Second</z-line>';
  expect(onPlanChange).toHaveBeenLastCalledWith(expect.objectContaining({ customTemplate: original }));

  const selection = window.getSelection()!;
  const range = document.createRange();
  range.setStart(secondLine, 0);
  range.setEnd(secondLine, 6);
  selection.removeAllRanges();
  selection.addRange(range);
  fireEvent.click(screen.getByRole('button', { name: 'Bold' }));
  const bold = original.replace('Second', '<z st="b">Second</z>');
  expect(onPlanChange).toHaveBeenLastCalledWith(expect.objectContaining({ customTemplate: bold }));
  expect(selection.toString()).toBe('Second');

  fireEvent.click(screen.getByRole('tab', { name: 'Preview' }));
  expect(editor).not.toBeVisible();
  fireEvent.click(screen.getByRole('tab', { name: 'Edit message' }));
  expect(screen.getByTestId('zalo-rich-editor-input')).toBe(editor);
  fireEvent.keyDown(editor, { key: 'z', ctrlKey: true });
  expect(onPlanChange).toHaveBeenLastCalledWith(expect.objectContaining({ customTemplate: original }));
  expect(selection.toString()).toBe('Second');
  fireEvent.keyDown(editor, { key: 'y', ctrlKey: true });
  expect(onPlanChange).toHaveBeenLastCalledWith(expect.objectContaining({ customTemplate: bold }));

  fireEvent.click(screen.getByRole('button', { name: '+ {{dueDate}}' }));
  const inserted = bold.replace('Second', '{{dueDate}}');
  expect(onPlanChange).toHaveBeenLastCalledWith(expect.objectContaining({ customTemplate: inserted }));
  expect(selection.isCollapsed).toBe(true);
  fireEvent.keyDown(editor, { key: 'z', metaKey: true });
  expect(selection.toString()).toBe('Second');
  fireEvent.keyDown(editor, { key: 'Z', metaKey: true, shiftKey: true });
  expect(onPlanChange).toHaveBeenLastCalledWith(expect.objectContaining({ customTemplate: inserted }));
  expect(selection.isCollapsed).toBe(true);
  expect(selection.anchorOffset).toBe('{{dueDate}}'.length);

  fireEvent(editor, new InputEvent('beforeinput', { bubbles: true, inputType: 'insertText', data: '!' }));
  const typedText = selection.anchorNode as Text;
  typedText.appendData('!');
  selection.collapse(typedText, typedText.length);
  fireEvent.input(editor);
  fireEvent.keyDown(editor, { key: 'z', ctrlKey: true });
  expect(onPlanChange).toHaveBeenLastCalledWith(expect.objectContaining({ customTemplate: inserted }));
  expect(selection.anchorOffset).toBe('{{dueDate}}'.length);
  fireEvent.keyDown(editor, { key: 'y', ctrlKey: true });
  expect(onPlanChange).toHaveBeenLastCalledWith(expect.objectContaining({
    customTemplate: inserted.replace('{{dueDate}}', '{{dueDate}}!'),
  }));
  expect(selection.anchorOffset).toBe('{{dueDate}}!'.length);
});

it('uses an info toast for future availability and Worker timing rejections', async () => {
  const info = vi.spyOn(toast, 'info');
  const warning = vi.spyOn(toast, 'warning');
  const dispatch = vi.spyOn(externalNotificationClient, 'dispatch').mockResolvedValue({
    summary: summarizeDeliveryOutcomes([]), outcomes: [], code: 'NOT_YET_AVAILABLE', degraded: true,
  });
  const plan = resolveNotificationPlan({ eventKind: 'homework_assigned', audience: classA, dueAt: future, now: Date.now() });
  const input = { homeworkId: 'homework-1', homeworkTitle: 'Practice' };
  await dispatchExternalNotificationSafely({ ...input, plan: { ...plan, scheduledAvailableFrom: Date.now() + 60_000 } });
  expect(dispatch).not.toHaveBeenCalled();
  await dispatchExternalNotificationSafely({ ...input, plan });
  expect(info).toHaveBeenCalledTimes(2);
  expect(info).toHaveBeenCalledWith(expect.stringMatching(/^Homework scheduled/));
  expect(warning).not.toHaveBeenCalled();
});
