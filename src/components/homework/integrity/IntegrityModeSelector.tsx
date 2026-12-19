import './IntegrityModeSelector.css';

export type HomeworkIntegrityModeValue = 'monitored' | 'open';

export interface IntegrityModeSelectorProps {
  readonly value: HomeworkIntegrityModeValue;
  readonly onChange: (mode: HomeworkIntegrityModeValue) => void;
  readonly disabled?: boolean;
}

/**
 * Clean 2-mode Teacher Homework integrity selector (`Monitored` default vs `Open`).
 * Replaces complex punitive anti-cheat matrices for Homework assignments.
 */
export function IntegrityModeSelector({
  value,
  onChange,
  disabled = false,
}: IntegrityModeSelectorProps) {
  return (
    <div className="hw-integrity-mode" role="group" aria-label="Homework integrity mode">
      <button
        type="button"
        className="hw-integrity-mode__option"
        aria-pressed={value === 'monitored'}
        disabled={disabled}
        onClick={() => onChange('monitored')}
      >
        <span className="hw-integrity-mode__title">Monitored (Default)</span>
        <span className="hw-integrity-mode__desc">
          Blocks external paste, tracks extended exits (≥10s), and records a teacher-only report. Never auto-submits or locks retakes.
        </span>
      </button>
      <button
        type="button"
        className="hw-integrity-mode__option"
        aria-pressed={value === 'open'}
        disabled={disabled}
        onClick={() => onChange('open')}
      >
        <span className="hw-integrity-mode__title">Open Homework</span>
        <span className="hw-integrity-mode__desc">
          Zero paste or right-click blocking and no exit monitoring. Best for open-book practice and drafting.
        </span>
      </button>
    </div>
  );
}
