import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from '../../modern';
import { FEATURE_IDS } from '../../../config/featureRegistry';
import { useFeatureTracking } from '../../../hooks/useFeatureTracking';
import { useAppNavigate } from '../../../hooks/useAppNavigate';
import { useOpaqueResultNavigation } from '../../../hooks/useOpaqueResultNavigation';
import { useTestIntegrity } from '../../../hooks/test/useTestIntegrity';
import { useIntegrityAttempt } from '../../../features/integrity-v2';
import { useAntiCopyPaste } from '../../../hooks/test/useAntiCopyPaste';
import {
  resolveListeningV2PartAudio,
  type ListeningV2ResolvedAudio,
} from '../../../services/listening-v2/listeningV2DeliveryClient';
import {
  buildLegacyPreM4CourseDraftKey,
  buildListeningV2CourseDraftKey,
  isCourseSessionReloadError,
} from '../../../services/listening-v2/listeningV2CoursePlacement.service';
import { storage } from '../../../core/platform/storage';
import { studentResumeService } from '../../../services/studentResume.service';
import type { AntiCheatConfig } from '../../../types/integrity.types';
import type { ListeningV2PublishedMaterialKind } from '../../../types/listeningV2.types';
import type { ListeningV2StudentPart, ListeningV2StudentProjection } from '../../../services/listening-v2/listeningV2Projection.service';
import {
  submitListeningV2Attempt,
  type ListeningV2SubmitClientResponse,
  type ListeningV2SubmitMode,
} from '../../../services/listening-v2/listeningV2SubmitClient';
import { ListeningV2RuntimeShell } from './ListeningV2RuntimeShell';
import { ListeningV2SessionReloadDialog } from './ListeningV2SessionReloadDialog';
import { useListeningV2Projection } from './hooks/useListeningV2Projection';
import type {
  ListeningV2AudioPolicy,
  ListeningV2DeliveryMode,
  ListeningV2ExitAction,
  ListeningV2SubmitPayload,
} from './listeningV2Runtime.types';

export interface ListeningV2PracticeHostSettings {
  readonly allowReplay?: boolean;
  readonly allowSpeedControl?: boolean;
  readonly allowSkipSection?: boolean;
  readonly allowPauseAudio?: boolean;
  readonly antiCheat?: AntiCheatConfig | null;
}

export interface ListeningV2PracticeHostContext {
  readonly mode: ListeningV2SubmitMode;
  readonly homeworkId?: string;
  readonly submissionId?: string;
  readonly courseId?: string;
  readonly moduleId?: string;
  readonly placementId?: string;
  readonly courseAttemptId?: string;
}

export interface ListeningV2PracticeHostProps {
  readonly testId: string;
  readonly versionId?: string;
  readonly studentId: string;
  readonly materialKind?: ListeningV2PublishedMaterialKind;
  readonly candidateLabel?: string;
  readonly practiceContext: ListeningV2PracticeHostContext;
  readonly resolvedSettings?: ListeningV2PracticeHostSettings;
  readonly initialProjection?: ListeningV2StudentProjection | null;
  readonly skipSoundCheck?: boolean;
  readonly audioReplaced?: boolean;
  readonly resolvePartAudioUrl?: (
    part: ListeningV2StudentPart,
  ) => Promise<ListeningV2ResolvedAudio> | ListeningV2ResolvedAudio;
  readonly returnContext?: unknown;
  readonly onSubmitted?: (response: ListeningV2SubmitClientResponse) => void;
  readonly onExit?: (action: ListeningV2ExitAction) => void | Promise<void>;
}

function mapSubmitModeToDeliveryMode(mode: ListeningV2SubmitMode): ListeningV2DeliveryMode {
  if (mode === 'homework') return 'homework';
  if (mode === 'course_material') return 'course_material';
  return 'solo';
}

function resolveAudioPolicy(
  settings?: ListeningV2PracticeHostSettings,
): ListeningV2AudioPolicy {
  return {
    allowReplay: settings?.allowReplay === true,
    allowSpeedControl: settings?.allowSpeedControl === true,
    allowSkipSection: settings?.allowSkipSection === true,
    allowPauseAudio: settings?.allowPauseAudio === true,
  };
}

