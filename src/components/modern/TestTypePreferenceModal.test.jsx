import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import TestTypePreferenceModal from './TestTypePreferenceModal';
import { ToastContainer, toast } from './ToastNotification';

const testTypes = [
  {
    testTypeId: 'ielts',
    canonicalKey: 'IELTS',
    label: 'IELTS',
    shortLabel: 'IELTS',
    active: true,
    teacherSelectable: true,
    displayOrder: 1,
    defaultPinnedRank: 1,
    logoAlt: 'IELTS logo',
    aliases: [],
    allowedMaterialKinds: ['full-test'],
  },
  {
    testTypeId: 'toeic',
    canonicalKey: 'TOEIC',
    label: 'TOEIC',
    shortLabel: 'TOEIC',
    active: true,
    teacherSelectable: true,
    displayOrder: 2,
    defaultPinnedRank: 2,
    logoAlt: 'TOEIC logo',
    aliases: [],
    allowedMaterialKinds: ['full-test'],
  },
  {
    testTypeId: 'toefl',
    canonicalKey: 'TOEFL',
    label: 'TOEFL',
    shortLabel: 'TOEFL',
    active: true,
    teacherSelectable: true,
    displayOrder: 3,
    defaultPinnedRank: 3,
    logoAlt: 'TOEFL logo',
    aliases: ['TOFEL'],
    allowedMaterialKinds: ['full-test'],
  },
  {
    testTypeId: 'thcs',
    canonicalKey: 'THCS',
    label: 'THCS',
    shortLabel: 'THCS',
    active: true,
    teacherSelectable: true,
    displayOrder: 4,
    defaultPinnedRank: 4,
    logoAlt: 'THCS logo',
    aliases: [],
    allowedMaterialKinds: ['full-test'],
  },
  {
    testTypeId: 'archived',
    canonicalKey: 'OLD',
    label: 'Archived Type',
    shortLabel: 'OLD',
    active: false,
    teacherSelectable: true,
    displayOrder: 5,
    defaultPinnedRank: 5,
    logoAlt: 'Archived logo',
    aliases: [],
    allowedMaterialKinds: ['full-test'],
  },
  {
    testTypeId: 'hidden',
    canonicalKey: 'HIDDEN',
    label: 'Hidden Type',
    shortLabel: 'HID',
    active: true,
    teacherSelectable: false,
    displayOrder: 6,
    defaultPinnedRank: 6,
    logoAlt: 'Hidden logo',
    aliases: [],
    allowedMaterialKinds: ['full-test'],
  },
];

const baseProps = (overrides = {}) => ({
  opened: true,
  testTypes,
  pinnedTestTypeIds: ['ielts', 'toeic', 'toefl', 'thcs'],
  onCancel: vi.fn(),
  onSave: vi.fn(),
  ...overrides,
});

