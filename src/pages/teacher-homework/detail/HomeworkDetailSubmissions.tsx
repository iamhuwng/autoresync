import { useMemo, useState } from 'react';
import {
    IconAlertTriangle,
    IconFlag,
    IconNote,
    IconSearch,
    IconShieldCheck,
    IconX,
} from '@tabler/icons-react';
import type { HomeworkSubmissionTableRow } from '../../../components/homework/HomeworkSubmissionTable';
import { IntegrityLevelChip } from '../../../components/homework/integrity/IntegrityLevelChip';
import {
    adaptLegacyIntegrityToV2,
    type HomeworkIntegrityReportDoc,
} from '../../../services/homeworkIntegrityTeacherService';
import type { HomeworkIntegrity } from '../../../types/integrity.types';
import { computeRiskLevel } from '../../../utils/integrityUtils';

function normalizeForSearch(text: string): string {
    return text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .toLowerCase()
        .trim();
}

function formatSubmittedAt(value?: number): string {
    if (!value) {
        return '—';
    }
    const diff = Date.now() - value;
    const seconds = Math.max(Math.floor(diff / 1000), 0);
    if (seconds < 60) return `${seconds}s ago`;
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days}d ago`;
    return new Date(value).toLocaleDateString('en-US', {
        timeZone: 'Asia/Ho_Chi_Minh',
        month: 'short',
        day: 'numeric',
    });
}

function formatShortDate(value: number): string {
    return new Date(value).toLocaleDateString('en-US', {
        timeZone: 'Asia/Ho_Chi_Minh',
        month: 'short',
        day: 'numeric',
    });
}

const STATUS_LABELS: Record<HomeworkSubmissionTableRow['status'], string> = {
    not_started: 'Not started',
    in_progress: 'In progress',
    submitted: 'Submitted',
    graded: 'Graded',
};

const STATUS_TONES: Record<HomeworkSubmissionTableRow['status'], string> = {
    not_started: 'is-muted',
    in_progress: 'is-warm',
    submitted: 'is-sage',
    graded: 'is-sage',
};

export interface HomeworkDetailSubmissionsProps {
    rows: HomeworkSubmissionTableRow[];
    inspectedStudentId: string | null;
    integrityMode?: 'open' | 'monitored';
    onInspectStudent: (row: HomeworkSubmissionTableRow) => void;
    onViewResult?: (row: HomeworkSubmissionTableRow) => void;
    onIntegrityClick: (report: HomeworkIntegrity, studentName: string) => void;
    onIntegrityReportV2Click?: (report: HomeworkIntegrityReportDoc, studentName: string) => void;
}

export function HomeworkDetailSubmissions({
    rows,
    inspectedStudentId,
    integrityMode = 'monitored',
    onInspectStudent,
    onViewResult,
    onIntegrityClick,
    onIntegrityReportV2Click,
}: HomeworkDetailSubmissionsProps) {
    const [searchQuery, setSearchQuery] = useState('');

    const filteredRows = useMemo(() => {
        const normalizedQuery = normalizeForSearch(searchQuery);
        if (!normalizedQuery) {
            return rows;
        }
        return rows.filter((row) => {
            const nameMatch = normalizeForSearch(row.studentName).includes(normalizedQuery);
            const emailMatch = row.studentEmail
                ? normalizeForSearch(row.studentEmail).includes(normalizedQuery)
                : false;
            return nameMatch || emailMatch;
        });
    }, [rows, searchQuery]);

    const regularRows = useMemo(
        () => filteredRows.filter((row) => !row.isExempted),
        [filteredRows],
    );

    const exemptedRows = useMemo(
        () => filteredRows.filter((row) => row.isExempted),
        [filteredRows],
    );

    const renderRow = (row: HomeworkSubmissionTableRow) => {
        const isSelected = inspectedStudentId === row.studentId;
        const integrity = row.integrityData;
        const v2Report = row.integrityReportV2
            ?? (integrity ? adaptLegacyIntegrityToV2(integrity, { studentId: row.studentId }) : null);
        const showV2Chip = integrityMode !== 'open' && Boolean(v2Report) && Boolean(onIntegrityReportV2Click);
        const riskLevel = integrity
            ? (integrity.riskLevel ?? computeRiskLevel(integrity.violationCount, Boolean(integrity.forceSubmitted)))
            : null;
        const violationCount = integrity?.violationCount ?? 0;
        const integrityTitle = `${violationCount} integrity violation${violationCount !== 1 ? 's' : ''}`;
        const attemptSummary = row.attemptNumber > 0
            ? `Attempt ${row.attemptNumber}${row.maxAttempts ? ` / ${row.maxAttempts}` : ''}`
            : 'No attempts yet';

        return (
            <tr
                key={row.studentId}
                className={`hw-ledger__row${isSelected ? ' is-selected' : ''}${row.isExempted ? ' is-exempted' : ''}`}
                onClick={() => onInspectStudent(row)}
            >
                <td className="hw-ledger__cell hw-ledger__cell--student" data-label="Student">
                    <div className="hw-ledger__student-main">
                        <span className="hw-ledger__student-name">{row.studentName}</span>
                        {row.note ? (
                            <span className="hw-ledger__note-indicator" title={row.note} aria-label="Has teacher note">
                                <IconNote size={13} stroke={1.8} aria-hidden="true" />
                            </span>
                        ) : null}
                    </div>
                    <div className="hw-ledger__student-sub hw-tnum">
                        <span>{attemptSummary}</span>
                        {row.studentEmail ? (
                            <>
                                <span aria-hidden="true">·</span>
                                <span className="hw-ledger__email">{row.studentEmail}</span>
                            </>
                        ) : null}
                    </div>
                </td>

                <td className="hw-ledger__cell" data-label="Status">
                    <div className="hw-ledger__status-group">
                        {row.isExempted ? (
                            <span className="hw-detail-pill hw-detail-pill--muted">Exempted</span>
                        ) : (
                            <span className={`hw-detail-pill hw-detail-pill--${(STATUS_TONES[row.status] ?? 'is-muted').replace('is-', '')}`}>
                                {STATUS_LABELS[row.status] ?? String(row.status).replace(/_/g, ' ')}
                            </span>
                        )}
                        {row.extendedDueDate ? (
                            <span className="hw-detail-pill hw-detail-pill--warm hw-tnum">
                                Extended {formatShortDate(row.extendedDueDate)}
                            </span>
                        ) : null}
                    </div>
                </td>

                <td className="hw-ledger__cell hw-tnum" data-label="Score">
                    <div className="hw-ledger__score-cell">
                        <span className="hw-ledger__score-val">
                            {row.score !== null ? `${row.score}%` : '—'}
                        </span>
                        {showV2Chip && v2Report ? (
                            <IntegrityLevelChip
                                level={v2Report.summary.level}
                                studentName={row.studentName}
                                accommodated={v2Report.policy.accommodated}
                                onClick={(event) => {
                                    event.stopPropagation();
                                    onIntegrityReportV2Click?.(v2Report, row.studentName);
                                }}
                            />
                        ) : !onIntegrityReportV2Click && integrity && riskLevel ? (
                            <button
                                type="button"
                                className={`hw-integrity-chip hw-integrity-chip--${riskLevel}`}
                                title={integrityTitle}
                                aria-label={`${row.studentName}: ${integrityTitle}`}
                                onClick={(event) => {
                                    event.stopPropagation();
                                    onIntegrityClick(integrity, row.studentName);
                                }}
                            >
                                {riskLevel === 'high' ? (
                                    <IconFlag size={13} stroke={1.9} aria-hidden="true" />
                                ) : riskLevel === 'medium' ? (
                                    <IconAlertTriangle size={13} stroke={1.9} aria-hidden="true" />
                                ) : (
                                    <IconShieldCheck size={13} stroke={1.9} aria-hidden="true" />
                                )}
                                {violationCount > 0 ? <span>{violationCount}</span> : null}
                            </button>
                        ) : null}
                    </div>
                </td>

                <td className="hw-ledger__cell hw-tnum" data-label="Submitted">
                    <div className="hw-ledger__submitted-cell">
                        <span>{formatSubmittedAt(row.submittedAt)}</span>
                        {row.isLate ? (
                            <span className="hw-detail-pill hw-detail-pill--red">Late</span>
                        ) : null}
                    </div>
                </td>

                <td className="hw-ledger__cell hw-ledger__cell--action" data-label="Action">
                    <div className="hw-ledger__row-actions">
                        {row.resultId && onViewResult ? (
                            <button
                                type="button"
                                className="hw-detail-btn hw-detail-btn--primary hw-detail-btn--sm"
                                aria-label={`Review ${row.studentName}'s submission`}
                                onClick={(event) => {
                                    event.stopPropagation();
                                    onViewResult(row);
                                }}
                            >
                                Review
                            </button>
                        ) : null}
                        <button
                            type="button"
                            className="hw-detail-btn hw-detail-btn--sm"
                            aria-label={`Inspect ${row.studentName}`}
                            onClick={(event) => {
                                event.stopPropagation();
                                onInspectStudent(row);
                            }}
                        >
                            {row.resultId && onViewResult ? 'Manage' : 'Inspect'}
                        </button>
                    </div>
                </td>
            </tr>
        );
    };

    return (
        <section className="hw-detail-section hw-detail-submissions" aria-labelledby="hw-submissions-heading">
            <div className="hw-detail-submissions__head">
                <div>
                    <h2 id="hw-submissions-heading" className="hw-detail-section__title">
                        Student submissions
                    </h2>
                    <p className="hw-detail-section__note">
                        All currently assigned students are shown below, including students who have not started yet.
                    </p>
                </div>

                <div className="hw-detail-search" role="search">
                    <IconSearch size={15} stroke={1.8} className="hw-detail-search__icon" aria-hidden="true" />
                    <input
                        type="search"
                        value={searchQuery}
                        onChange={(event) => setSearchQuery(event.target.value)}
                        placeholder="Search students…"
                        aria-label="Search students"
                        className="hw-detail-search__input"
                    />
                    {searchQuery ? (
                        <button
                            type="button"
                            className="hw-detail-search__clear"
                            aria-label="Clear student search"
                            onClick={() => setSearchQuery('')}
                        >
                            <IconX size={14} stroke={1.9} aria-hidden="true" />
                        </button>
                    ) : null}
                </div>
            </div>

            {filteredRows.length === 0 ? (
                <div className="hw-ledger__empty" role="status">
                    {rows.length === 0
                        ? 'No students are assigned to this homework yet.'
                        : 'No students match your search.'}
                </div>
            ) : (
                <div className="hw-ledger__wrap">
                    {regularRows.length > 0 ? (
                        <table className="hw-ledger" aria-label="Student submissions">
                            <thead>
                                <tr>
                                    <th scope="col">Student</th>
                                    <th scope="col">Status</th>
                                    <th scope="col">Score / Integrity</th>
                                    <th scope="col">Submitted</th>
                                    <th scope="col" className="hw-ledger__th-action">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {regularRows.map(renderRow)}
                            </tbody>
                        </table>
                    ) : null}

                    {exemptedRows.length > 0 ? (
                        <div className="hw-ledger__exempt-block">
                            <div className="hw-ledger__exempt-header">
                                <h3>Exempted students ({exemptedRows.length})</h3>
                                <span>Excluded from completion rate and reminders</span>
                            </div>
                            <table className="hw-ledger" aria-label="Exempted students">
                                <tbody>
                                    {exemptedRows.map(renderRow)}
                                </tbody>
                            </table>
                        </div>
                    ) : null}
                </div>
            )}
        </section>
    );
}
