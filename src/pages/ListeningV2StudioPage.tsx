import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useNavigation } from '../hooks/useNavigation';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../config/featureRegistry';
import { DraftAudioChooser } from '../components/external-audio/DraftAudioChooser';
import {
  ListeningV2StudioShell,
  createBlankListeningV2Document,
} from '../components/listening-v2/studio';
import {
  createListeningV2Draft,
  duplicateListeningV2Draft,
  getListeningV2Draft,
  getListeningV2MaterialMetadata,
  listListeningV2Versions,
  publishListeningV2Draft,
  saveListeningV2Draft,
  type ListeningV2DraftRecord,
  type ListeningV2Visibility,
} from '../services/listening-v2/listeningV2Repository.service';
import type { ListeningV2Difficulty, ListeningV2Document } from '../types/listeningV2.types';
import '../components/listening-v2/studio/listeningV2Studio.css';

interface InitialListeningV2StudioMetadata {
  readonly title?: string;
  readonly description?: string;
  readonly difficulty?: string;
  readonly duration?: number;
  readonly tags?: readonly string[];
}

interface StudioLocationState {
  readonly initialMetadata?: InitialListeningV2StudioMetadata;
}

function normalizeDifficulty(raw?: string): ListeningV2Difficulty {
  if (raw === 'Beginner' || raw === 'Intermediate' || raw === 'Advanced') {
    return raw;
  }
  return 'Intermediate';
}

