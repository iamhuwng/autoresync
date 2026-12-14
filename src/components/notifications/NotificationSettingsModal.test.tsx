import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { NotificationSettingsModal } from './NotificationSettingsModal';
import * as userService from '../../services/userService';
import { toast } from '../modern/ToastNotification';

vi.mock('../../services/userService', () => ({
    getUserById: vi.fn(),
    updateUserProfile: vi.fn(),
}));

vi.mock('../modern/ToastNotification', () => ({
    toast: {
        success: vi.fn(),
        error: vi.fn(),
        warning: vi.fn(),
        info: vi.fn(),
    },
}));

describe('NotificationSettingsModal', () => {
    const mockUserId = 'user123';
    const mockOnClose = vi.fn();
    const mockUser = {
        uid: 'user123',
        email: 'test@example.com',
        displayName: 'Test User',
        role: 'student',
        preferences: {
            notifications: {
                emailResults: false,
                weeklyReport: true,
                teacherAlerts: false,
            },
        },
    };

    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(userService.getUserById).mockResolvedValue(mockUser as never);
    });

    it('renders inside a native dialog element when opened', async () => {
        const { container } = render(
            <NotificationSettingsModal
                userId={mockUserId}
                opened={true}
                onClose={mockOnClose}
            />,
        );

        expect(userService.getUserById).toHaveBeenCalledWith(mockUserId);
        expect(container.querySelector('dialog')).toBeInTheDocument();
        expect(screen.getByText('Notification Preferences')).toBeInTheDocument();

        await waitFor(() => {
            expect(screen.getByText('Email Results')).toBeInTheDocument();
            expect(screen.getByText('Weekly Report')).toBeInTheDocument();
            expect(screen.getByText('Teacher Alerts')).toBeInTheDocument();
        });
    });

    it('saves preferences and announces via shared toast without window.alert', async () => {
        const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
        vi.mocked(userService.updateUserProfile).mockResolvedValue(undefined);

        render(
            <NotificationSettingsModal
                userId={mockUserId}
                opened={true}
                onClose={mockOnClose}
            />,
        );

        const saveButton = await screen.findByText('Save Preferences');
        fireEvent.click(saveButton);

        await waitFor(() => {
            expect(userService.updateUserProfile).toHaveBeenCalledWith(
                mockUserId,
                expect.objectContaining({
                    preferences: expect.objectContaining({
                        notifications: {
                            emailResults: false,
                            weeklyReport: true,
                            teacherAlerts: false,
                        },
                    }),
                }),
            );
            expect(toast.success).toHaveBeenCalledWith('Notification preferences saved.');
            expect(mockOnClose).toHaveBeenCalled();
        });
        expect(alertSpy).not.toHaveBeenCalled();
        alertSpy.mockRestore();
    });

    it('announces save errors via shared toast without closing the dialog', async () => {
        vi.mocked(userService.updateUserProfile).mockRejectedValue(new Error('network'));
        const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

        render(
            <NotificationSettingsModal
                userId={mockUserId}
                opened={true}
                onClose={mockOnClose}
            />,
        );

        fireEvent.click(await screen.findByText('Save Preferences'));

        await waitFor(() => {
            expect(toast.error).toHaveBeenCalledWith('Failed to save notification preferences. Please try again.');
        });
        expect(mockOnClose).not.toHaveBeenCalled();
        consoleSpy.mockRestore();
    });

    it('closes modal when cancel is clicked', async () => {
        render(
            <NotificationSettingsModal
                userId={mockUserId}
                opened={true}
                onClose={mockOnClose}
            />,
        );

        const cancelButton = await screen.findByText('Cancel');
        fireEvent.click(cancelButton);

        expect(mockOnClose).toHaveBeenCalled();
    });
});
