import React from 'react';
import {
    IconArchive,
    IconArchiveOff,
    IconCopy,
    IconPlayerPause,
    IconPlayerPlay,
    IconTrash,
} from '@tabler/icons-react';
import { ClassExternalNotificationSettings } from '../../components/notifications/external';
import { externalNotificationClient } from '../../services/externalNotifications';
import { TeacherStateBlock } from '../../components/teacher-ui';
import { getEffectiveClassStatus, type ClassSession } from '../../types/class.types';
import {
    classStatusLabel,
    classStatusTone,
    formatClassTermRange,
    formatVietnamDate,
} from './classPresentation';

export interface ClassSettingsTabProps {
    readonly classData: ClassSession;
    readonly activeStudentCount: number;
    readonly teacherId: string;
    readonly onCopyClassCode: () => void;
    readonly onRequestLifecycleAction: (action: 'pause' | 'resume' | 'archive' | 'restore' | 'delete') => void;
}

export const ClassSettingsTab: React.FC<ClassSettingsTabProps> = ({
    classData,
    activeStudentCount,
    teacherId,
    onCopyClassCode,
    onRequestLifecycleAction,
}) => {
    const externalEnabled = externalNotificationClient.isEnabled() && Boolean(classData.id) && Boolean(teacherId);
    const maxSeats = classData.settings?.maxStudents;
    const effectiveStatus = getEffectiveClassStatus(classData);
    const isPaused = effectiveStatus === 'paused';
    const isCompleted = effectiveStatus === 'completed';
    const isArchived = effectiveStatus === 'archived';
    const allowLateJoin = Boolean(classData.settings?.allowLateJoin);
    const requireEmail = Boolean(classData.settings?.requireEmail);
    const termRange = formatClassTermRange(classData.term);

    const seatRatio = maxSeats && maxSeats > 0 ? Math.min(100, Math.round((activeStudentCount / maxSeats) * 100)) : null;
    const capacityTone =
        seatRatio === null
            ? 'is-normal'
            : seatRatio >= 100
                ? 'is-full'
                : seatRatio >= 85
                    ? 'is-near-full'
                    : 'is-normal';

    return (
        <div className="tc-settings-stack">
            <section className="tc-settings-section" aria-label="Class access and capacity">
                <header className="tc-settings-section__head">
                    <h2 className="tc-settings-section__title">Class Access &amp; Capacity</h2>
                </header>

                <dl className="tc-spec-strip">
                    <div className="tc-spec-cell">
                        <dt>Class Code</dt>
                        <dd>
                            <button
                                type="button"
                                className="tc-code-btn tc-code-btn--spec"
                                onClick={onCopyClassCode}
                                aria-label={`Copy class code ${classData.classCode}`}
                            >
                                <code>{classData.classCode}</code>
                                <IconCopy size={13} stroke={1.8} aria-hidden="true" />
                                <span className="tc-code-btn__hint">Copy</span>
                            </button>
                        </dd>
                    </div>

                    <div className="tc-spec-cell">
                        <dt>Status</dt>
                        <dd>
                            <span className={`tc-badge tc-badge--dot ${classStatusTone(effectiveStatus)}`}>
                                <span className="tc-badge__dot" aria-hidden="true" />
                                <span>{classStatusLabel(effectiveStatus)}</span>
                            </span>
                        </dd>
                    </div>

                    <div className="tc-spec-cell">
                        <dt>Capacity</dt>
                        <dd className="tc-capacity-cell">
                            <span className="tc-tabular">
                                {maxSeats
                                    ? `${activeStudentCount} / ${maxSeats} seats`
                                    : `${activeStudentCount} ${activeStudentCount === 1 ? 'student' : 'students'}`}
                            </span>
                            {seatRatio !== null && (
                                <span
                                    className={`tc-capacity-meter ${capacityTone}`}
                                    aria-hidden="true"
                                >
                                    <span style={{ width: `${seatRatio}%` }} />
                                </span>
                            )}
                        </dd>
                    </div>

                    <div className="tc-spec-cell">
                        <dt>Created</dt>
                        <dd className="tc-spec-value">{formatVietnamDate(classData.createdAt)}</dd>
                    </div>

                    {termRange && (
                        <div className="tc-spec-cell">
                            <dt>Term</dt>
                            <dd className="tc-spec-value tc-tabular">{termRange}</dd>
                        </div>
                    )}

                    <div className="tc-spec-cell">
                        <dt>Late Join</dt>
                        <dd>
                            <span className={`tc-badge ${allowLateJoin ? 'is-active' : 'is-muted'}`}>
                                {allowLateJoin ? 'Allowed' : 'Disabled'}
                            </span>
                        </dd>
                    </div>

                    <div className="tc-spec-cell">
                        <dt>Require Email</dt>
                        <dd>
                            <span className={`tc-badge ${requireEmail ? 'is-warm' : 'is-muted'}`}>
                                {requireEmail ? 'Required' : 'Optional'}
                            </span>
                        </dd>
                    </div>
                </dl>
            </section>

            <hr className="tc-settings-divider" />

            <section className="tc-settings-section tc-settings-zalo" aria-label="External notifications">
                {externalEnabled ? (
                    <ClassExternalNotificationSettings
                        classId={classData.id}
                        className={classData.name}
                        teacherId={teacherId}
                    />
                ) : (
                    <>
                        <header className="tc-settings-section__head">
                            <h2 className="tc-settings-section__title">External Notifications</h2>
                        </header>
                        <TeacherStateBlock
                            variant="empty"
                            compact
                            title="External Zalo notifications are not enabled in this workspace"
                        />
                    </>
                )}
            </section>

            <hr className="tc-settings-divider" />

            <section className="tc-settings-section tc-settings-lifecycle" aria-label="Class lifecycle">
                <header className="tc-settings-section__head">
                    <h2 className="tc-settings-section__title">Class Lifecycle</h2>
                </header>

                <div className="tc-lifecycle-list">
                    {!isArchived && !isCompleted && (
                        <div className="tc-lifecycle-row">
                            <div className="tc-lifecycle-row__copy">
                                <strong className="tc-lifecycle-row__title">
                                    {isPaused ? 'Resume class' : 'Pause class'}
                                </strong>
                                <span className="tc-lifecycle-row__meta">
                                    {isPaused
                                        ? 'Reopen this class to Active status for student activity.'
                                        : 'Temporarily hold new activity without removing students or history.'}
                                </span>
                            </div>
                            <button
                                type="button"
                                className="tc-btn"
                                onClick={() => onRequestLifecycleAction(isPaused ? 'resume' : 'pause')}
                            >
                                {isPaused ? (
                                    <IconPlayerPlay size={14} stroke={1.8} aria-hidden="true" />
                                ) : (
                                    <IconPlayerPause size={14} stroke={1.8} aria-hidden="true" />
                                )}
                                <span>{isPaused ? 'Resume Class' : 'Pause Class'}</span>
                            </button>
                        </div>
                    )}

                    <div className="tc-lifecycle-row">
                        <div className="tc-lifecycle-row__copy">
                            <strong className="tc-lifecycle-row__title">
                                {isArchived ? 'Restore class' : 'Archive class'}
                            </strong>
                            <span className="tc-lifecycle-row__meta">
                                {isArchived
                                    ? 'Return this read-only class to Active status (or Completed if its term ended).'
                                    : 'Switch to read-only historical records. Restorable anytime.'}
                            </span>
                        </div>
                        <button
                            type="button"
                            className="tc-btn"
                            onClick={() => onRequestLifecycleAction(isArchived ? 'restore' : 'archive')}
                        >
                            {isArchived ? (
                                <IconArchiveOff size={14} stroke={1.8} aria-hidden="true" />
                            ) : (
                                <IconArchive size={14} stroke={1.8} aria-hidden="true" />
                            )}
                            <span>{isArchived ? 'Restore Class' : 'Archive Class'}</span>
                        </button>
                    </div>

                    <div className="tc-lifecycle-row tc-lifecycle-row--danger">
                        <div className="tc-lifecycle-row__copy">
                            <strong className="tc-lifecycle-row__title">Delete class</strong>
                            <span className="tc-lifecycle-row__meta">
                                Hide from teacher and student lists and clear active memberships. Saved test results remain intact.
                            </span>
                        </div>
                        <button
                            type="button"
                            className="tc-btn is-danger-outline"
                            onClick={() => onRequestLifecycleAction('delete')}
                        >
                            <IconTrash size={14} stroke={1.8} aria-hidden="true" />
                            <span>Delete Class</span>
                        </button>
                    </div>
                </div>
            </section>
        </div>
    );
};
