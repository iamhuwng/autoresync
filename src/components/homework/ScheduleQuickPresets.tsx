import { useMemo } from 'react';

interface ScheduleQuickPresetsProps {
  readonly baseDate?: Date | null;
  readonly value: Date | null;
  readonly onSelect: (nextDueDate: Date) => void;
  readonly disabled?: boolean;
}

const buildEndOfDay = (anchor: Date, offsetDays: number): Date => {
  const next = new Date(anchor);
  next.setDate(next.getDate() + offsetDays);
  next.setHours(23, 59, 0, 0);
  return next;
};

const buildEndOfWeek = (anchor: Date): Date => {
  const day = anchor.getDay(); // 0 = Sun
  const daysUntilSunday = day === 0 ? 7 : 7 - day;
  return buildEndOfDay(anchor, daysUntilSunday);
};

const dayKey = (d: Date): string => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

export function ScheduleQuickPresets({
  baseDate,
  value,
  onSelect,
  disabled = false,
}: ScheduleQuickPresetsProps) {
  const presets = useMemo(() => {
    const anchor = baseDate && baseDate.getTime() > Date.now() ? baseDate : new Date();
    const candidates = [
      { id: '1d', label: '+1 day', date: buildEndOfDay(anchor, 1) },
      { id: '3d', label: '+3 days', date: buildEndOfDay(anchor, 3) },
      { id: '7d', label: '+1 week', date: buildEndOfDay(anchor, 7) },
      { id: 'eow', label: 'End of week', date: buildEndOfWeek(anchor) },
    ];
    // Deduplicate colliding calendar days (e.g. Thu +3d === Sun, Sat +1d === Sun)
    const seen = new Set<string>();
    return candidates.filter((item) => {
      const key = dayKey(item.date);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [baseDate]);

  const activeDayKey = value ? dayKey(value) : null;

  return (
    <div className="hw-quick-presets" role="group" aria-label="Quick deadline presets">
      <span className="hw-quick-presets__label">Quick due (23:59):</span>
      {presets.map((preset) => {
        const active = activeDayKey === dayKey(preset.date);
        return (
          <button
            key={preset.id}
            type="button"
            disabled={disabled}
            aria-pressed={active}
            title={`Set due date to ${preset.date.toLocaleDateString()} 23:59`}
            className={`hw-quick-chip${active ? ' is-active' : ''}`}
            onClick={() => onSelect(preset.date)}
          >
            {preset.label}
          </button>
        );
      })}
    </div>
  );
}

export default ScheduleQuickPresets;
