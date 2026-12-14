import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    TeacherContextualInspector,
    TeacherStateBlock,
    type TeacherRouteStateCarrier,
} from '../../components/teacher-ui';
import { CreateSessionModal } from '../../components/session/CreateSessionModal';
import { useAuth } from '../../hooks/useAuth';
import { useNavigation } from '../../hooks/useNavigation';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
import type { CourseMaterial } from '../../types/course.types';
import {
    canEditCourseMaterial,
    loadResolvedCourseMaterialDetail,
    resolveCourseMaterialEditTarget,
    type ResolvedCourseMaterialDetail,
} from './courseMaterialResolver';
import { CourseMaterialActions, CourseMaterialDetailContent } from './CourseMaterialDetailContent';

export interface CourseMaterialInspectorTarget {
    readonly materialId: string;
    readonly title?: string;
    readonly courseId?: string;
    readonly courseName?: string;
    readonly moduleId?: string;
    readonly materialKind?: CourseMaterial['materialKind'];
    readonly titleSnapshot?: string;
    readonly snapshotVersionId?: string;
}

export interface CourseMaterialInspectorProps {
    readonly target: CourseMaterialInspectorTarget | null;
    readonly mode?: 'split' | 'overlay';
    readonly originState?: TeacherRouteStateCarrier;
    readonly onClose: () => void;
}

export const CourseMaterialInspector: React.FC<CourseMaterialInspectorProps> = ({
    target,
    mode = 'split',
    originState,
    onClose,
}) => {
    const { user, profile } = useAuth();
    const { navigateTo } = useNavigation('teacher');
    const { trackAction } = useFeatureTracking(FEATURE_IDS.courses, { trackPageView: false });

    const reqIdRef = useRef(0);
    const [detail, setDetail] = useState<ResolvedCourseMaterialDetail | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [isSessionModalOpen, setIsSessionModalOpen] = useState(false);

    const loadMaterial = useCallback(async () => {
        if (!target) {
            setDetail(null);
            setError(null);
            setLoading(false);
            return;
        }

        const reqId = ++reqIdRef.current;
        setLoading(true);
        setError(null);
        setDetail(null);

        try {
            const result = await loadResolvedCourseMaterialDetail(target.materialId, {
                materialKind: target.materialKind,
                titleSnapshot: target.titleSnapshot || target.title,
                snapshotVersionId: target.snapshotVersionId,
            });
            if (reqId !== reqIdRef.current) return;
            if (result.success && result.data) {
                setDetail(result.data);
            } else {
                setError(result.error || 'Could not load material details.');
            }
        } catch (err) {
            console.error('Error loading material in inspector:', err);
            if (reqId !== reqIdRef.current) return;
            setError('Could not load material details.');
        } finally {
            if (reqId === reqIdRef.current) {
                setLoading(false);
            }
        }
    }, [target]);

    useEffect(() => {
        void loadMaterial();
        return () => {
            reqIdRef.current += 1;
        };
    }, [loadMaterial]);

    useEffect(() => {
        if (!target) {
            setIsSessionModalOpen(false);
        }
    }, [target]);

    const canEdit = useMemo(
        () => (detail ? canEditCourseMaterial(detail, user?.uid, profile?.role) : false),
        [detail, profile?.role, user?.uid],
    );

    const handleSessionCreated = useCallback(
        (sessionCode: string) => {
            trackAction('startCourseMaterialSession', {
                materialId: detail?.id || target?.materialId,
                courseId: target?.courseId,
                moduleId: target?.moduleId,
            });
            navigateTo('TEACHER_LOBBY', { sessionCode }, { reason: 'start_material_session' });
        },
        [detail?.id, navigateTo, target?.courseId, target?.materialId, target?.moduleId, trackAction],
    );

    const handleEditMaterial = useCallback(() => {
        if (!detail) return;
        const editTarget = resolveCourseMaterialEditTarget(detail);
        trackAction('editCourseMaterial', {
            materialId: detail.id,
            family: detail.family,
            courseId: target?.courseId,
        });
        navigateTo(editTarget.route, editTarget.params, {
            reason: 'edit_course_material',
            state: editTarget.state,
        });
    }, [detail, navigateTo, target?.courseId, trackAction]);

    const subtitle = useMemo(() => {
        if (!detail) return undefined;
        const parts = [detail.type, detail.skill, detail.engine].filter(Boolean);
        return parts.length > 0 ? parts.join(' · ') : undefined;
    }, [detail]);

    const fullPageState = useMemo(
        () => ({
            ...(originState || {}),
            courseId: target?.courseId,
            moduleId: target?.moduleId,
            materialKind: target?.materialKind || detail?.materialKind,
            snapshotVersionId: target?.snapshotVersionId || detail?.snapshotVersionId,
            titleSnapshot: target?.titleSnapshot || detail?.title || target?.title,
        }),
        [
            detail?.materialKind,
            detail?.snapshotVersionId,
            detail?.title,
            originState,
            target?.courseId,
            target?.materialKind,
            target?.moduleId,
            target?.snapshotVersionId,
            target?.title,
            target?.titleSnapshot,
        ],
    );

    const inspectorNode = (
        <TeacherContextualInspector
            open={Boolean(target)}
            title={detail?.title || target?.title || 'Material'}
            subtitle={subtitle}
            onClose={onClose}
            footer={
                detail ? (
                    <CourseMaterialActions
                        detail={detail}
                        canEdit={canEdit}
                        onStartSession={() => setIsSessionModalOpen(true)}
                        onEditMaterial={handleEditMaterial}
                        showFullPageLink
                        fullPageState={fullPageState}
                    />
                ) : undefined
            }
        >
            {loading ? (
                <TeacherStateBlock variant="loading" title="Loading material details..." compact />
            ) : error ? (
                <TeacherStateBlock
                    variant="error"
                    title={error}
                    actionLabel="Retry"
                    onAction={() => void loadMaterial()}
                    compact
                />
            ) : detail ? (
                <CourseMaterialDetailContent detail={detail} />
            ) : null}
        </TeacherContextualInspector>
    );

    return (
        <>
            {mode === 'overlay' ? (
                <div className="course-inspector-overlay-force">{inspectorNode}</div>
            ) : (
                inspectorNode
            )}

            <CreateSessionModal
                opened={isSessionModalOpen}
                onClose={() => setIsSessionModalOpen(false)}
                onSessionCreated={handleSessionCreated}
                courseId={target?.courseId}
                courseName={target?.courseName}
                moduleId={target?.moduleId}
                testId={detail?.id || target?.materialId}
            />
        </>
    );
};
