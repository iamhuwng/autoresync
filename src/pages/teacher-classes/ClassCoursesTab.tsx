import React from 'react';
import {
    IconChevronDown,
    IconChevronUp,
    IconClock,
    IconExternalLink,
    IconPencil,
    IconPlus,
    IconRefresh,
    IconTrash,
} from '@tabler/icons-react';
import { TeacherStateBlock } from '../../components/teacher-ui';
import { ModuleList } from '../../components/course/ModuleList';
import type { ClassCourseLink, Course } from '../../types/course.types';
import { classInitials, formatVietnamDate, isTimestampExpired } from './classPresentation';

export interface LinkedCourseItem {
    readonly link: ClassCourseLink;
    readonly course: Course;
}

export interface ClassCoursesTabProps {
    readonly classId: string;
    readonly linkedCourses: readonly LinkedCourseItem[];
    readonly loading: boolean;
    readonly error: string | null;
    readonly readOnly?: boolean;
    readonly expandedCourseId: string | null;
    readonly syncingCourseId: string | null;
    readonly onRetryLoad: () => void;
    readonly onOpenLinkCourse: () => void;
    readonly onToggleExpand: (courseId: string) => void;
    readonly onEditCourseDetails: (course: Course) => void;
    readonly onOpenCourseProfile: (courseId: string) => void;
    readonly onExtendCourse: (linkId: string) => void;
    readonly onSyncCourse: (item: LinkedCourseItem) => void;
    readonly onRequestUnlinkCourse: (item: LinkedCourseItem) => void;
}

export const ClassCoursesTab: React.FC<ClassCoursesTabProps> = ({
    classId,
    linkedCourses,
    loading,
    error,
    readOnly = false,
    expandedCourseId,
    syncingCourseId,
    onRetryLoad,
    onOpenLinkCourse,
    onToggleExpand,
    onEditCourseDetails,
    onOpenCourseProfile,
    onExtendCourse,
    onSyncCourse,
    onRequestUnlinkCourse,
}) => {
    return (
        <div className="tc-tab-stack">
            <div className="tc-section-bar">
                <div className="tc-section-bar__title">
                    <h2 className="tc-section-heading">Linked Courses</h2>
                    <span className="tc-pill">{linkedCourses.length}</span>
                </div>
                <button
                    type="button"
                    className="tc-btn is-primary"
                    disabled={readOnly}
                    title={readOnly ? 'Restore this class to link courses' : undefined}
                    onClick={onOpenLinkCourse}
                >
                    <IconPlus size={15} stroke={2} aria-hidden="true" />
                    <span>Link Course</span>
                </button>
            </div>

            {loading ? (
                <TeacherStateBlock variant="loading" title="Loading linked courses..." compact />
            ) : error ? (
                <TeacherStateBlock
                    variant="error"
                    title={error}
                    actionLabel="Retry"
                    onAction={onRetryLoad}
                    compact
                />
            ) : linkedCourses.length === 0 ? (
                <TeacherStateBlock
                    variant="empty"
                    title="No linked courses yet"
                    detail="Link a course to share modules, reading materials, and practice quizzes with this class."
                    actionLabel={readOnly ? undefined : 'Link Course'}
                    onAction={readOnly ? undefined : onOpenLinkCourse}
                />
            ) : (
                <div className="tc-course-list">
                    {linkedCourses.map((item) => {
                        const { link, course } = item;
                        const isExpanded = expandedCourseId === course.id;
                        const isSyncing = syncingCourseId === course.id;
                        const expired = isTimestampExpired(link.expiresAt);

                        return (
                            <article key={link.id} className={`tc-course-card${isExpanded ? ' is-expanded' : ''}`}>
                                <div className="tc-course-card__head">
                                    <button
                                        type="button"
                                        className="tc-course-card__toggle"
                                        aria-expanded={isExpanded}
                                        onClick={() => onToggleExpand(course.id)}
                                    >
                                        <span className="tc-monogram is-active" aria-hidden="true">
                                            {classInitials(course.name)}
                                        </span>
                                        <span className="tc-course-card__copy">
                                            <strong className="tc-row-title">{course.name}</strong>
                                            <span className="tc-row-meta">
                                                <code className="tc-code-text">{course.code}</code>
                                                <span aria-hidden="true">&middot;</span>
                                                {link.expiresAt ? (
                                                    <span className={expired ? 'tc-pill is-warm' : undefined}>
                                                        {expired ? 'Expired' : 'Expires'} {formatVietnamDate(link.expiresAt)}
                                                    </span>
                                                ) : (
                                                    <span>No expiry</span>
                                                )}
                                            </span>
                                        </span>
                                        <span className="tc-course-card__chevron" aria-hidden="true">
                                            {isExpanded ? <IconChevronUp size={17} /> : <IconChevronDown size={17} />}
                                        </span>
                                    </button>

                                    <div className="tc-icon-rail">
                                        <button
                                            type="button"
                                            className="tc-icon-btn"
                                            title={readOnly ? 'Restore this class to sync updates' : 'Sync updates from original course'}
                                            aria-label={`Sync updates for ${course.name}`}
                                            disabled={Boolean(syncingCourseId) || readOnly}
                                            onClick={() => onSyncCourse(item)}
                                        >
                                            <IconRefresh size={15} stroke={1.8} className={isSyncing ? 'tc-spin' : undefined} aria-hidden="true" />
                                        </button>
                                        <button
                                            type="button"
                                            className="tc-icon-btn"
                                            title={readOnly ? 'Restore this class to extend access' : 'Extend access'}
                                            aria-label={`Extend access for ${course.name}`}
                                            disabled={readOnly}
                                            onClick={() => onExtendCourse(link.id)}
                                        >
                                            <IconClock size={15} stroke={1.8} aria-hidden="true" />
                                        </button>
                                        <button
                                            type="button"
                                            className="tc-icon-btn"
                                            title={readOnly ? 'Restore this class to edit course details' : 'Edit course details'}
                                            aria-label={`Edit course details for ${course.name}`}
                                            disabled={readOnly}
                                            onClick={() => onEditCourseDetails(course)}
                                        >
                                            <IconPencil size={15} stroke={1.8} aria-hidden="true" />
                                        </button>
                                        <button
                                            type="button"
                                            className="tc-icon-btn"
                                            title="Open course profile"
                                            aria-label={`Open course profile for ${course.name}`}
                                            onClick={() => onOpenCourseProfile(course.id)}
                                        >
                                            <IconExternalLink size={15} stroke={1.8} aria-hidden="true" />
                                        </button>
                                        <button
                                            type="button"
                                            className="tc-icon-btn is-danger"
                                            title={readOnly ? 'Restore this class to unlink courses' : 'Unlink course'}
                                            aria-label={`Unlink ${course.name}`}
                                            disabled={readOnly}
                                            onClick={() => onRequestUnlinkCourse(item)}
                                        >
                                            <IconTrash size={15} stroke={1.8} aria-hidden="true" />
                                        </button>
                                    </div>
                                </div>

                                {isExpanded && (
                                    <div className="tc-course-card__modules">
                                        <ModuleList courseId={course.id} classId={classId} />
                                    </div>
                                )}
                            </article>
                        );
                    })}
                </div>
            )}
        </div>
    );
};