describe('TestTypePreferenceModal', () => {
  it('lists active teacher-selectable Test Types and shows pinned order', () => {
    render(<TestTypePreferenceModal {...baseProps()} />);

    expect(screen.getByRole('dialog', { name: /Test Type preferences/i })).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByLabelText('Pinned Test Type 1')).toHaveValue('ielts');
    expect(screen.getByLabelText('Pinned Test Type 2')).toHaveValue('toeic');
    expect(screen.queryByRole('option', { name: /Hidden Type/i })).not.toBeInTheDocument();
  });

  it('waits for the saved order before presenting editable pins', async () => {
    const user = userEvent.setup();
    const props = baseProps({ waitingForPins: true });
    const { rerender } = render(<TestTypePreferenceModal {...props} />);

    expect(screen.getByRole('status')).toHaveTextContent('Loading Test Type preferences.');
    expect(screen.queryByLabelText('Pinned Test Type 1')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save preferences' })).toBeDisabled();

    rerender(<TestTypePreferenceModal {...props} waitingForPins={false} />);
    expect(screen.getByLabelText('Pinned Test Type 1')).toHaveValue('ielts');
    await user.click(screen.getByRole('button', { name: 'Move TOEIC up' }));

    rerender(<TestTypePreferenceModal {...props} waitingForPins={false} onSave={vi.fn()} />);
    expect(screen.getByLabelText('Pinned Test Type 1')).toHaveValue('toeic');
  });


  it('reorders pinned choices with accessible controls', async () => {
    const user = userEvent.setup();
    render(<TestTypePreferenceModal {...baseProps()} />);

    await user.click(screen.getByRole('button', { name: /Move TOEIC up/i }));

    expect(screen.getByLabelText('Pinned Test Type 1')).toHaveValue('toeic');
    expect(screen.getByLabelText('Pinned Test Type 2')).toHaveValue('ielts');
  });

  it('wraps Tab and Shift+Tab at the dialog boundaries', async () => {
    const user = userEvent.setup();
    render(<TestTypePreferenceModal {...baseProps()} />);

    const close = screen.getByRole('button', { name: 'Close Test Type preferences' });
    const save = screen.getByRole('button', { name: 'Save preferences' });
    close.focus();

    await user.tab({ shift: true });
    expect(save).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();

    const fourthPin = screen.getByLabelText('Pinned Test Type 4');
    fourthPin.focus();
    await user.selectOptions(fourthPin, 'ielts');
    expect(fourthPin).toHaveFocus();
    expect(save).toBeDisabled();
    close.focus();

    await user.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();
  });

  it('submits the selected order when the choices are valid', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<TestTypePreferenceModal {...baseProps({ onSave })} />);

    await user.selectOptions(screen.getByLabelText('Pinned Test Type 4'), 'ielts');
    expect(screen.getByText(/Choose each Test Type once/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save preferences' })).toBeDisabled();

    await user.selectOptions(screen.getByLabelText('Pinned Test Type 4'), 'thcs');
    await user.click(screen.getByRole('button', { name: 'Save preferences' }));

    expect(onSave).toHaveBeenCalledWith(['ielts', 'toeic', 'toefl', 'thcs']);
  });
  it('requires unavailable pinned Test Types to be replaced when enough active alternatives exist', async () => {
    const user = userEvent.setup();
    render(
      <TestTypePreferenceModal
        {...baseProps({ pinnedTestTypeIds: ['ielts', 'archived', 'toefl', 'thcs'] })}
      />,
    );

    expect(screen.getByText(/Archived Type is unavailable/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save preferences' })).toBeDisabled();

    await user.selectOptions(screen.getByLabelText('Pinned Test Type 2'), 'toeic');

    expect(screen.queryByText(/Archived Type is unavailable/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save preferences' })).toBeEnabled();
  });

  it('saves all available Test Types with modal-only microcopy when fewer than four are active', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <TestTypePreferenceModal
        {...baseProps({
          testTypes: testTypes.slice(0, 2),
          pinnedTestTypeIds: undefined,
          onSave,
        })}
      />,
    );

    expect(screen.getByText(/Only 2 active Test Types are available/i)).toBeInTheDocument();
    expect(screen.getAllByLabelText(/Pinned Test Type/i)).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Save preferences' }));

    expect(onSave).toHaveBeenCalledWith(['ielts', 'toeic']);
  });

  it.each(['Cancel button', 'Escape close request'])('handles cancellation via %s without saving', async (method) => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    const onCancel = vi.fn();
    render(
      <TestTypePreferenceModal
        {...baseProps({ onSave, onCancel })}
      />,
    );

    const modal = screen.getByRole('dialog', { name: 'Test Type preferences' });
    expect(modal).toHaveAttribute('open');
    if (method === 'Cancel button') {
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
    } else {
      const closeRequest = new Event('cancel', { cancelable: true });
      fireEvent(modal, closeRequest);
      expect(closeRequest.defaultPrevented).toBe(true);
    }

    expect(onSave).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('keeps the dialog open and reenables Save after an unsuccessful write', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async () => { toast.error('Could not save pins'); });
    render(<><TestTypePreferenceModal {...baseProps({ onSave })} /><ToastContainer /></>);

    const save = screen.getByRole('button', { name: 'Save preferences' });
    await user.click(save);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not save pins');
    expect(screen.getByRole('dialog')).toContainElement(alert);
    act(() => toast.clear());
    expect(save).toBeEnabled();
  });
});
