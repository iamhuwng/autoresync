import { IconAlertTriangle, IconFlag, IconShieldCheck } from '@tabler/icons-react';
import type { IntegrityLevel } from '../../../../shared/integrity/assessmentIntegrity.types';
import './IntegrityLevelChip.css';

export interface IntegrityLevelChipProps {
  readonly level: IntegrityLevel;
  readonly studentName: string;
  readonly accommodated?: boolean;
  readonly onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
}

/**
 * Compact clickable Warm-Matte indicator chip for Teacher Homework rows.
 * Always pairs an icon + explicit text label (`Clear` / `Notice` / `High`) — never color-only.
 */
export function IntegrityLevelChip({
  level,
  studentName,
  accommodated = false,
  onClick,
}: IntegrityLevelChipProps) {
  const tone = level === 'High' ? 'high' : level === 'Notice' ? 'notice' : 'clear';
  const Icon = level === 'High' ? IconFlag : level === 'Notice' ? IconAlertTriangle : IconShieldCheck;

  return (
    <button
      type="button"
      className={`hw-integrity-v2-chip hw-integrity-v2-chip--${tone}`}
      aria-label={`Open integrity report for ${studentName}: ${level}${accommodated ? ' (Accommodated)' : ''}`}
      onClick={onClick}
    >
      <Icon size={14} stroke={1.9} aria-hidden="true" />
      <span>{level}</span>
      {accommodated ? <span className="hw-integrity-v2-chip__meta">· Acc.</span> : null}
    </button>
  );
}