function ListeningLoadState({ status, errorMessage }: { status: string; errorMessage: string | null }) {
  if (status === 'reload_required') {
    return <ListeningV2SessionReloadDialog open message={errorMessage} />;
  }
  if (status === 'loading') {
    return (
      <div
        role="status"
        data-testid="lisv2-host-loading"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '60vh',
          fontFamily: 'system-ui, sans-serif',
          color: '#475569',
        }}
      >
        Loading Listening V2 test…
      </div>
    );
  }

  return (
    <div
      role="alert"
      data-testid="lisv2-host-error"
      style={{
        maxWidth: '32rem',
        margin: '4rem auto',
        padding: '1.5rem',
        border: '1px solid #fecaca',
        borderRadius: '0.5rem',
        background: '#fef2f2',
        color: '#991b1b',
      }}
    >
      <h2 style={{ marginTop: 0 }}>Listening Test Unavailable</h2>
      <p style={{ marginBottom: 0 }}>
        {errorMessage ?? 'This Listening V2 test could not be loaded.'}
      </p>
    </div>
  );
}

function useListeningV2Submission({
  testId,
  versionId,
  practiceContext,
  antiCheatConfig,
  integrity,
  draftSubmissionIdRef,
  returnContext,
  onSubmitted,
}: {
  testId: string;
  versionId: string;
  practiceContext: ListeningV2PracticeHostContext;
  antiCheatConfig: AntiCheatConfig | null;
  integrity: ReturnType<typeof useTestIntegrity>;
  draftSubmissionIdRef: React.MutableRefObject<string | null>;
  returnContext?: unknown;
  onSubmitted?: ListeningV2PracticeHostProps['onSubmitted'];
}) {
  const { openResultDetail } = useOpaqueResultNavigation();
  const { trackAction } = useFeatureTracking(FEATURE_IDS.testTaking);
  const integrityV2 = useIntegrityAttempt();
  const operationIdRef = useRef(crypto.randomUUID());
  const handleSubmit = useCallback(
    async (payload: ListeningV2SubmitPayload) => {
      trackAction('submitListeningV2', {
        testId,
        versionId,
        mode: practiceContext.mode,
        autoSubmitted: payload.autoSubmitted === true,
      });

      if (practiceContext.mode === 'homework') {
        await integrityV2.flushNow();
      }

      const integrityReport = practiceContext.mode !== 'homework' && antiCheatConfig
        ? integrity.getIntegrityReport()
        : undefined;
      const effectiveOperationId =
        practiceContext.mode === 'course_material' && draftSubmissionIdRef.current
          ? draftSubmissionIdRef.current
          : operationIdRef.current;

      try {
        const response = await submitListeningV2Attempt({
          mode: practiceContext.mode,
          testId,
          versionId,
          operationId: effectiveOperationId,
          answers: payload.answers,
          homeworkId: practiceContext.homeworkId,
          submissionId: practiceContext.submissionId,
          courseId: practiceContext.courseId,
          moduleId: practiceContext.moduleId,
          placementId: practiceContext.placementId,
          courseAttemptId: practiceContext.courseAttemptId,
          timeElapsed: payload.elapsedSeconds,
          integrity: integrityReport as Record<string, unknown> | undefined,
        });

        toast.success('Listening test submitted.');
        if (onSubmitted) {
          onSubmitted(response);
        } else if (returnContext) {
          void openResultDetail(response.resultId, {
            state: { returnContext },
          });
        } else {
          void openResultDetail(response.resultId);
        }
      } catch (err) {
        if (!isCourseSessionReloadError(err)) {
          const message =
            err instanceof Error && err.message
              ? err.message
              : 'Could not submit Listening test. Please try again.';
          toast.error(message);
        }
        throw err;
      }
    },
    [
      trackAction,
      testId,
      versionId,
      practiceContext,
      antiCheatConfig,
      integrity,
      draftSubmissionIdRef,
      returnContext,
      onSubmitted,
      openResultDetail,
    ],
  );

  return handleSubmit;
}

