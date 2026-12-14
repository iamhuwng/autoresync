import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { IconSearch, IconX } from '@tabler/icons-react';
import { NativeDialog } from '../assignment/NativeDialog';
import { toast } from '../modern/ToastNotification';
import '../teacher-ui/TeacherConfirmDialog.css';
import './ClassCourseModals.css';
import { getCoursesByOwner } from '../../services/courseManager';
import { linkCourseToClass } from '../../services/enrollmentManager';
import type { Course } from '../../types/course.types';

interface LinkCourseModalProps {
    opened: boolean;
    onClose: () => void;
    classId: string;
    teacherId: string;
    onSuccess: () => void;
}

type DurationUnit = 'days' | 'months' | 'years';

export const LinkCourseModal: React.FC<LinkCourseModalProps> = ({
    opened,
    onClose,
    classId,
    teacherId,
    onSuccess,
}) => {
    const searchId = useId();
    const durationId = useId();
    const unitId = useId();
    const reqIdRef = useRef(0);

    const [courses, setCourses] = useState<Course[]>([]);
    const [loading, setLoading] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
    const [durationValue, setDurationValue] = useState<number>(1);
    const [durationUnit, setDurationUnit] = useState<DurationUnit>('months');
    const [isAutoEnroll, setIsAutoEnroll] = useState(true);
    const [validationError, setValidationError] = useState<string | null>(null);

    const reset = useCallback(() => {
        setCourses([]);
        setLoadError(null);
        setSearchTerm('');
        setSelectedCourseId(null);
        setDurationValue(1);
        setDurationUnit('months');
        setIsAutoEnroll(true);
        setValidationError(null);
    }, []);

    const loadCourses = useCallback(async () => {
        if (!teacherId) return;
        const reqId = ++reqIdRef.current;
        setLoading(true);
        setLoadError(null);
        try {
            const data = await getCoursesByOwner(teacherId);
            if (reqId !== reqIdRef.current) return;
            setCourses(data.filter((course) => !course.archivedAt));
        } catch (error) {
            console.error('Error loading courses:', error);
            if (reqId !== reqIdRef.current) return;
            setLoadError('Failed to load your courses.');
        } finally {
            if (reqId === reqIdRef.current) {
                setLoading(false);
            }
        }
    }, [teacherId]);

    useEffect(() => {
        if (!opened) {
            reqIdRef.current += 1;
            reset();
            return;
        }
        void loadCourses();
        return () => {
            reqIdRef.current += 1;
        };
    }, [opened, loadCourses, reset]);

    const handleClose = useCallback(() => {
        if (submitting) return;
        reset();
        onClose();
    }, [onClose, reset, submitting]);

    const filteredCourses = useMemo(() => {
        const query = searchTerm.trim().toLowerCase();
        if (!query) return courses;
        return courses.filter(
            (course) =>
                (course.name || '').toLowerCase().includes(query) ||
                (course.code || '').toLowerCase().includes(query),
        );
    }, [courses, searchTerm]);

    const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const isValidDuration =
            Number.isFinite(durationValue) &&
            Number.isInteger(durationValue) &&
            durationValue >= 1;

        if (!selectedCourseId) {
            setValidationError('Select a course before linking.');
            return;
        }
        if (!isValidDuration) {
            setValidationError('Access duration must be a positive whole number.');
            return;
        }

        setValidationError(null);
        setSubmitting(true);
        try {
            const result = await linkCourseToClass(
                classId,
                selectedCourseId,
                { value: durationValue, unit: durationUnit },
                isAutoEnroll,
            );
            if (result.success) {
                toast.success('Course linked to class.');
                onSuccess();
                reset();
                onClose();
            } else {
                toast.error(result.error || 'Failed to link course.');
            }
        } catch (error) {
            console.error('Error linking course:', error);
            toast.error('An unexpected error occurred while linking the course.');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <NativeDialog
            opened={opened}
            onClose={handleClose}
            title="Link Course to Class"
            size="md"
            busy={submitting}
            className="teacher-modal-dialog"
        >
            <div className="class-course-modal">
                <div className="class-course-modal__search-wrap">
                    <IconSearch size={16} stroke={1.8} aria-hidden="true" className="class-course-modal__search-icon" />
                    <input
                        id={searchId}
                        type="search"
                        className="class-course-modal__input class-course-modal__search"
                        placeholder="Search your courses..."
                        aria-label="Search your courses"
                        value={searchTerm}
                        onChange={(event) => setSearchTerm(event.currentTarget.value)}
                        disabled={submitting}
                    />
                    {searchTerm && (
                        <button
                            type="button"
                            className="class-course-modal__clear"
                            onClick={() => setSearchTerm('')}
                            aria-label="Clear course search"
                            disabled={submitting}
                        >
                            <IconX size={15} stroke={2} aria-hidden="true" />
                        </button>
                    )}
                </div>

                <div className="class-course-modal__section-label">Select a course</div>

                <div className="class-course-modal__course-list" aria-label="Available courses">
                    {loading && (
                        <p className="class-course-modal__message" role="status">
                            Loading courses...
                        </p>
                    )}

                    {!loading && loadError && (
                        <div className="class-course-modal__message" role="alert">
                            <p>{loadError}</p>
                            <button
                                type="button"
                                className="teacher-confirm-dialog__btn"
                                onClick={() => void loadCourses()}
                            >
                                Retry
                            </button>
                        </div>
                    )}

                    {!loading && !loadError && courses.length === 0 && (
                        <p className="class-course-modal__message">No courses are available to link.</p>
                    )}

                    {!loading && !loadError && courses.length > 0 && filteredCourses.length === 0 && (
                        <p className="class-course-modal__message">No courses match your search.</p>
                    )}

                    {!loading &&
                        !loadError &&
                        filteredCourses.map((course) => {
                            const isSelected = selectedCourseId === course.id;
                            return (
                                <button
                                    type="button"
                                    key={course.id}
                                    aria-pressed={isSelected}
                                    className={`class-course-modal__course${isSelected ? ' is-selected' : ''}`}
                                    disabled={submitting}
                                    onClick={() => {
                                        setSelectedCourseId(course.id);
                                        if (validationError) setValidationError(null);
                                    }}
                                >
                                    <span className="class-course-modal__course-copy">
                                        <strong>{course.name}</strong>
                                        <code>{course.code}</code>
                                    </span>
                                    <span className="class-course-modal__course-state">
                                        {isSelected ? 'Selected' : 'Select'}
                                    </span>
                                </button>
                            );
                        })}
                </div>

                <form onSubmit={handleSubmit} noValidate className="class-course-modal__form">
                    <div className="class-course-modal__fields">
                        <div className="class-course-modal__field">
                            <label htmlFor={durationId}>Access Duration</label>
                            <input
                                id={durationId}
                                className="class-course-modal__input"
                                type="number"
                                min={1}
                                step={1}
                                value={Number.isNaN(durationValue) ? '' : durationValue}
                                disabled={submitting}
                                onChange={(event) => {
                                    const raw = event.currentTarget.value;
                                    setDurationValue(raw === '' ? Number.NaN : Number(raw));
                                    if (validationError) setValidationError(null);
                                }}
                            />
                        </div>
                        <div className="class-course-modal__field">
                            <label htmlFor={unitId}>Unit</label>
                            <select
                                id={unitId}
                                className="class-course-modal__select"
                                value={durationUnit}
                                disabled={submitting}
                                onChange={(event) => setDurationUnit(event.currentTarget.value as DurationUnit)}
                            >
                                <option value="days">Days</option>
                                <option value="months">Months</option>
                                <option value="years">Years</option>
                            </select>
                        </div>
                    </div>

                    <label className="class-course-modal__checkbox">
                        <input
                            type="checkbox"
                            checked={isAutoEnroll}
                            disabled={submitting}
                            onChange={(event) => setIsAutoEnroll(event.currentTarget.checked)}
                        />
                        <span>
                            <strong>Auto-enroll current students</strong>
                            <small>All students currently in the class will be enrolled immediately.</small>
                        </span>
                    </label>

                    {validationError && (
                        <div className="class-course-modal__error" role="alert">
                            {validationError}
                        </div>
                    )}

                    <div className="teacher-confirm-dialog__actions">
                        <button
                            type="button"
                            className="teacher-confirm-dialog__btn"
                            onClick={handleClose}
                            disabled={submitting}
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            className="teacher-confirm-dialog__btn is-primary"
                            disabled={submitting || !selectedCourseId}
                        >
                            {submitting ? 'Linking...' : 'Link Course'}
                        </button>
                    </div>
                </form>
            </div>
        </NativeDialog>
    );
};
