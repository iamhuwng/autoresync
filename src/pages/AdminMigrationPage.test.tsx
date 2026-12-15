import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

vi.mock('../components/admin/admin-warm-matte.css', () => ({}));

import AdminMigrationPage from './AdminMigrationPage';
import { ToastContainer, toast } from '../components/modern/ToastNotification';

const mockNavigateTo = vi.fn();
const mockDryRunOwnershipMigration = vi.fn();
const mockRunOwnershipMigration = vi.fn();
const mockDbRef = vi.fn((_db: unknown, path: string) => ({ path }));
const mockDbGet = vi.fn();
const mockDbUpdate = vi.fn();

vi.mock('firebase/database', () => ({
    ref: (...args: unknown[]) => mockDbRef(...(args as [unknown, string])),
    get: (...args: unknown[]) => mockDbGet(...args),
    update: (...args: unknown[]) => mockDbUpdate(...args),
}));

vi.mock('../services/firebase', () => ({
    database: {},
}));

vi.mock('../hooks/useNavigation', () => ({
    useNavigation: () => ({
        navigateTo: mockNavigateTo,
    }),
}));

vi.mock('../hooks/useAuth', () => ({
    useAuth: () => ({
        user: { uid: 'super-admin-uid-123' },
    }),
}));

vi.mock('../services/migrations/addOwnershipFields', () => ({
    dryRunOwnershipMigration: (...args: unknown[]) => mockDryRunOwnershipMigration(...args),
    runOwnershipMigration: (...args: unknown[]) => mockRunOwnershipMigration(...args),
}));

describe('AdminMigrationPage', () => {
    let alertSpy: ReturnType<typeof vi.spyOn>;
    let confirmSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        vi.clearAllMocks();
        toast.clear();
        alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {
            throw new Error('window.alert must not be called');
        });
        confirmSpy = vi.spyOn(window, 'confirm').mockImplementation(() => {
            throw new Error('window.confirm must not be called');
        });
    });

    afterEach(() => {
        cleanup();
        toast.clear();
        alertSpy.mockRestore();
        confirmSpy.mockRestore();
    });

    const renderPage = () =>
        render(
            <>
                <AdminMigrationPage />
                <ToastContainer />
            </>
        );

    it('runs dry run and announces results via shared toast without window.alert', async () => {
        mockDryRunOwnershipMigration.mockResolvedValue({
            testsToMigrate: 5,
            classesToMigrate: 2,
        });

        renderPage();

        fireEvent.click(screen.getByRole('button', { name: /Run Dry Run/i }));

        await waitFor(() => {
            expect(mockDryRunOwnershipMigration).toHaveBeenCalledTimes(1);
        });

        expect(screen.getByText('Dry Run Results')).toBeInTheDocument();
        expect(
            await screen.findByText('Dry run complete: 5 test(s) and 2 class(es) need migration.')
        ).toBeInTheDocument();
        expect(alertSpy).not.toHaveBeenCalled();
    });

    it('confirms migration via native dialog, executes migration, and announces via toast.success without window.confirm or window.alert', async () => {
        mockRunOwnershipMigration.mockResolvedValue({
            success: true,
            testsUpdated: 5,
            classesUpdated: 2,
            errors: [],
        });

        renderPage();

        fireEvent.click(screen.getByRole('button', { name: 'Use Current User UID' }));
        fireEvent.click(screen.getByRole('button', { name: 'Run Migration' }));

        expect(confirmSpy).not.toHaveBeenCalled();
        const dialog = document.querySelector('dialog');
        expect(dialog).toBeInTheDocument();

        fireEvent.click(within(dialog as HTMLElement).getByRole('button', { name: 'Run Migration' }));

        await waitFor(() => {
            expect(mockRunOwnershipMigration).toHaveBeenCalledWith('super-admin-uid-123');
        });

        expect(await screen.findByText('Migration completed successfully.')).toBeInTheDocument();
        expect(screen.getByText('Migration Successful')).toBeInTheDocument();
        expect(alertSpy).not.toHaveBeenCalled();
        expect(confirmSpy).not.toHaveBeenCalled();
    });

    it('announces error via toast.error when dry run fails', async () => {
        mockDryRunOwnershipMigration.mockRejectedValue(new Error('Network down'));

        renderPage();

        fireEvent.click(screen.getByRole('button', { name: /Run Dry Run/i }));

        const alertToast = await screen.findByRole('alert');
        expect(alertToast).toHaveTextContent('Dry run failed. Check console for details.');
        expect(screen.queryByText(/Dry run complete/i)).not.toBeInTheDocument();
        expect(screen.queryByText('Dry Run Results')).not.toBeInTheDocument();
        expect(alertSpy).not.toHaveBeenCalled();
    });

    it('propagates RTDB errors from real dryRunOwnershipMigration(), clears stale results, and never announces Dry run complete', async () => {
        const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        const consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

        try {
            const actualMigration = await vi.importActual<
                typeof import('../services/migrations/addOwnershipFields')
            >('../services/migrations/addOwnershipFields');

            // First dry run succeeds and populates visible counts
            mockDryRunOwnershipMigration.mockResolvedValueOnce({
                testsToMigrate: 4,
                classesToMigrate: 1,
            });
            // Second dry run executes the real service against a failing RTDB read
            mockDryRunOwnershipMigration.mockImplementationOnce(() =>
                actualMigration.dryRunOwnershipMigration()
            );
            mockDbGet.mockRejectedValueOnce(new Error('PERMISSION_DENIED: Permission denied'));

            renderPage();

            const dryRunButton = screen.getByRole('button', { name: /Run Dry Run/i });
            fireEvent.click(dryRunButton);

            expect(await screen.findByText('Dry Run Results')).toBeInTheDocument();
            expect(
                await screen.findByText(
                    'Dry run complete: 4 test(s) and 1 class(es) need migration.'
                )
            ).toBeInTheDocument();

            toast.clear();

            // Re-run with real dryRunOwnershipMigration hitting RTDB PERMISSION_DENIED
            fireEvent.click(dryRunButton);

            const alertToast = await screen.findByRole('alert');
            expect(alertToast).toHaveTextContent('Dry run failed. Check console for details.');
            expect(screen.queryByText(/Dry run complete/i)).not.toBeInTheDocument();
            expect(screen.queryByText('Dry Run Results')).not.toBeInTheDocument();
            expect(mockDbGet).toHaveBeenCalledTimes(1);
            expect(alertSpy).not.toHaveBeenCalled();
        } finally {
            consoleErrorSpy.mockRestore();
            consoleLogSpy.mockRestore();
        }
    });
});