function useCourseDraftConfig(input: {
  readonly studentId: string;
  readonly testId: string;
  readonly effectiveVersionId: string;
  readonly effectivePlacementId?: string;
  readonly effectiveCourseAttemptId?: string;
  readonly practiceContext: ListeningV2PracticeHostContext;
  readonly courseStart: ReturnType<typeof useListeningV2Projection>['courseStart'];
}) {
  const {
    studentId, testId, effectiveVersionId, effectivePlacementId,
    effectiveCourseAttemptId, practiceContext, courseStart,
  } = input;
  const [legacyDraftNotice, setLegacyDraftNotice] = useState<string | null>(null);

  const draftStorageKey = useMemo(() => {
    if (!effectiveVersionId) return undefined;
    if (practiceContext.mode === 'course_material') {
      if (!practiceContext.courseId || !practiceContext.moduleId || !effectivePlacementId) return undefined;
      return buildListeningV2CourseDraftKey({
        studentId,
        testId,
        versionId: effectiveVersionId,
        courseId: practiceContext.courseId,
        placementId: effectivePlacementId,
      });
    }
    const draftScope = practiceContext.submissionId || practiceContext.homeworkId || 'solo';
    return `lisv2_draft_${studentId}_${testId}_${effectiveVersionId}_${draftScope}`;
  }, [
    studentId,
    testId,
    effectiveVersionId,
    practiceContext.mode,
    practiceContext.submissionId,
    practiceContext.homeworkId,
    practiceContext.courseId,
    practiceContext.moduleId,
    effectivePlacementId,
  ]);

  const courseDraftMeta = useMemo(() => {
    if (
      practiceContext.mode !== 'course_material' ||
      !effectivePlacementId ||
      !practiceContext.moduleId ||
      !effectiveVersionId
    ) {
      return undefined;
    }
    return {
      placementId: effectivePlacementId,
      moduleId: practiceContext.moduleId,
      pinnedVersionId: effectiveVersionId,
      ...(effectiveCourseAttemptId ? { courseAttemptId: effectiveCourseAttemptId } : {}),
      ...(courseStart
        ? {
            m4DraftAttachAllowed: courseStart.m4DraftAttachAllowed,
            supersededDraftVersion: courseStart.supersededDraftVersion,
          }
        : {}),
    };
  }, [
    practiceContext.mode,
    effectivePlacementId,
    practiceContext.moduleId,
    effectiveVersionId,
    effectiveCourseAttemptId,
    courseStart,
  ]);

  useEffect(() => {
    let cancelled = false;
    if (practiceContext.mode !== 'course_material' || !practiceContext.courseId || !effectiveVersionId) {
      setLegacyDraftNotice(null);
      return;
    }
    if (courseStart?.supersededDraftVersion) {
      setLegacyDraftNotice(
        'A newer version of this Course material is now active. Your earlier saved draft was kept locally and not overwritten.',
      );
      return;
    }
    const legacyKey = buildLegacyPreM4CourseDraftKey({
      studentId,
      testId,
      versionId: effectiveVersionId,
      courseId: practiceContext.courseId,
    });
    void storage
      .get(legacyKey)
      .then((legacyDraft) => {
        if (cancelled) return;
        setLegacyDraftNotice(
          legacyDraft
            ? 'An older unsaved draft from a previous version was kept locally and not auto-loaded into this placement.'
            : null,
        );
      })
      .catch(() => {
        if (!cancelled) setLegacyDraftNotice(null);
      });
    return () => {
      cancelled = true;
    };
  }, [
    practiceContext.mode,
    practiceContext.courseId,
    studentId,
    testId,
    effectiveVersionId,
    courseStart?.supersededDraftVersion,
  ]);

  return { draftStorageKey, courseDraftMeta, legacyDraftNotice };
}

