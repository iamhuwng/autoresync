import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from '../../modern';
import { FEATURE_IDS } from '../../../config/featureRegistry';
import { useFeatureTracking } from '../../../hooks/useFeatureTracking';
import { useNavigation } from '../../../hooks/useNavigation';
import { useTestIntegrity } from '../../../hooks/test/useTestIntegrity';
import { useAntiCopyPaste } from '../../../hooks/test/useAntiCopyPaste';
import { createListeningSoloDeliveryIssuer } from '../../../features/assessment/listening/runtime/solo/listeningSoloDeliveryClient';
import type { AntiCheatConfig } from '../../../types/integrity.types';
import type { ListeningV2StudentPart, ListeningV2StudentProjection } from '../../../services/listening-v2/listeningV2Projection.service';
import { getListeningV2StudentProjection } from '../../../services/listening-v2/listeningV2Repository.service';
import {
  submitListeningV2Attempt,
  type ListeningV2SubmitClientResponse,
  type ListeningV2SubmitMode,
} from '../../../services/listening-v2/listeningV2SubmitClient';
import { ListeningV2RuntimeShell } from './ListeningV2RuntimeShell';
import type {
  ListeningV2AudioPolicy,
  ListeningV2DeliveryMode,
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
}

export interface ListeningV2PracticeHostProps {
  readonly testId: string;
  readonly versionId: string;
  readonly studentId: string;
  readonly candidateLabel?: string;
  readonly practiceContext: ListeningV2PracticeHostContext;
  readonly resolvedSettings?: ListeningV2PracticeHostSettings;
  readonly initialProjection?: ListeningV2StudentProjection | null;
  readonly skipSoundCheck?: boolean;
  readonly audioReplaced?: boolean;
  readonly resolvePartAudioUrl?: (
    part: ListeningV2StudentPart,
  ) => Promise<string | null> | string | null;
  readonly onSubmitted?: (response: ListeningV2SubmitClientResponse) => void;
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

export const ListeningV2PracticeHost: React.FC<ListeningV2PracticeHostProps> = ({
  testId,
  versionId,
  studentId,
  candidateLabel,
  practiceContext,
  resolvedSettings,
  initialProjection = null,
  skipSoundCheck = false,
  audioReplaced = false,
  resolvePartAudioUrl,
  onSubmitted,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const operationIdRef = useRef<string>(
    `lisv2_op_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
  );

  const { navigateTo } = useNavigation('student');
  const { trackAction } = useFeatureTracking(FEATURE_IDS.testTaking);

  const [projection, setProjection] = useState<ListeningV2StudentProjection | null>(
    initialProjection,
  );
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(
    initialProjection ? 'ready' : 'loading',
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const isHomework = practiceContext.mode === 'homework';
  const antiCheatConfig = isHomework ? (resolvedSettings?.antiCheat ?? null) : null;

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

  useEffect(() => {
    if (initialProjection) {
      setProjection(initialProjection);
      setStatus('ready');
      setErrorMessage(null);
      return;
    }

    let cancelled = false;
    setStatus('loading');
    setErrorMessage(null);

    void getListeningV2StudentProjection(versionId)
      .then((loaded) => {
        if (cancelled) return;
        if (!loaded) {
          setStatus('error');
          setErrorMessage('This Listening V2 test version is unavailable.');
          return;
        }
        setProjection(loaded);
        setStatus('ready');
      })
      .catch((err) => {
        if (cancelled) return;
        setStatus('error');
        setErrorMessage(
          err instanceof Error && err.message
            ? err.message
            : 'Unable to load Listening V2 test.',
        );
      });

    return () => {
      cancelled = true;
    };
  }, [versionId, initialProjection]);

  const audioPolicy = useMemo(() => resolveAudioPolicy(resolvedSettings), [resolvedSettings]);
  const deliveryMode = useMemo(
    () => mapSubmitModeToDeliveryMode(practiceContext.mode),
    [practiceContext.mode],
  );

  const draftStorageKey = useMemo(() => {
    const scope =
      practiceContext.submissionId ||
      practiceContext.homeworkId ||
      practiceContext.courseId ||
      'solo';
    return `lisv2_draft_${studentId}_${testId}_${versionId}_${scope}`;
  }, [studentId, testId, versionId, practiceContext]);

  const handleSubmit = useCallback(
    async (payload: ListeningV2SubmitPayload) => {
      trackAction('submitListeningV2', {
        testId,
        versionId,
        mode: practiceContext.mode,
        autoSubmitted: payload.autoSubmitted === true,
      });

      const integrityReport = antiCheatConfig ? integrity.getIntegrityReport() : undefined;

      try {
        const response = await submitListeningV2Attempt({
          mode: practiceContext.mode,
          testId,
          versionId,
          operationId: operationIdRef.current,
          answers: payload.answers,
          homeworkId: practiceContext.homeworkId,
          submissionId: practiceContext.submissionId,
          courseId: practiceContext.courseId,
          moduleId: practiceContext.moduleId,
          timeElapsed: payload.elapsedSeconds,
          integrity: integrityReport as Record<string, unknown> | undefined,
        });

        toast.success('Listening test submitted.');
        if (onSubmitted) {
          onSubmitted(response);
        } else {
          navigateTo('RESULT_DETAIL', { resultId: response.resultId });
        }
      } catch (err) {
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Could not submit Listening test. Please try again.';
        toast.error(message);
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
      onSubmitted,
      navigateTo,
    ],
  );

  const defaultResolvePartAudioUrl = useCallback(
    async (part: ListeningV2StudentPart): Promise<string | null> => {
      const directUrl = part.audio?.streamUrl || part.audio?.audioUrl;
      if (directUrl) return directUrl;
      if (part.audio?.assetId) {
        try {
          const issuer = createListeningSoloDeliveryIssuer();
          const issued = await issuer.issue({
            assetId: part.audio.assetId,
            context: {
              runtime: 'trusted-server',
              callerUserId: studentId,
            },
            now: Date.now(),
            soloScope: {
              testId,
              versionId,
              studentId,
              mode: practiceContext.mode,
              homeworkId: practiceContext.homeworkId,
              submissionId: practiceContext.submissionId,
              courseId: practiceContext.courseId,
              moduleId: practiceContext.moduleId,
            },
          });
          return issued?.url ?? null;
        } catch {
          return null;
        }
      }
      return null;
    },
    [testId, versionId, studentId, practiceContext],
  );

  const effectiveResolvePartAudioUrl = resolvePartAudioUrl ?? defaultResolvePartAudioUrl;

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

  if (status === 'error' || !projection) {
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

  return (
    <div ref={containerRef} data-testid="lisv2-practice-host">
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode={deliveryMode}
        audioPolicy={audioPolicy}
        candidateLabel={candidateLabel}
        draftStorageKey={draftStorageKey}
        skipSoundCheck={skipSoundCheck}
        antiSelectClass={antiCheatConfig?.detectCopyPaste ? 'anti-select' : undefined}
        audioReplaced={audioReplaced}
        resolvePartAudioUrl={effectiveResolvePartAudioUrl}
        onSubmit={handleSubmit}
      />
    </div>
  );
};

export default ListeningV2PracticeHost;
