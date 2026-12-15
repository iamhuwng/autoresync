import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

vi.mock('../admin/admin-warm-matte.css', () => ({}));

let mockIsMobile = true;

vi.mock('../../core/platform', () => ({
    useScreenSize: () => ({
        isMobile: mockIsMobile,
        isTablet: false,
        isDesktop: !mockIsMobile,
        width: mockIsMobile ? 375 : 1440,
        height: 812,
    }),
    useDocumentTitle: vi.fn(),
}));

vi.mock('../../hooks/useNavigationContext', () => ({
    useNavigationContext: () => ({
        breadcrumbs: [],
    }),
}));

import { AdminLayout } from './AdminLayout';

describe('AdminLayout mobile drawer accessibility', () => {
    const defaultProps = {
        pageTitle: 'Users',
        currentPage: 'users',
        onNavigate: vi.fn(),
        onLogout: vi.fn(),
        userRole: 'super_admin',
    };

    beforeEach(() => {
        vi.clearAllMocks();
        mockIsMobile = true;
    });

    afterEach(() => {
        cleanup();
    });

    it('blurs the focused hamburger trigger BEFORE setting inert/aria-hidden on the background shell', () => {
        render(
            <AdminLayout {...defaultProps}>
                <button type="button">Background Action</button>
            </AdminLayout>
        );

        const menuButton = screen.getByRole('button', { name: /Toggle menu/i });
        const mainEl = screen.getByRole('main');
        const mainShell = mainEl.parentElement as HTMLDivElement;

        expect(mainShell).not.toHaveAttribute('inert');
        expect(mainShell).not.toHaveAttribute('aria-hidden');

        menuButton.focus();
        expect(document.activeElement).toBe(menuButton);

        const callOrder: string[] = [];
        const originalBlur = menuButton.blur.bind(menuButton);
        const blurSpy = vi.spyOn(menuButton, 'blur').mockImplementation(() => {
            callOrder.push(`blur:inert=${mainShell.hasAttribute('inert')}`);
            originalBlur();
        });
        const originalSetAttribute = mainShell.setAttribute.bind(mainShell);
        const setAttrSpy = vi.spyOn(mainShell, 'setAttribute').mockImplementation((name, value) => {
            if (name === 'inert' || name === 'aria-hidden') {
                callOrder.push(`setAttribute:${name}`);
            }
            originalSetAttribute(name, value);
        });

        fireEvent.click(menuButton);

        expect(screen.getByRole('dialog', { name: /Admin navigation/i })).toBeInTheDocument();
        expect(mainShell).toHaveAttribute('inert');
        expect(mainShell).toHaveAttribute('aria-hidden', 'true');
        expect(callOrder[0]).toBe('blur:inert=false');
        expect(callOrder.indexOf('setAttribute:inert')).toBeGreaterThan(0);

        const closeButton = screen.getByRole('button', { name: /Close navigation/i });
        expect(document.activeElement).toBe(closeButton);

        blurSpy.mockRestore();
        setAttrSpy.mockRestore();
    });

    it('traps Tab and Shift+Tab inside the open mobile drawer and skips CSS-hidden, disabled, and tabIndex=-1 elements', () => {
        render(
            <AdminLayout {...defaultProps}>
                <button type="button">Background Action</button>
            </AdminLayout>
        );

        fireEvent.click(screen.getByRole('button', { name: /Toggle menu/i }));

        const drawer = screen.getByRole('dialog', { name: /Admin navigation/i });
        const closeButton = within(drawer).getByRole('button', { name: /Close navigation/i });
        const logoutButton = within(drawer).getByRole('button', { name: /Logout/i });

        // Inject non-focusable / hidden trailing controls into the drawer to verify filtering
        const hiddenByDisplay = document.createElement('button');
        hiddenByDisplay.textContent = 'Hidden Display';
        hiddenByDisplay.style.display = 'none';

        const hiddenByVisibility = document.createElement('button');
        hiddenByVisibility.textContent = 'Hidden Visibility';
        hiddenByVisibility.style.visibility = 'hidden';

        const disabledButton = document.createElement('button');
        disabledButton.textContent = 'Disabled Button';
        disabledButton.disabled = true;

        const negativeTabIndex = document.createElement('button');
        negativeTabIndex.textContent = 'Negative TabIndex';
        negativeTabIndex.setAttribute('tabindex', '-1');

        drawer.append(hiddenByDisplay, hiddenByVisibility, disabledButton, negativeTabIndex);

        // Initial focus is on the first visible focusable element (Close navigation)
        expect(document.activeElement).toBe(closeButton);

        // Shift+Tab from first element wraps to the last VISIBLE focusable element (Logout)
        fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
        expect(document.activeElement).toBe(logoutButton);

        // Tab from last visible element wraps back to the first visible focusable element (Close navigation)
        fireEvent.keyDown(document, { key: 'Tab', shiftKey: false });
        expect(document.activeElement).toBe(closeButton);
    });

    it('closes on Escape, clears background inert, and restores focus to the hamburger button', () => {
        render(
            <AdminLayout {...defaultProps}>
                <button type="button">Background Action</button>
            </AdminLayout>
        );

        const menuButton = screen.getByRole('button', { name: /Toggle menu/i });
        const mainShell = screen.getByRole('main').parentElement as HTMLDivElement;

        menuButton.focus();
        fireEvent.click(menuButton);

        expect(screen.getByRole('dialog', { name: /Admin navigation/i })).toBeInTheDocument();
        expect(mainShell).toHaveAttribute('inert');
        expect(mainShell).toHaveAttribute('aria-hidden', 'true');

        fireEvent.keyDown(document, { key: 'Escape' });

        expect(screen.queryByRole('dialog', { name: /Admin navigation/i })).not.toBeInTheDocument();
        expect(mainShell).not.toHaveAttribute('inert');
        expect(mainShell).not.toHaveAttribute('aria-hidden');
        expect(document.activeElement).toBe(menuButton);
    });

    it('closes the mobile drawer and clears inert if viewport widens to desktop', () => {
        const { rerender } = render(
            <AdminLayout {...defaultProps}>
                <div>Admin content</div>
            </AdminLayout>
        );

        const mainShell = screen.getByRole('main').parentElement as HTMLDivElement;
        fireEvent.click(screen.getByRole('button', { name: /Toggle menu/i }));

        expect(screen.getByRole('dialog', { name: /Admin navigation/i })).toBeInTheDocument();
        expect(mainShell).toHaveAttribute('inert');

        mockIsMobile = false;
        rerender(
            <AdminLayout {...defaultProps}>
                <div>Admin content</div>
            </AdminLayout>
        );

        expect(screen.queryByRole('dialog', { name: /Admin navigation/i })).not.toBeInTheDocument();
        expect(mainShell).not.toHaveAttribute('inert');
        expect(mainShell).not.toHaveAttribute('aria-hidden');
    });
});
