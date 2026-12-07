/**
 * Shared low-level connection & student-preference predicates used by policy modules.
 */

import type {
    GroupConnection,
    StudentNotificationPreferences,
    StudentPrivateConnection,
    StudentRecipientProfile,
} from './types';

export const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export function isGroupConnectionUsable(
    connection: GroupConnection | undefined,
    now: number,
): boolean {
    if (!connection || connection.status !== 'verified') return false;
    if (!connection.destinationId || connection.destinationId.trim().length === 0) return false;
    if (connection.expiresAt !== undefined && connection.expiresAt <= now) return false;
    return true;
}

/**
 * Private connections require verified status, a non-empty destinationId,
 * recorded student confirmation (`confirmedByStudentAt`), and non-expiry.
 */
export function isPrivateConnectionUsable(
    connection: StudentPrivateConnection | undefined,
    now: number,
): boolean {
    if (!connection || connection.status !== 'verified') return false;
    if (!connection.destinationId || connection.destinationId.trim().length === 0) return false;
    if (
        typeof connection.confirmedByStudentAt !== 'number' ||
        !Number.isFinite(connection.confirmedByStudentAt) ||
        connection.confirmedByStudentAt <= 0
    ) {
        return false;
    }
    if (connection.expiresAt !== undefined && connection.expiresAt <= now) return false;
    return true;
}

export function isConnectionExpired(
    connection: Pick<GroupConnection | StudentPrivateConnection, 'status' | 'expiresAt'> | undefined,
    now: number,
): boolean {
    if (!connection) return false;
    if (connection.status === 'expired') return true;
    return (
        connection.status === 'verified' &&
        connection.expiresAt !== undefined &&
        connection.expiresAt <= now
    );
}

export function isStudentMuted(
    preferences: StudentNotificationPreferences | undefined,
    now: number,
): boolean {
    return Boolean(preferences?.mutedUntil !== undefined && preferences.mutedUntil > now);
}

export function hasUsableVerifiedEmail(student: StudentRecipientProfile, now: number): boolean {
    const email = student.verifiedEmail?.trim();
    if (!email) return false;
    if (student.preferences?.emailOptOut) return false;
    if (isStudentMuted(student.preferences, now)) return false;
    return true;
}
