import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { getCourse } from '../services/courseManager';
import { CreateSessionModal } from '../components/session/CreateSessionModal';
import {
    RecordDetailLayout,
    TeacherStateBlock,
    buildOriginBackLabel,
    createTeacherOriginState,
    readTeacherOriginState,
    type TeacherBreadcrumbItem,
} from '../components/teacher-ui';
import { FEATURE_IDS } from '../config/featureRegistry';
import {
    canEditCourseMaterial,
    loadResolvedCourseMaterialDetail,
    resolveCourseMaterialEditTarget,
    type ResolvedCourseMaterialDetail,
} from './teacher-courses/courseMaterialResolver';
import {
    CourseMaterialActions,
    CourseMaterialDetailContent,
} from './teacher-courses/CourseMaterialDetailContent';
import { formatCourseVietnamDate } from './teacher-courses/coursePresentation';
import './teacher-courses/TeacherCourses.css';

interface MaterialLocationState {
    readonly courseId?: string;
    readonly moduleId?: string;
    readonly materialKind?: 'book-delivery' | 'listening-v2-part' | 'listening-v2-full-test';
    readonly snapshotVersionId?: string;
    readonly titleSnapshot?: string;
}

const MaterialProfilePage: React.FC = () => {
    const { materialId } = useParams<{ materialId: string }>();
    const location = useLocation();
    const locationState = (location.state as MaterialLocationState | null) ?? null;
    const originState = useMemo(() => readTeacherOriginState(location.state), [location.state]);

    const { user, profile } = useAuth();
    const { navigateTo } = useNavigation('teacher');
    const { trackAction } = useFeatureTracking(FEATURE_IDS.materials);

    const materialReqIdRef = useRef(0);
    const courseReqIdRef = useRef(0);

    const [detail, setDetail] = useState<ResolvedCourseMaterialDetail | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [courseName, setCourseName] = useState<string | null>(null);
    const [isSessionModalOpen, setIsSessionModalOpen] = useState(false);

    const courseId = locationState?.courseId;
    const moduleId = locationState?.moduleId;
    const materialKind = locationState?.materialKind;
    const snapshotVersionId = locationState?.snapshotVersionId;
    const titleSnapshot = locationState?.titleSnapshot;

    useEffect(() => {
        if (!courseId) {
            setCourseName(null);
            return;
        }
        const reqId = ++courseReqIdRef.current;
        getCourse(courseId)
            .then((course) => {
                if (reqId === courseReqIdRef.current && course?.name) {
                    setCourseName(course.name);
                }
            })
            .catch((err) => {
                console.error('Failed to load course info:', err);
            });
        return () => {
            courseReqIdRef.current += 1;
        };
    }, [courseId]);

    const loadMaterial = useCallback(async () => {
        if (!materialId) {
            setDetail(null);
            setError('Material ID is missing.');
            setLoading(false);
            return;
        }

        const reqId = ++materialReqIdRef.current;
        setLoading(true);
        setError(null);

        try {
            const result = await loadResolvedCourseMaterialDetail(materialId, {
                materialKind,
                snapshotVersionId,
                titleSnapshot,
            });
            if (reqId !== materialReqIdRef.current) return;
            if (result.success && result.data) {
                setDetail(result.data);
            } else {
                setDetail(null);
                setError(result.error || 'Could not load material.');
            }
        } catch (err) {
            console.error('Error loading material profile:', err);
            if (reqId !== materialReqIdRef.current) return;
            setDetail(null);
            setError('An unexpected error occurred while loading this material.');
        } finally {
            if (reqId === materialReqIdRef.current) {
                setLoading(false);
            }
        }
    }, [materialId, materialKind, snapshotVersionId, titleSnapshot]);

    useEffect(() => {
        void loadMaterial();
        return () => {
            materialReqIdRef.current += 1;
        };
    }, [loadMaterial]);

    const handleBack = useCallback(() => {
        if (originState) {
            navigateTo(originState.originRoute, originState.originParams, {
                reason: 'material_profile_return',
                state: createTeacherOriginState(originState),
            });
            return;
        }
        if (courseId) {
            navigateTo('TEACHER_COURSE_DETAIL', { courseId }, { reason: 'back_to_course' });
            return;
        }
        navigateTo('LOBBY', {}, { reason: 'back_to_materials' });
    }, [courseId, navigateTo, originState]);

    const handleEdit = useCallback(() => {
        if (!detail) return;
        const editTarget = resolveCourseMaterialEditTarget(detail);
        trackAction('editMaterial', { materialId: detail.id, family: detail.family });
        navigateTo(editTarget.route, editTarget.params, {
            reason: 'edit_material_from_profile',
            state: editTarget.state,
        });
    }, [detail, navigateTo, trackAction]);

    const handleSessionCreated = useCallback(
        (sessionCode: string) => {
            trackAction('startMaterialSession', {
                materialId: detail?.id || materialId,
                courseId,
                moduleId,
            });
            navigateTo('TEACHER_LOBBY', { sessionCode }, { reason: 'start_material_session' });
        },
        [courseId, detail?.id, materialId, moduleId, navigateTo, trackAction],
    );

    const breadcrumbs = useMemo<readonly TeacherBreadcrumbItem[]>(() => {
        if (courseId) {
            return [
                { label: 'Home', route: 'TEACHER_HOME' },
                { label: 'Courses', route: 'TEACHER_COURSES' },
                {
                    label: courseName || 'Course',
                    route: 'TEACHER_COURSE_DETAIL',
                    params: { courseId },
                },
                { label: detail?.title || 'Material' },
            ];
        }
        return [
            { label: 'Home', route: 'TEACHER_HOME' },
            { label: 'Materials', route: 'LOBBY' },
            { label: detail?.title || 'Material' },
        ];
    }, [courseId, courseName, detail?.title]);

    const backLabel = buildOriginBackLabel(
        originState,
        courseId ? (courseName || 'Course') : 'Materials',
    );

    const canEdit = useMemo(
        () => (detail ? canEditCourseMaterial(detail, user?.uid, profile?.role) : false),
        [detail, profile?.role, user?.uid],
    );

    if (loading) {
        return (
            <RecordDetailLayout
                route="MATERIAL_PROFILE"
                pageTitle="Material"
                documentTitle="Material — LuyenTap"
                breadcrumbs={breadcrumbs}
                backLabel={backLabel}
                onBack={handleBack}
                mainClassName="teacher-material-detail-page"
            >
                <TeacherStateBlock variant="loading" title="Loading material..." />
            </RecordDetailLayout>
        );
    }

    if (error || !detail) {
        return (
            <RecordDetailLayout
                route="MATERIAL_PROFILE"
                pageTitle="Material"
                documentTitle="Material Not Found — LuyenTap"
                breadcrumbs={breadcrumbs}
                backLabel={backLabel}
                onBack={handleBack}
                mainClassName="teacher-material-detail-page"
            >
                <TeacherStateBlock
                    variant="error"
                    title={error || 'Material not found'}
                    actionLabel="Retry"
                    onAction={() => void loadMaterial()}
                    secondaryActionLabel={backLabel}
                    onSecondaryAction={handleBack}
                />
            </RecordDetailLayout>
        );
    }

    return (
        <>
            <RecordDetailLayout
                route="MATERIAL_PROFILE"
                pageTitle={detail.title}
                documentTitle={`${detail.title} — Materials — LuyenTap`}
                breadcrumbs={breadcrumbs}
                backLabel={backLabel}
                onBack={handleBack}
                mainClassName="teacher-material-detail-page"
                masthead={
                    <div className="tco-detail-masthead">
                        <div className="tco-detail-masthead__badges">
                            {typeof detail.createdAt === 'number' && (
                                <span className="tco-section-meta">
                                    Created {formatCourseVietnamDate(detail.createdAt)}
                                </span>
                            )}
                            {courseName && (
                                <span className="tco-pill is-neutral">{courseName}</span>
                            )}
                        </div>
                    </div>
                }
                actions={
                    <CourseMaterialActions
                        detail={detail}
                        canEdit={canEdit}
                        onStartSession={() => setIsSessionModalOpen(true)}
                        onEditMaterial={handleEdit}
                    />
                }
            >
                <CourseMaterialDetailContent detail={detail} />
            </RecordDetailLayout>

            <CreateSessionModal
                opened={isSessionModalOpen}
                onClose={() => setIsSessionModalOpen(false)}
                onSessionCreated={handleSessionCreated}
                courseId={courseId}
                courseName={courseName}
                moduleId={moduleId}
                testId={detail.id}
            />
        </>
    );
};

export default MaterialProfilePage;
