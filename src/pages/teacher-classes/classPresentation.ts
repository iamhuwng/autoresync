import type { ClassStatus, ClassTerm, TestAssignmentStatus } from '../../types/class.types';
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

export function formatVietnamDateKey(dateKey?: string | null): string {
    if (!dateKey) return '—';
    const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(dateKey);
    if (!match) return '—';
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    if (Number.isNaN(date.getTime())) return '—';
    return new Intl.DateTimeFormat('en-GB', {
        timeZone: 'UTC',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
    }).format(date);
}

export function formatClassTermRange(term?: ClassTerm | null): string | null {
    if (!term?.startDate || !term?.endDate) return null;
    return `${formatVietnamDateKey(term.startDate)} – ${formatVietnamDateKey(term.endDate)}`;
}

export function classStatusLabel(status: ClassStatus): string {
    switch (status) {
        case 'active':
            return 'Active';
        case 'paused':
            return 'Paused';
        case 'completed':
            return 'Completed';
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
        case 'completed':
            return 'is-completed';
        case 'archived':
            return 'is-archived';
        default:
            return 'is-active';
    }
}

const AVATAR_TONES = ['sage', 'peach', 'blue', 'lilac'] as const;
export type RosterAvatarTone = (typeof AVATAR_TONES)[number];

const SPINE_TONES = ['sage', 'ochre', 'slate', 'moss'] as const;
export type ClassSpineTone = (typeof SPINE_TONES)[number];

export function classSpineTone(seed?: string | null): ClassSpineTone {
    const value = (seed || '').trim();
    if (!value) return 'sage';
    let hash = 0;
    for (let i = 0; i < value.length; i += 1) {
        hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
    }
    return SPINE_TONES[hash % SPINE_TONES.length];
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

export function studentRosterInitials(name?: string | null, email?: string | null): string {
    const cleanedName = (name || '').trim();
    if (cleanedName) {
        const parts = cleanedName
            .split(/\s+/)
            .map((part) => part.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
            .filter(Boolean);
        if (parts.length >= 2) {
            return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase() || 'ST';
        }
        if (parts.length === 1) {
            return parts[0].slice(0, 2).toUpperCase();
        }
    }

    const cleanedEmail = (email || '').trim();
    if (cleanedEmail) {
        const local = cleanedEmail.split('@')[0] || cleanedEmail;
        const parts = local.split(/[._-]+/).filter(Boolean);
        if (parts.length >= 2) {
            return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase() || 'ST';
        }
        return local.slice(0, 2).toUpperCase();
    }

    return 'ST';
}

export function studentAvatarTone(seed?: string | null): RosterAvatarTone {
    const value = (seed || '').trim();
    if (!value) return 'sage';
    let hash = 0;
    for (let i = 0; i < value.length; i += 1) {
        hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
    }
    return AVATAR_TONES[hash % AVATAR_TONES.length];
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
