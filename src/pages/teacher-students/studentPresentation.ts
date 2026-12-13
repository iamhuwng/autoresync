import type { UserProfile } from '../../services/userService';

export type TeacherStudentsTab = 'students' | 'requests';
export type StudentStatusFilter = 'active' | 'done' | 'all';
export type StudentGroupingMode = 'all' | 'class';
export type StudentLayoutMode = 'list' | 'cards';

const AVATAR_TONES = ['sage', 'peach', 'blue', 'lilac'] as const;
export type AvatarTone = (typeof AVATAR_TONES)[number];

export function getStudentDisplayName(student: Pick<UserProfile, 'displayName' | 'email' | 'uid'>): string {
    return student.displayName?.trim() || student.email?.trim() || student.uid;
}

export function getStudentInitials(name?: string | null, email?: string | null): string {
    const source = (name || '').trim() || (email || '').trim();
    if (!source) return 'ST';
    const parts = source.split(/[\s@._-]+/).filter(Boolean);
    if (parts.length >= 2) {
        return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return source.slice(0, 2).toUpperCase();
}

export function getAvatarTone(seed: string): AvatarTone {
    let hash = 0;
    for (let i = 0; i < seed.length; i += 1) {
        hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
    }
    return AVATAR_TONES[hash % AVATAR_TONES.length];
}

export function formatShortDate(timestamp?: number | null): string {
    if (!timestamp) return 'Recently';
    try {
        return new Date(timestamp).toLocaleDateString(undefined, {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
        });
    } catch {
        return 'Recently';
    }
}

export function formatResultSkill(skill?: string | null): string {
    if (!skill) return 'Practice';
    return skill.replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());
}
