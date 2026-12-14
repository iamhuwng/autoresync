import type { CourseVisibility } from '../../types/course.types';

export function courseInitials(name?: string): string {
  const words = (name || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '—';
  return words
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() || '')
    .join('');
}

export function formatCourseVietnamDate(timestamp?: number | null): string {
  if (timestamp == null || !Number.isFinite(timestamp)) return '—';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function formatCourseDuration(duration?: { value?: number; unit?: string }): string {
  const value = duration?.value;
  if (value == null || !Number.isFinite(value) || value <= 0) return '—';
  const unit = duration?.unit?.trim().toLowerCase();
  if (!unit || !/^(day|month|year)s?$/.test(unit)) return '—';
  const normalized = unit.endsWith('s') ? unit : `${unit}s`;
  return `${value} ${value === 1 ? normalized.slice(0, -1) : normalized}`;
}

export function courseVisibilityLabel(visibility?: CourseVisibility): string {
  return visibility === 'public' ? 'Public' : visibility === 'protected' ? 'Protected' : 'Private';
}

export function courseVisibilityTone(
  visibility?: CourseVisibility,
): 'is-neutral' | 'is-warm' | 'is-active' {
  return visibility === 'public' ? 'is-active' : visibility === 'protected' ? 'is-warm' : 'is-neutral';
}

export function getDaysUntilHardDelete(hardDeleteAt?: number | null, nowMs = Date.now()): number | null {
  if (hardDeleteAt == null || !Number.isFinite(hardDeleteAt)) return null;
  return Math.max(0, Math.ceil((hardDeleteAt - nowMs) / 86_400_000));
}