export default function ListeningV2StudioPage() {
  const { testId } = useParams<{ testId?: string }>();
  const location = useLocation();
  const { user } = useAuth();
  const { navigateTo } = useNavigation('teacher');
  const { trackAction } = useFeatureTracking(FEATURE_IDS.listeningV2Studio);

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [draft, setDraft] = useState<ListeningV2DraftRecord | null>(null);
  const [visibility, setVisibility] = useState<ListeningV2Visibility>('private');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const creationRequestRef = useRef<{
    key: string;
    promise: Promise<ListeningV2DraftRecord>;
  } | null>(null);
  const draftTestIdRef = useRef<string | null>(null);
  draftTestIdRef.current = draft?.testId ?? null;

  useEffect(() => {
    let cancelled = false;
    const ownerId = user?.uid;

    if (!ownerId) {
      setStatus('error');
      setErrorMessage('Sign in as a teacher to open Listening V2 Studio.');
      return () => {
        cancelled = true;
      };
    }

    // Already loaded this exact draft (e.g. right after create or Keep as copy)
    if (testId && draftTestIdRef.current === testId) {
      setStatus('ready');
      return () => {
        cancelled = true;
      };
    }

    async function loadOrCreate() {
      setStatus('loading');
      setErrorMessage(null);
      try {
        if (testId) {
          const [existing, meta] = await Promise.all([
            getListeningV2Draft(testId),
            getListeningV2MaterialMetadata(testId).catch(() => null),
          ]);
          if (cancelled) return;
          if (!existing) {
            setStatus('error');
            setErrorMessage('This Listening V2 test draft could not be found.');
            return;
          }
          setDraft(existing);
          setVisibility(meta?.visibility === 'public' ? 'public' : 'private');
          setStatus('ready');
          return;
        }

        const creationKey = `${ownerId}:${location.key}`;
        if (creationRequestRef.current?.key !== creationKey) {
          const state = (location.state ?? null) as StudioLocationState | null;
          const meta = state?.initialMetadata;
          const blankDoc = createBlankListeningV2Document(
            meta?.title?.trim() || 'Untitled Listening Test',
          );
          const initialDoc: ListeningV2Document = {
            ...blankDoc,
            description: meta?.description?.trim() ?? blankDoc.description,
            difficulty: normalizeDifficulty(meta?.difficulty),
            durationMinutes:
              typeof meta?.duration === 'number' && meta.duration > 0
                ? meta.duration
                : blankDoc.durationMinutes,
            tags: Array.isArray(meta?.tags) ? [...meta.tags] : blankDoc.tags,
          };
          creationRequestRef.current = {
            key: creationKey,
            promise: createListeningV2Draft({ ownerId: ownerId!, document: initialDoc }),
          };
        }

        const created = await creationRequestRef.current.promise;
        if (cancelled) return;
        draftTestIdRef.current = created.testId;
        setDraft(created);
        setStatus('ready');
        navigateTo(
          'TEACHER_LISTENING_V2_DRAFT',
          { testId: created.testId },
          { replace: true, reason: 'listening_v2_draft_created' },
        );
      } catch (err) {
        if (cancelled) return;
        setStatus('error');
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to load Listening V2 Studio.',
        );
      }
    }

    void loadOrCreate();
    return () => {
      cancelled = true;
    };
  }, [testId, user?.uid, navigateTo, location.key, location.state]);

  const handleBackToMaterials = useCallback(() => {
    navigateTo('LOBBY', {}, { reason: 'listening_v2_studio_back' });
  }, [navigateTo]);

  const handleSaveDraft = useCallback(
    async (doc: ListeningV2Document, expectedRevision: number) => {
      if (!draft || !user?.uid) {
        throw new Error('Cannot save draft without an active teacher session.');
      }
      const saved = await saveListeningV2Draft({
        testId: draft.testId,
        ownerId: user.uid,
        expectedRevision,
        document: doc,
      });
      setDraft(saved);
      return saved;
    },
    [draft, user?.uid],
  );

  const handleDuplicateAsCopy = useCallback(
    async (doc: ListeningV2Document) => {
      if (!user?.uid) {
        throw new Error('Cannot duplicate draft without an active teacher session.');
      }
      const copied = await duplicateListeningV2Draft({
        sourceDocument: doc,
        ownerId: user.uid,
      });
      draftTestIdRef.current = copied.testId;
      setDraft(copied);
      navigateTo(
        'TEACHER_LISTENING_V2_DRAFT',
        { testId: copied.testId },
        { replace: true, reason: 'listening_v2_conflict_copy' },
      );
      return copied;
    },
    [user?.uid, navigateTo],
  );

  const handlePublishDraft = useCallback(
    async (nextVisibility: ListeningV2Visibility) => {
      if (!draft || !user?.uid) {
        throw new Error('Cannot publish without an active teacher session.');
      }
      const result = await publishListeningV2Draft({
        testId: draft.testId,
        ownerId: user.uid,
        visibility: nextVisibility,
      });
      setVisibility(nextVisibility);
      setDraft((prev) =>
        prev
          ? {
              ...prev,
              revision: prev.revision + 1,
              publishedVersionId: result.version.versionId,
              publishedVersionNumber: result.version.versionNumber,
              updatedAt: result.version.publishedAt,
            }
          : prev,
      );
      return result;
    },
    [draft, user?.uid],
  );

  const handleListVersions = useCallback(async () => {
    if (!draft) return [];
    return listListeningV2Versions(draft.testId);
  }, [draft]);

  if (status === 'loading') {
    return (
      <div className="lisv2-studio-root" data-testid="lisv2-studio-loading">
        <div className="lisv2-studio-backdrop" style={{ position: 'static', background: 'transparent' }}>
          <div className="lisv2-studio-empty">
            <h2>Opening Listening V2 Studio…</h2>
            <p>Preparing your parts, audio desk, and question groups.</p>
          </div>
        </div>
      </div>
    );
  }

  if (status === 'error' || !draft) {
    return (
      <div className="lisv2-studio-root" data-testid="lisv2-studio-error">
        <div className="lisv2-studio-backdrop" style={{ position: 'static', background: 'transparent' }}>
          <div className="lisv2-studio-empty">
            <h2>Unable to open Listening V2 Studio</h2>
            <p>{errorMessage ?? 'The requested draft could not be loaded.'}</p>
            <button
              type="button"
              className="lisv2-studio-btn lisv2-studio-btn-primary"
              onClick={handleBackToMaterials}
            >
              Back to Materials
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <ListeningV2StudioShell
      key={draft.testId}
      testId={draft.testId}
      initialDraft={draft}
      initialVisibility={visibility}
      onBackToMaterials={handleBackToMaterials}
      onSaveDraft={handleSaveDraft}
      onDuplicateAsCopy={handleDuplicateAsCopy}
      onPublishDraft={handlePublishDraft}
      onListVersions={handleListVersions}
      onTrackAction={trackAction}
      renderExternalAudioChooser={({ partId, value, onChange }) => (
        <DraftAudioChooser
          testType="ielts-listening"
          draftId={draft.testId}
          sectionId={partId}
          value={value?.externalAudio}
          onChange={(externalAudio) => {
            if (externalAudio) {
              onChange({
                ...value,
                audioUrl: '',
                assetId: externalAudio.assetId,
                externalAudio,
              });
              return;
            }
            const preservedUrl = value?.audioUrl?.trim() ?? '';
            if (!preservedUrl) {
              onChange(undefined);
              return;
            }
            const { externalAudio: _ext, assetId: _asset, ...rest } = value ?? {};
            onChange({
              ...rest,
              audioUrl: preservedUrl,
            });
          }}
          track={(action) => trackAction(action)}
        />
      )}
    />
  );
}