export const ListeningV2PracticeHost: React.FC<ListeningV2PracticeHostProps> = ({
  testId,
  versionId,
  studentId,
  materialKind,
  candidateLabel,
  practiceContext,
  resolvedSettings,
  initialProjection = null,
  skipSoundCheck = false,
  audioReplaced = false,
  resolvePartAudioUrl,
  returnContext,
  onSubmitted,
  onExit,
}) => {
  const { navigateTo } = useAppNavigate();
  const { trackAction } = useFeatureTracking(FEATURE_IDS.testTaking);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const draftSubmissionIdRef = useRef<string | null>(null);

  const loadScope = useMemo(
    () => ({
      testId,
      versionId,
      studentId,
      mode: practiceContext.mode,
      homeworkId: practiceContext.homeworkId,
      submissionId: practiceContext.submissionId,
      courseId: practiceContext.courseId,
      moduleId: practiceContext.moduleId,
      placementId: practiceContext.placementId,
    }),
    [
      testId, versionId, studentId, practiceContext.mode, practiceContext.homeworkId,
      practiceContext.submissionId, practiceContext.courseId, practiceContext.moduleId, practiceContext.placementId,
    ],
  );
  const { projection, courseStart, status, errorMessage } = useListeningV2Projection(
    loadScope,
    materialKind,
    initialProjection,
  );
  const effectiveVersionId = courseStart?.versionId ?? versionId ?? '';
  const effectivePlacementId = courseStart?.placementId ?? practiceContext.placementId;
  const effectiveCourseAttemptId = courseStart?.courseAttemptId ?? practiceContext.courseAttemptId;
  const activeScope = useMemo(
    () => ({
      testId,
      versionId: effectiveVersionId,
      mode: practiceContext.mode,
      homeworkId: practiceContext.homeworkId,
      submissionId: practiceContext.submissionId,
      courseId: practiceContext.courseId,
      moduleId: practiceContext.moduleId,
      placementId: effectivePlacementId,
      courseAttemptId: effectiveCourseAttemptId,
    }),
    [
      testId, effectiveVersionId, practiceContext.mode, practiceContext.homeworkId,
      practiceContext.submissionId, practiceContext.courseId, practiceContext.moduleId,
      effectivePlacementId, effectiveCourseAttemptId,
    ],
  );
  const isHomework = practiceContext.mode === 'homework';
  const integrityV2 = useIntegrityAttempt();
  const antiCheatConfig = isHomework && integrityV2.mode === null ? (resolvedSettings?.antiCheat ?? null) : null;

  const integrity = useTestIntegrity({
    config: antiCheatConfig,
    context: isHomework ? 'homework' : 'solo',
    surface: 'listening-v2-practice-host',
    studentId,
    testId,
    homeworkId: practiceContext.homeworkId,
    submissionId: practiceContext.submissionId,
  });

  useAntiCopyPaste({
    enabled: Boolean(antiCheatConfig?.detectCopyPaste),
    containerRef: containerRef as React.RefObject<HTMLElement>,
    onEvent: integrity.addEvent,
    detectRightClick: Boolean(antiCheatConfig?.detectRightClick),
    detectKeyboardShortcuts: Boolean(antiCheatConfig?.detectKeyboardShortcuts),
  });

  const audioPolicy = useMemo(() => resolveAudioPolicy(resolvedSettings), [resolvedSettings]);
  const deliveryMode = useMemo(() => mapSubmitModeToDeliveryMode(practiceContext.mode), [practiceContext.mode]);
  const { draftStorageKey, courseDraftMeta, legacyDraftNotice } = useCourseDraftConfig({
    studentId, testId, effectiveVersionId, effectivePlacementId, effectiveCourseAttemptId, practiceContext, courseStart,
  });

  const handleDraftSubmissionIdReady = useCallback((subId: string) => {
    draftSubmissionIdRef.current = subId;
  }, []);

  const handleSubmit = useListeningV2Submission({
    testId,
    versionId: effectiveVersionId,
    practiceContext: activeScope,
    antiCheatConfig,
    integrity,
    draftSubmissionIdRef,
    returnContext,
    onSubmitted,
  });

  const handleExit = useCallback(
    async (action: ListeningV2ExitAction) => {
      if (
        action === 'discard' &&
        practiceContext.mode === 'course_material' &&
        practiceContext.courseId &&
        effectiveVersionId
      ) {
        const legacyKey = buildLegacyPreM4CourseDraftKey({
          studentId,
          testId,
          versionId: effectiveVersionId,
          courseId: practiceContext.courseId,
        });
        await storage.remove(legacyKey);
      }
      await studentResumeService.clearResume();

      trackAction('leaveTest', {
        surface: 'listening-v2-practice-host',
        testId,
        versionId: effectiveVersionId,
        mode: practiceContext.mode,
        exitAction: action,
      });

      if (onExit) {
        await onExit(action);
        return;
      }

      if (practiceContext.mode === 'course_material' && practiceContext.courseId) {
        navigateTo(
          'STUDENT_COURSE_DETAIL',
          { courseId: practiceContext.courseId },
          { replace: true },
        );
        return;
      }

      navigateTo('STUDENT_LIBRARY', undefined, { replace: true });
    },
    [
      effectiveVersionId,
      navigateTo,
      onExit,
      practiceContext.courseId,
      practiceContext.mode,
      studentId,
      testId,
      trackAction,
    ],
  );

  const resolveAudio = useCallback((part: ListeningV2StudentPart) => resolveListeningV2PartAudio(activeScope, part), [activeScope]);
  if (status !== 'ready' || !projection) return <ListeningLoadState status={status} errorMessage={errorMessage} />;

  return (
    <div ref={containerRef} data-testid="lisv2-practice-host">
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode={deliveryMode}
        audioPolicy={audioPolicy}
        candidateLabel={candidateLabel}
        draftStorageKey={draftStorageKey}
        courseDraftMeta={courseDraftMeta}
        onDraftSubmissionIdReady={handleDraftSubmissionIdReady}
        legacyDraftNotice={legacyDraftNotice}
        skipSoundCheck={skipSoundCheck}
        antiSelectClass={antiCheatConfig?.detectCopyPaste ? 'anti-select' : undefined}
        audioReplaced={audioReplaced}
        resolvePartAudioUrl={resolvePartAudioUrl ?? resolveAudio}
        onSubmit={handleSubmit}
        onExit={isHomework ? undefined : handleExit}
      />
    </div>
  );
};

export default ListeningV2PracticeHost;
