import React from 'react';
import {
    IconArrowDownRight,
    IconArrowRight,
    IconArrowUpRight,
    IconClipboardCheck,
    IconLayersIntersect,
    IconTargetArrow,
    IconTrendingUp,
} from '@tabler/icons-react';
import type { AssessmentFormat, SkillSummary, TeacherSnapshot } from './studentHistoryAnalytics';

export interface StudentSnapshotStripProps {
    snapshot: TeacherSnapshot;
    needsGradingOnly: boolean;
    needsGradingCount: number;
    onOpenProgression: (initialFormat?: AssessmentFormat) => void;
    onOpenSkillFocus: (skill: string) => void;
    onToggleNeedsGrading: () => void;
}

export const StudentSnapshotStrip: React.FC<StudentSnapshotStripProps> = ({
    snapshot,
    needsGradingOnly,
    needsGradingCount,
    onOpenProgression,
    onOpenSkillFocus,
    onToggleNeedsGrading,
}) => {
    const focusSkill = snapshot.weakestSkill ?? snapshot.strongestSkill;
    const { standardTests: standard, mixedMaterials: mixed } = snapshot;

    const standardValue = standard.count === 0
        ? 'No standard tests'
        : standard.avgBand !== null
            ? `Band ${standard.avgBand}`
            : standard.avgThcsScore !== null
                ? `${standard.avgThcsScore}/10`
                : standard.avgPercentage !== null
                    ? `${standard.avgPercentage}%`
                    : '—';
    const momentumBadge = standard.count >= 2 ? formatMomentumBadge(standard) : null;
    const standardNote = standard.count === 0
        ? 'Official full tests appear here'
        : [
            `${standard.count} ${standard.count === 1 ? 'test' : 'tests'}`,
            standard.avgPercentage !== null && (standard.hasMeaningfulBand || standard.avgThcsScore !== null)
                ? `${standard.avgPercentage}% avg`
                : null,
            standard.count >= 2 ? standard.momentumWindowLabel : null,
        ].filter(Boolean).join(' · ');

    const mixedValue = mixed.count === 0
        ? '—'
        : snapshot.program === 'thcs' && mixed.avgThcsScore !== null
            ? `${mixed.avgThcsScore}/10`
            : mixed.avgPercentage !== null
                ? `${mixed.avgPercentage}%`
                : mixed.avgThcsScore !== null
                    ? `${mixed.avgThcsScore}/10`
                    : '—';
    const mixedRangeLabel = mixed.minPercentage !== null && mixed.maxPercentage !== null
        ? mixed.minPercentage === mixed.maxPercentage
            ? `${mixed.minPercentage}%`
            : `${mixed.minPercentage}%–${mixed.maxPercentage}% range`
        : null;
    const mixedNote = mixed.count === 0
        ? 'No mixed materials yet'
        : [
            `${mixed.count} ${mixed.count === 1 ? 'material' : 'materials'}`,
            mixedRangeLabel,
        ].filter(Boolean).join(' · ');

    const skillFocusValue = focusSkill
        ? `${focusSkill.label} · ${skillLevel(focusSkill)}`
        : '—';
    const skillFocusNote = !focusSkill
        ? 'No skill breakdown yet'
        : snapshot.weakestSkill && snapshot.strongestSkill
            ? `Strongest: ${snapshot.strongestSkill.label} (${skillLevel(snapshot.strongestSkill)})`
            : `${focusSkill.count} ${focusSkill.count === 1 ? 'attempt' : 'attempts'} · View breakdown`;

    const activityValue = needsGradingCount > 0
        ? `${needsGradingCount} to grade`
        : snapshot.visibleCount > 0
            ? `${snapshot.visibleCount} ${snapshot.visibleCount === 1 ? 'submission' : 'submissions'}`
            : 'No grading due';

    const activityParts: string[] = [];
    if (snapshot.lastSubmittedLabel) {
        activityParts.push(`Last: ${snapshot.lastSubmittedLabel}`);
    }
    if (snapshot.soloPracticeCount > 0) {
        activityParts.push(`${snapshot.soloPracticeCount} solo`);
    }
    if (needsGradingCount > 0) {
        activityParts.push(needsGradingOnly ? 'Filter active' : 'Click to triage');
    }
    const activityNote = activityParts.join(' · ') || 'No submissions yet';

    return (
        <section className="teacher-history-snapshot" aria-label="Student learning snapshot">
            <button
                type="button"
                className="teacher-history-snapshot__card teacher-history-snapshot__card--interactive"
                onClick={() => onOpenProgression('standard-test')}
                data-testid="teacher-history-momentum"
            >
                <span className="teacher-history-snapshot__header">
                    <span className="teacher-history-snapshot__label">
                        <IconTrendingUp size={14} stroke={1.9} aria-hidden="true" />
                        <span>Standard Tests</span>
                    </span>
                    {momentumBadge && (
                        <span className={`teacher-history-snapshot__pill is-${standard.momentumDirection}`}>
                            {standard.momentumDirection === 'improving' && <IconArrowUpRight size={13} aria-hidden="true" />}
                            {standard.momentumDirection === 'declining' && <IconArrowDownRight size={13} aria-hidden="true" />}
                            {standard.momentumDirection === 'steady' && <IconArrowRight size={13} aria-hidden="true" />}
                            <span>{momentumBadge}</span>
                        </span>
                    )}
                </span>
                <strong className="teacher-history-snapshot__value">{standardValue}</strong>
                <span className="teacher-history-snapshot__note">{standardNote}</span>
            </button>

            <button
                type="button"
                className="teacher-history-snapshot__card teacher-history-snapshot__card--interactive"
                onClick={() => onOpenProgression('mixed-material')}
                data-testid="teacher-history-mixed"
            >
                <span className="teacher-history-snapshot__header">
                    <span className="teacher-history-snapshot__label">
                        <IconLayersIntersect size={14} stroke={1.9} aria-hidden="true" />
                        <span>Mixed Materials</span>
                    </span>
                </span>
                <strong className="teacher-history-snapshot__value">{mixedValue}</strong>
                <span className="teacher-history-snapshot__note">{mixedNote}</span>
            </button>

            <button
                type="button"
                className="teacher-history-snapshot__card teacher-history-snapshot__card--interactive"
                disabled={!focusSkill}
                onClick={() => focusSkill && onOpenSkillFocus(focusSkill.skill)}
                data-testid="teacher-history-skill-focus"
            >
                <span className="teacher-history-snapshot__header">
                    <span className="teacher-history-snapshot__label">
                        <IconTargetArrow size={14} stroke={1.9} aria-hidden="true" />
                        <span>{snapshot.weakestSkill ? 'Skill Focus' : 'Primary Skill'}</span>
                    </span>
                </span>
                <strong className="teacher-history-snapshot__value">{skillFocusValue}</strong>
                <span className="teacher-history-snapshot__note">{skillFocusNote}</span>
            </button>

            {needsGradingCount > 0 ? (
                <button
                    type="button"
                    className={`teacher-history-snapshot__card teacher-history-snapshot__card--interactive${needsGradingOnly ? ' is-selected' : ''}`}
                    aria-pressed={needsGradingOnly}
                    onClick={onToggleNeedsGrading}
                    data-testid="teacher-history-activity"
                >
                    <span className="teacher-history-snapshot__header">
                        <span className="teacher-history-snapshot__label">
                            <IconClipboardCheck size={14} stroke={1.9} aria-hidden="true" />
                            <span>Activity &amp; Grading</span>
                        </span>
                        <span className="teacher-history-snapshot__pill is-attention">
                            {needsGradingOnly ? 'Show all' : 'Filter'}
                        </span>
                    </span>
                    <strong className="teacher-history-snapshot__value">{activityValue}</strong>
                    <span className="teacher-history-snapshot__note">{activityNote}</span>
                </button>
            ) : (
                <article
                    className="teacher-history-snapshot__card"
                    data-testid="teacher-history-activity"
                >
                    <span className="teacher-history-snapshot__header">
                        <span className="teacher-history-snapshot__label">
                            <IconClipboardCheck size={14} stroke={1.9} aria-hidden="true" />
                            <span>Activity &amp; Grading</span>
                        </span>
                    </span>
                    <strong className="teacher-history-snapshot__value">{activityValue}</strong>
                    <span className="teacher-history-snapshot__note">{activityNote}</span>
                </article>
            )}
        </section>
    );
};

function skillLevel(skill: SkillSummary): string {
    return skill.avgBand !== null
        ? `Band ${skill.avgBand}`
        : skill.avgPercentage !== null
            ? `${skill.avgPercentage}%`
            : '—';
}

function formatMomentumBadge(standard: TeacherSnapshot['standardTests']): string | null {
    if (standard.momentumDirection === 'baseline') return null;
    if (standard.momentumDirection === 'steady') return 'Steady';
    if (standard.momentumDeltaPercentage === null && standard.momentumDeltaBand !== null && standard.momentumDeltaBand !== 0) {
        return `${standard.momentumDeltaBand > 0 ? '+' : ''}${standard.momentumDeltaBand} band`;
    }
    if (standard.momentumDeltaPercentage !== null) {
        return `${standard.momentumDeltaPercentage > 0 ? '+' : ''}${standard.momentumDeltaPercentage}%`;
    }
    return null;
}
