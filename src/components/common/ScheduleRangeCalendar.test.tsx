import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import {
  ScheduleRangeCalendar,
  createDefaultStartDate,
  formatScheduleDuration,
} from './ScheduleRangeCalendar';

function ControlledRangeHarness({
  initialStart = createDefaultStartDate(),
  initialDue = null,
}: {
  initialStart?: Date | null;
  initialDue?: Date | null;
}) {
  const [startDate, setStartDate] = useState<Date | null>(initialStart);
  const [dueDate, setDueDate] = useState<Date | null>(initialDue);

  return (
    <div>
      <ScheduleRangeCalendar
        startDate={startDate}
        dueDate={dueDate}
        onStartDateChange={setStartDate}
        onDueDateChange={setDueDate}
      />
      <output data-testid="start-iso">{startDate ? startDate.toISOString() : ''}</output>
      <output data-testid="due-iso">{dueDate ? dueDate.toISOString() : ''}</output>
    </div>
  );
}

describe('ScheduleRangeCalendar', () => {
  it('preselects Start to Now and sets Due Date + highlights continuous range in one click', () => {
    render(<ControlledRangeHarness />);

    expect(screen.getByText(/Now ·/)).toBeInTheDocument();
    expect(screen.getByText('Choose a date')).toBeInTheDocument();

    // Navigate to next month and pick day 10 -> 1 click sets Due Date at 23:59
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    fireEvent.click(screen.getByRole('button', { name: /^10 / }));

    const dueIso = screen.getByTestId('due-iso').textContent!;
    expect(dueIso).not.toBe('');
    const parsedDue = new Date(dueIso);
    expect(parsedDue.getDate()).toBe(10);
    expect(parsedDue.getHours()).toBe(23);
    expect(parsedDue.getMinutes()).toBe(59);

    // Day 10 is marked as the Due endpoint and day 5 is in-range
    expect(screen.getByRole('button', { name: /^10 .*\(Due date\)/ })).toHaveClass('is-end');
    expect(screen.getByRole('button', { name: /^5 .*\(Within assignment window\)/ })).toHaveClass(
      'is-in-range',
    );
    expect(screen.getByText(/Duration:/)).toBeInTheDocument();
  });

  it('allows retargeting Start on the same calendar and resetting back to Now', () => {
    render(<ControlledRangeHarness />);

    fireEvent.click(screen.getByRole('button', { name: /Available From/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    fireEvent.click(screen.getByRole('button', { name: /^5 / }));

    // Picking a future start date defaults to 00:00 and exposes the Now reset link
    expect(screen.getByLabelText('Available From time')).toHaveValue('00:00');
    const resetBtn = screen.getByRole('button', { name: 'Now' });
    expect(resetBtn).toBeInTheDocument();

    // Immediately clicking day 12 sets Due Date (auto-switched back to Due endpoint)
    fireEvent.click(screen.getByRole('button', { name: /^12 / }));
    expect(screen.getByLabelText('Due Date time')).toHaveValue('23:59');
    expect(screen.getByRole('button', { name: /^8 .*\(Within assignment window\)/ })).toHaveClass(
      'is-in-range',
    );

    // Clicking Now resets Start back to today
    fireEvent.click(resetBtn);
    expect(screen.getByText(/Now ·/)).toBeInTheDocument();
  });

  it('applies quick deadline presets in one click and updates exact times', () => {
    render(<ControlledRangeHarness />);

    fireEvent.click(screen.getByRole('button', { name: '+1 week' }));
    const dueTimeInput = screen.getByLabelText('Due Date time');
    expect(dueTimeInput).toHaveValue('23:59');

    fireEvent.change(dueTimeInput, { target: { value: '18:30' } });
    expect(dueTimeInput).toHaveValue('18:30');
    const parsedDue = new Date(screen.getByTestId('due-iso').textContent!);
    expect(parsedDue.getHours()).toBe(18);
    expect(parsedDue.getMinutes()).toBe(30);
  });

  it('formats durations cleanly for days, hours, and minutes', () => {
    const base = new Date(2026, 11, 5, 10, 0, 0, 0);
    expect(formatScheduleDuration(base, new Date(2026, 11, 5, 12, 30, 0, 0))).toMatch(/2.*30/);
    expect(formatScheduleDuration(base, new Date(2026, 11, 12, 10, 0, 0, 0))).toMatch(/7.*day/);
    expect(formatScheduleDuration(base, new Date(2026, 11, 4, 10, 0, 0, 0))).toBeNull();
  });

  it('disables due time until a due date is selected and enforces a future minDate floor', () => {
    const futureMin = new Date();
    futureMin.setMonth(futureMin.getMonth() + 1, 10);
    futureMin.setHours(0, 0, 0, 0);

    render(
      <ScheduleRangeCalendar
        startDate={futureMin}
        dueDate={null}
        minDate={futureMin}
        onStartDateChange={() => undefined}
        onDueDateChange={() => undefined}
      />,
    );

    expect(screen.getByLabelText('Due Date time')).toBeDisabled();
    expect(screen.getByRole('button', { name: /^9 / })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^10 / })).not.toBeDisabled();
  });

  it('uses a single roving tab stop on the calendar grid with arrow-key navigation', () => {
    const futureBase = new Date();
    futureBase.setMonth(futureBase.getMonth() + 1, 10);
    futureBase.setHours(0, 0, 0, 0);

    render(
      <ScheduleRangeCalendar
        startDate={futureBase}
        dueDate={null}
        minDate={futureBase}
        onStartDateChange={() => undefined}
        onDueDateChange={() => undefined}
      />,
    );

    const day10 = screen.getByRole('button', { name: /^10 / });
    const day11 = screen.getByRole('button', { name: /^11 / });
    expect(day10).toHaveAttribute('tabindex', '0');
    expect(day11).toHaveAttribute('tabindex', '-1');

    day10.focus();
    fireEvent.keyDown(day10, { key: 'ArrowRight' });
    expect(day11).toHaveFocus();
    expect(day11).toHaveAttribute('tabindex', '0');
  });
});
