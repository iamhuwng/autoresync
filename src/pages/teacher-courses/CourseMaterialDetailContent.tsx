import React from 'react';
import { Link } from 'react-router-dom';
import { IconEdit, IconExternalLink, IconPlayerPlay, IconTag } from '@tabler/icons-react';
import { buildRoute } from '../../constants/routes';
import type { TeacherRouteStateCarrier } from '../../components/teacher-ui';
import type { ResolvedCourseMaterialDetail } from './courseMaterialResolver';
import { formatCourseVietnamDate } from './coursePresentation';

export interface CourseMaterialDetailContentProps {
    readonly detail: ResolvedCourseMaterialDetail;
}

interface MetaEntry {
    readonly label: string;
    readonly value: string;
}

export const CourseMaterialDetailContent: React.FC<CourseMaterialDetailContentProps> = ({ detail }) => {
    const metaEntries: MetaEntry[] = [];

    if (detail.type) {
        metaEntries.push({ label: 'Type', value: detail.type });
    }
    if (detail.skill) {
        metaEntries.push({ label: 'Skill', value: detail.skill });
    }
    if (typeof detail.duration === 'number' && detail.duration > 0) {
        metaEntries.push({ label: 'Duration', value: `${detail.duration} minutes` });
    }
    if (detail.difficulty) {
        metaEntries.push({ label: 'Difficulty', value: detail.difficulty });
    }
    if (typeof detail.taskCount === 'number' && detail.taskCount > 0) {
        metaEntries.push({ label: 'Tasks', value: String(detail.taskCount) });
    } else if (typeof detail.questionCount === 'number' && detail.questionCount > 0) {
        metaEntries.push({ label: 'Questions', value: String(detail.questionCount) });
    }
    if (typeof detail.passageCount === 'number' && detail.passageCount > 0) {
        metaEntries.push({ label: 'Passages', value: String(detail.passageCount) });
    }
    if (typeof detail.sectionCount === 'number' && detail.sectionCount > 0) {
        metaEntries.push({ label: 'Sections', value: String(detail.sectionCount) });
    }
    if (typeof detail.partCount === 'number' && detail.partCount > 0) {
        metaEntries.push({ label: 'Parts', value: String(detail.partCount) });
    }
    if (detail.targetBand) {
        metaEntries.push({ label: 'Target Band', value: `Band: ${detail.targetBand}` });
    }
    if (detail.estimatedScore) {
        metaEntries.push({ label: 'Est. Score', value: `Score: ${detail.estimatedScore}` });
    }
    metaEntries.push({ label: 'Used in Courses', value: String(detail.usageCount) });
    if (typeof detail.createdAt === 'number' && Number.isFinite(detail.createdAt)) {
        metaEntries.push({ label: 'Created', value: formatCourseVietnamDate(detail.createdAt) });
    }
    if (typeof detail.attempts === 'number' && detail.attempts > 0) {
        metaEntries.push({ label: 'Attempts', value: String(detail.attempts) });
        if (typeof detail.averageScore === 'number' && Number.isFinite(detail.averageScore)) {
            metaEntries.push({ label: 'Avg. Score', value: `${Math.round(detail.averageScore)}%` });
        }
    }

    return (
        <div className="tco-material-detail">
            <div className="tco-material-detail__pills">
                {typeof detail.isComplete === 'boolean' && (
                    <span className={`tco-pill ${detail.isComplete ? 'is-active' : 'is-warm'}`}>
                        {detail.isComplete ? 'Ready' : 'Draft'}
                    </span>
                )}
                {typeof detail.isPublic === 'boolean' && (
                    <span className={`tco-pill ${detail.isPublic ? 'is-active' : 'is-neutral'}`}>
                        {detail.isPublic ? 'Public' : 'Private'}
                    </span>
                )}
                {detail.type && <span className="tco-pill is-neutral">{detail.type}</span>}
                {detail.skill && <span className="tco-pill is-neutral">{detail.skill}</span>}
                {detail.engine && <span className="tco-pill is-active">{detail.engine}</span>}
                {detail.gradeLevel && (
                    <span className="tco-pill is-neutral">Grade {detail.gradeLevel}</span>
                )}
                {detail.examType && <span className="tco-pill is-neutral">{detail.examType}</span>}
            </div>

            {detail.description ? (
                <p className="tco-material-detail__desc">{detail.description}</p>
            ) : (
                <p className="tco-material-detail__desc is-muted">No description provided.</p>
            )}

            {metaEntries.length > 0 && (
                <dl className="tco-material-meta-grid">
                    {metaEntries.map((entry) => (
                        <div key={entry.label} className="tco-material-meta-item">
                            <dt>{entry.label}</dt>
                            <dd>{entry.value}</dd>
                        </div>
                    ))}
                </dl>
            )}

            {detail.tags && detail.tags.length > 0 && (
                <div className="tco-material-tags">
                    <span className="tco-material-tags__label">Tags</span>
                    <div className="tco-material-tags__list">
                        {detail.tags.map((tag, index) => (
                            <span key={`${tag}-${index}`} className="tco-pill is-neutral">
                                <IconTag size={11} stroke={1.8} aria-hidden="true" />
                                {tag}
                            </span>
                        ))}
                    </div>
                </div>
            )}

            {!detail.supportsLiveSession && (
                <p className="tco-material-note">
                    Live sessions are not available for individual Listening Parts. Use this part inside course practice or assemble a full test in Listening Studio.
                </p>
            )}
        </div>
    );
};

export interface CourseMaterialActionsProps {
    readonly detail: ResolvedCourseMaterialDetail;
    readonly canEdit: boolean;
    readonly onStartSession: () => void;
    readonly onEditMaterial: () => void;
    readonly showFullPageLink?: boolean;
    readonly fullPageState?: TeacherRouteStateCarrier & {
        readonly courseId?: string;
        readonly moduleId?: string;
    };
}

export const CourseMaterialActions: React.FC<CourseMaterialActionsProps> = ({
    detail,
    canEdit,
    onStartSession,
    onEditMaterial,
    showFullPageLink = false,
    fullPageState,
}) => {
    return (
        <div className="tco-inspector-footer">
            <div className="tco-inspector-footer__actions">
                <div className="tco-btn-group">
                    {detail.supportsLiveSession && (
                        <button
                            type="button"
                            className="tco-btn is-primary"
                            onClick={onStartSession}
                        >
                            <IconPlayerPlay size={14} stroke={1.9} aria-hidden="true" />
                            <span>Start Session</span>
                        </button>
                    )}
                    {canEdit && (
                        <button
                            type="button"
                            className="tco-btn"
                            onClick={onEditMaterial}
                        >
                            <IconEdit size={14} stroke={1.8} aria-hidden="true" />
                            <span>Edit Material</span>
                        </button>
                    )}
                </div>

                {showFullPageLink && (
                    <Link
                        to={buildRoute('MATERIAL_PROFILE', { materialId: detail.id })}
                        state={fullPageState}
                        className="tco-link-btn"
                    >
                        <span>Open full page</span>
                        <IconExternalLink size={13} stroke={1.8} aria-hidden="true" />
                    </Link>
                )}
            </div>
        </div>
    );
};
