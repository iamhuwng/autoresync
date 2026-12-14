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
import type { ClassSession } from '../../types/class.types';
import { classStatusLabel, classStatusTone, formatVietnamDate } from './classPresentation';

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
    const isPaused = classData.status === 'paused';
    const isArchived = classData.status === 'archived';

    return (
        <div className="tc-settings-stack">
            <section className="tc-settings-card" aria-label="Class access and capacity">
                <h2 className="tc-section-heading">Class Access &amp; Capacity</h2>
                <dl className="tc-spec-grid">
                    <div>
                        <dt>Class Code</dt>
                        <dd>
                            <button
                                type="button"
                                className="tc-code-btn"
                                onClick={onCopyClassCode}
                                aria-label={`Copy class code ${classData.classCode}`}
                            >
                                <code>{classData.classCode}</code>
                                <IconCopy size={13} stroke={1.8} aria-hidden="true" />
                            </button>
                        </dd>
                    </div>
                    <div>
                        <dt>Status</dt>
                        <dd>
                            <span className={`tc-pill ${classStatusTone(classData.status)}`}>
                                {classStatusLabel(classData.status)}
                            </span>
                        </dd>
                    </div>
                    <div>
                        <dt>Created</dt>
                        <dd>{formatVietnamDate(classData.createdAt)}</dd>
                    </div>
                    <div>
                        <dt>Capacity</dt>
                        <dd className="tc-tabular">
                            {maxSeats ? `${activeStudentCount} / ${maxSeats} seats` : `${activeStudentCount} students`}
                        </dd>
                    </div>
                    <div>
                        <dt>Late Join</dt>
                        <dd>{classData.settings?.allowLateJoin ? 'Allowed' : 'Disabled'}</dd>
                    </div>
                    <div>
                        <dt>Require Email</dt>
                        <dd>{classData.settings?.requireEmail ? 'Required' : 'Optional'}</dd>
                    </div>
                </dl>
            </section>

            <section className="tc-settings-card tc-settings-zalo" aria-label="External notifications">
                {externalEnabled ? (
                    <ClassExternalNotificationSettings
                        classId={classData.id}
                        className={classData.name}
                        teacherId={teacherId}
                    />
                ) : (
                    <>
                        <h2 className="tc-section-heading">External Notifications</h2>
                        <TeacherStateBlock
                            variant="empty"
                            compact
                            title="External Zalo notifications are not enabled in this workspace"
                        />
                    </>
                )}
            </section>

            <section className="tc-settings-card tc-settings-lifecycle" aria-label="Class lifecycle">
                <div className="tc-settings-lifecycle__copy">
                    <h2 className="tc-section-heading">Class Lifecycle</h2>
                    <p className="tc-row-meta">
                        Pause holds new activity, Archive preserves read-only records, and Delete hides the class and removes active student projections.
                    </p>
                </div>
                <div className="tc-btn-group">
                    {!isArchived && (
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
                    )}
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
                    <button
                        type="button"
                        className="tc-btn is-danger-outline"
                        onClick={() => onRequestLifecycleAction('delete')}
                    >
                        <IconTrash size={14} stroke={1.8} aria-hidden="true" />
                        <span>Delete Class</span>
                    </button>
                </div>
            </section>
        </div>
    );
};
