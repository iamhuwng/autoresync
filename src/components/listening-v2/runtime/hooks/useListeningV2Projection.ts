import { useEffect, useState } from 'react';
import { storage } from '../../../../core/platform/storage';
import {
  buildListeningV2CourseDraftKey,
  isCourseSessionReloadError,
} from '../../../../services/listening-v2/listeningV2CoursePlacement.service';
import {
  loadListeningV2PartProjection,
  startListeningV2CourseAttemptClient,
  type ListeningV2CourseStartResponse,
} from '../../../../services/listening-v2/listeningV2DeliveryClient';
import type { ListeningV2StudentProjection } from '../../../../services/listening-v2/listeningV2Projection.service';
import { getListeningV2StudentProjection } from '../../../../services/listening-v2/listeningV2Repository.service';
import type { ListeningV2SubmitMode } from '../../../../services/listening-v2/listeningV2SubmitClient';
import type { ListeningV2PublishedMaterialKind } from '../../../../types/listeningV2.types';
import type { ListeningV2DraftEnvelope } from '../listeningV2Runtime.types';

export interface ListeningProjectionLoadScope {
  readonly testId: string;
  readonly versionId?: string;
  readonly studentId: string;
  readonly mode: ListeningV2SubmitMode;
  readonly homeworkId?: string;
  readonly submissionId?: string;
  readonly courseId?: string;
  readonly moduleId?: string;
  readonly placementId?: string;
}

function isMatchingM4CourseDraft(
  saved: ListeningV2DraftEnvelope | null | undefined,
  placementId: string,
  moduleId: string,
): saved is ListeningV2DraftEnvelope & { draftSubmissionId: string; pinnedVersionId: string } {
  return Boolean(
    saved &&
      saved.version === 1 &&
      saved.clientVersion === 'm4' &&
      !saved.courseAttemptId &&
      saved.placementId === placementId &&
      saved.moduleId === moduleId &&
      typeof saved.draftSubmissionId === 'string' &&
      saved.draftSubmissionId.trim() &&
      typeof saved.pinnedVersionId === 'string' &&
      saved.pinnedVersionId.trim(),
  );
}

async function readM4CourseDraftHint(input: {
  readonly studentId: string;
  readonly testId: string;
  readonly versionId?: string;
  readonly courseId: string;
  readonly moduleId: string;
  readonly placementId?: string;
}): Promise<{ m4DraftSubmissionId?: string; m4DraftVersionId?: string }> {
  if (!input.placementId) return {};
  try {
    if (input.versionId) {
      const exactKey = buildListeningV2CourseDraftKey({
        studentId: input.studentId,
        testId: input.testId,
        versionId: input.versionId,
        courseId: input.courseId,
        placementId: input.placementId,
      });
      const exact = await storage.get<ListeningV2DraftEnvelope>(exactKey);
      if (isMatchingM4CourseDraft(exact, input.placementId, input.moduleId)) {
        return {
          m4DraftSubmissionId: exact.draftSubmissionId,
          m4DraftVersionId: exact.pinnedVersionId,
        };
      }
    }

    // Cross-version fallback (e.g. unpinned Master republished v1 -> v2 before reload):
    // scan placement-scoped keys for this exact (studentId, testId, courseId, placementId).
    const prefix = `lisv2_draft_${input.studentId}_${input.testId}_`;
    const suffix = `_course_${input.courseId}_pl_${input.placementId}`;
    const allKeys = await storage.keys();
    for (const candidateKey of allKeys) {
      if (!candidateKey.startsWith(prefix) || !candidateKey.endsWith(suffix)) continue;
      const saved = await storage.get<ListeningV2DraftEnvelope>(candidateKey);
      if (isMatchingM4CourseDraft(saved, input.placementId, input.moduleId)) {
        return {
          m4DraftSubmissionId: saved.draftSubmissionId,
          m4DraftVersionId: saved.pinnedVersionId,
        };
      }
    }
  } catch {
    // Ignore storage read errors when probing optional M4 draft hint.
  }
  return {};
}

export function useListeningV2Projection(
  scope: ListeningProjectionLoadScope,
  materialKind: ListeningV2PublishedMaterialKind | undefined,
  initialProjection: ListeningV2StudentProjection | null,
) {
  const [projection, setProjection] = useState<ListeningV2StudentProjection | null>(
    initialProjection,
  );
  const [courseStart, setCourseStart] = useState<ListeningV2CourseStartResponse | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error' | 'reload_required'>(
    initialProjection ? 'ready' : 'loading',
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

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
    setCourseStart(null);

    const run = async () => {
      if (scope.mode === 'course_material' && scope.courseId && scope.moduleId) {
        const draftHint = await readM4CourseDraftHint({
          studentId: scope.studentId,
          testId: scope.testId,
          versionId: scope.versionId,
          courseId: scope.courseId,
          moduleId: scope.moduleId,
          placementId: scope.placementId,
        });
        const started = await startListeningV2CourseAttemptClient({
          courseId: scope.courseId,
          moduleId: scope.moduleId,
          materialId: scope.testId,
          placementId: scope.placementId,
          ...draftHint,
        });
        if (cancelled) return;
        setCourseStart(started);
        setProjection(started.projection);
        setStatus('ready');
        return;
      }

      if (!scope.versionId) {
        throw new Error('This Listening V2 test version is unavailable.');
      }
      const deliveryScope = { ...scope, versionId: scope.versionId };
      const loaded =
        materialKind === 'listening-v2-part'
          ? await loadListeningV2PartProjection(deliveryScope)
          : await getListeningV2StudentProjection(scope.versionId).catch((err) => {
              if (scope.mode === 'homework') {
                return loadListeningV2PartProjection(deliveryScope);
              }
              throw err;
            });
      if (cancelled) return;
      if (!loaded) {
        setStatus('error');
        setErrorMessage('This Listening V2 test version is unavailable.');
        return;
      }
      setProjection(loaded);
      setStatus('ready');
    };

    void run().catch((err) => {
      if (cancelled) return;
      const reload = isCourseSessionReloadError(err);
      if (reload) {
        setStatus('reload_required');
        setErrorMessage(reload.message);
        return;
      }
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
  }, [scope, materialKind, initialProjection]);

  return { projection, courseStart, status, errorMessage };
}
