import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TeacherUnderlineTabs, type TeacherUnderlineTabItem } from './TeacherUnderlineTabs';

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

const ITEMS: readonly TeacherUnderlineTabItem<string>[] = [
    { id: 'students', label: 'Roster', count: 12 },
    { id: 'schedule', label: 'Schedule' },
    { id: 'courses', label: 'Courses', count: 2 },
    { id: 'settings', label: 'Settings' },
];

describe('TeacherUnderlineTabs', () => {
    it('renders WAI-ARIA tablist, roving tabIndex, aria-selected, and aria-controls', () => {
        render(
            <TeacherUnderlineTabs
                items={ITEMS}
                activeId="schedule"
                onChange={vi.fn()}
                ariaLabel="Class sections"
                idPrefix="class-detail"
            />,
        );

        const tablist = screen.getByRole('tablist', { name: 'Class sections' });
        expect(tablist.getAttribute('aria-orientation')).toBe('horizontal');

        const tabs = screen.getAllByRole('tab');
        expect(tabs).toHaveLength(4);

        expect(tabs[0].getAttribute('aria-selected')).toBe('false');
        expect(tabs[0].getAttribute('tabindex')).toBe('-1');
        expect(tabs[0].getAttribute('aria-controls')).toBe('class-detail-panel-students');

        expect(tabs[1].getAttribute('aria-selected')).toBe('true');
        expect(tabs[1].getAttribute('tabindex')).toBe('0');
        expect(tabs[1].getAttribute('aria-controls')).toBe('class-detail-panel-schedule');
    });

    it('supports ArrowRight, ArrowLeft, Home, and End keyboard navigation with wrap-around', () => {
        const onChange = vi.fn();
        render(
            <TeacherUnderlineTabs
                items={ITEMS}
                activeId="students"
                onChange={onChange}
                ariaLabel="Class sections"
            />,
        );

        const tabs = screen.getAllByRole('tab');
        tabs[0].focus();

        fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
        expect(onChange).toHaveBeenLastCalledWith('schedule');
        expect(document.activeElement).toBe(tabs[1]);

        fireEvent.keyDown(tabs[0], { key: 'ArrowLeft' });
        expect(onChange).toHaveBeenLastCalledWith('settings');
        expect(document.activeElement).toBe(tabs[3]);

        fireEvent.keyDown(tabs[3], { key: 'Home' });
        expect(document.activeElement).toBe(tabs[0]);

        fireEvent.keyDown(tabs[0], { key: 'End' });
        expect(onChange).toHaveBeenLastCalledWith('settings');
        expect(document.activeElement).toBe(tabs[3]);
    });

    it('calls scrollIntoView on the active tab when activeId changes', () => {
        const scrollSpy = vi.fn();
        HTMLElement.prototype.scrollIntoView = scrollSpy;

        const { rerender } = render(
            <TeacherUnderlineTabs
                items={ITEMS}
                activeId="students"
                onChange={vi.fn()}
                ariaLabel="Class sections"
            />,
        );

        expect(scrollSpy).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });

        scrollSpy.mockClear();
        rerender(
            <TeacherUnderlineTabs
                items={ITEMS}
                activeId="settings"
                onChange={vi.fn()}
                ariaLabel="Class sections"
            />,
        );

        expect(scrollSpy).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
    });
});
