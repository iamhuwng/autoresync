import type { ClassStatus, TestAssignmentStatus } from '../../types/class.types';
import type { HomeworkStatus } from '../../types/homework.types';

const VN_TIME_ZONE = 'Asia/Ho_Chi_Minh';

export function formatVietnamDate(value?: number | string | null): string {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return new Intl.DateTimeFormat('en-GB', {
        timeZone: VN_TIME_ZONE,
        day: '2-digit',
        month: 'short',
        year: 'numeric',
    }).format(date);
}

export function formatVietnamDateTime(value?: number | string | null): string {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return new Intl.DateTimeFormat('en-GB', {
        timeZone: VN_TIME_ZONE,
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    }).format(date);
}

export function classStatusLabel(status: ClassStatus): string {
    switch (status) {
        case 'active':
            return 'Active';
        case 'paused':
            return 'Paused';
        case 'archived':
            return 'Archived';
        case 'deleted':
            return 'Deleted';
        default:
            return 'Active';
    }
}

export function classStatusTone(status: ClassStatus): string {
    switch (status) {
        case 'paused':
            return 'is-paused';
        case 'archived':
            return 'is-archived';
        default:
            return 'is-active';
    }
}

export function classInitials(name?: string | null): string {
    const parts = (name || '')
        .trim()
        .split(/\s+/)
        .map((part) => part.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
        .filter(Boolean);
    if (parts.length === 0) return 'CL';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase() || 'CL';
}

export function homeworkStatusLabel(status: HomeworkStatus): string {
    switch (status) {
        case 'active':
            return 'Active';
        case 'scheduled':
            return 'Scheduled';
        case 'past_due':
            return 'Past due';
        case 'closed':
            return 'Closed';
        case 'draft':
            return 'Draft';
        default:
            return status;
    }
}

export function homeworkStatusTone(status: HomeworkStatus): string {
    switch (status) {
        case 'active':
            return 'is-active';
        case 'past_due':
            return 'is-warm';
        case 'scheduled':
            return 'is-scheduled';
        default:
            return 'is-muted';
    }
}

export function assignmentStatusLabel(status: TestAssignmentStatus): string {
    switch (status) {
        case 'scheduled':
            return 'Scheduled';
        case 'available':
            return 'Available';
        case 'in_progress':
            return 'In progress';
        case 'completed':
            return 'Completed';
        case 'graded':
            return 'Graded';
        default:
            return status;
    }
}

export function assignmentStatusTone(status: TestAssignmentStatus): string {
    switch (status) {
        case 'available':
        case 'in_progress':
            return 'is-active';
        case 'scheduled':
            return 'is-warm';
        default:
            return 'is-muted';
    }
}

export function isTimestampExpired(expiresAt?: number | null, now = Date.now()): boolean {
    return typeof expiresAt === 'number' && Number.isFinite(expiresAt) && expiresAt > 0 && expiresAt < now;
}
