import { useState, useEffect, useCallback } from 'react';
import { getUserById, updateUserProfile } from '../../services/userService';
import { NativeDialog } from '../assignment/NativeDialog';
import { toast } from '../modern/ToastNotification';
import './NotificationSettingsModal.css';

interface NotificationSettingsModalProps {
    userId: string;
    opened: boolean;
    onClose: () => void;
}

export function NotificationSettingsModal({ userId, opened, onClose }: NotificationSettingsModalProps) {
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [preferences, setPreferences] = useState({
        emailResults: true,
        weeklyReport: true,
        teacherAlerts: true,
    });

    const loadPreferences = useCallback(async () => {
        setLoading(true);
        try {
            const user = await getUserById(userId);
            if (user?.preferences?.notifications) {
                setPreferences({
                    emailResults: user.preferences.notifications.emailResults ?? true,
                    weeklyReport: user.preferences.notifications.weeklyReport ?? true,
                    teacherAlerts: user.preferences.notifications.teacherAlerts ?? true,
                });
            }
        } catch (error) {
            console.error('Failed to load preferences', error);
            toast.error('Could not load notification preferences.');
        } finally {
            setLoading(false);
        }
    }, [userId]);

    useEffect(() => {
        if (opened && userId) {
            void loadPreferences();
        }
    }, [opened, userId, loadPreferences]);

    const handleToggle = (key: keyof typeof preferences) => {
        setPreferences(prev => ({ ...prev, [key]: !prev[key] }));
    };

    const handleSave = async () => {
        setSaving(true);
        try {
            await updateUserProfile(userId, {
                preferences: {
                    notifications: preferences,
                },
            });
            toast.success('Notification preferences saved.');
            onClose();
        } catch (error) {
            console.error('Failed to save preferences', error);
            toast.error('Failed to save notification preferences. Please try again.');
        } finally {
            setSaving(false);
        }
    };

    return (
        <NativeDialog
            opened={opened}
            onClose={onClose}
            title="Notification Preferences"
            size="sm"
            busy={saving}
            className="notification-settings-dialog"
        >
            <div className="notification-settings-body">
                {loading ? (
                    <div role="status" className="notification-settings-loading">
                        Loading notification preferences…
                    </div>
                ) : (
                    <div className="notification-settings-list">
                        <label className="notification-settings-row">
                            <span className="notification-settings-copy">
                                <span className="notification-settings-label">Email Results</span>
                                <span className="notification-settings-detail">Receive test results via email</span>
                            </span>
                            <input
                                type="checkbox"
                                className="notification-settings-switch"
                                checked={preferences.emailResults}
                                disabled={saving}
                                onChange={() => handleToggle('emailResults')}
                            />
                        </label>

                        <label className="notification-settings-row">
                            <span className="notification-settings-copy">
                                <span className="notification-settings-label">Weekly Report</span>
                                <span className="notification-settings-detail">Get a weekly summary of your progress</span>
                            </span>
                            <input
                                type="checkbox"
                                className="notification-settings-switch"
                                checked={preferences.weeklyReport}
                                disabled={saving}
                                onChange={() => handleToggle('weeklyReport')}
                            />
                        </label>

                        <label className="notification-settings-row">
                            <span className="notification-settings-copy">
                                <span className="notification-settings-label">Teacher Alerts</span>
                                <span className="notification-settings-detail">Receive immediate alerts from teachers</span>
                            </span>
                            <input
                                type="checkbox"
                                className="notification-settings-switch"
                                checked={preferences.teacherAlerts}
                                disabled={saving}
                                onChange={() => handleToggle('teacherAlerts')}
                            />
                        </label>

                        <div className="notification-settings-actions">
                            <button
                                type="button"
                                className="notification-settings-btn"
                                disabled={saving}
                                onClick={onClose}
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                className="notification-settings-btn notification-settings-btn--primary"
                                onClick={() => void handleSave()}
                                disabled={saving}
                            >
                                {saving ? 'Saving...' : 'Save Preferences'}
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </NativeDialog>
    );
}
