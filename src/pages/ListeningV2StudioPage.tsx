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
  type ListeningV2ExternalResyncPayload,
} from '../components/listening-v2/studio';
import { isListeningV2DraftDirtySincePublish } from '../components/listening-v2/studio/listeningV2DocumentCompare';
import { RevisionConflictModal } from '../components/listening-v2/studio/ListeningV2StudioModals';
import { ListeningV2UpdateReferencesModal } from '../components/listening-v2/studio/ListeningV2UpdateReferencesModal';
import {
  discoverOutdatedListeningPartReferences,
  type ListeningPartReferenceDiscoveryResult,
} from '../services/listening-v2/listeningV2ReferenceUpdate.service';
import {
  createListeningV2Draft,
  duplicateListeningV2Draft,
  getListeningV2Draft,
  getListeningV2MaterialMetadata,
  getListeningV2PublishedVersion,
  listListeningV2Versions,
  openOrCreateListeningV2PartDraft,
  publishListeningV2Draft,
  resyncListeningV2MasterDraft,
  resyncListeningV2PartDraft,
  saveListeningV2Draft,
  type ListeningV2DraftRecord,
  type ListeningV2Visibility,
} from '../services/listening-v2/listeningV2Repository.service';
import { createMasterDraftFromSinglePart } from '../services/listening-v2/listeningV2ArchiveClient';
import { toast } from '../components/modern';
import {
  extractListeningV2PartPackage,
  type ListeningV2PartRef,
} from '../services/listening-v2/listeningV2PartPackages.service';
import { insertLibraryPartIntoSlot } from '../services/listening-v2/listeningV2PartAssembly.service';
import type {
  ListeningV2Difficulty,
  ListeningV2Document,
  ListeningV2MaterialKind,
} from '../types/listeningV2.types';
import '../components/listening-v2/studio/listeningV2Studio.css';

interface InitialListeningV2StudioMetadata {
  readonly title?: string;
  readonly description?: string;
  readonly difficulty?: string;
  readonly duration?: number;
  readonly tags?: readonly string[];
}

interface StudioLocationState {
  readonly listeningV2StudioKind?: 'scratch';
  readonly initialMetadata?: InitialListeningV2StudioMetadata;
  readonly openImport?: 'external' | 'in-app';
}

function parseImportDeepLink(
  search: string,
  state: StudioLocationState | null,
): 'external' | 'in-app' | false {
  const param = new URLSearchParams(search).get('import')?.trim().toLowerCase();
  if (param === 'in-app' || param === 'inapp') return 'in-app';
  if (param === '1' || param === 'true' || param === 'external') return 'external';
  if (state?.openImport === 'external' || state?.openImport === 'in-app') return state.openImport;
  return false;
}

function normalizeDifficulty(raw?: string): ListeningV2Difficulty {
  if (raw === 'Beginner' || raw === 'Intermediate' || raw === 'Advanced') {
    return raw;
  }
  return 'Intermediate';
}

interface DivergedMasterConflict {
  expectedRevision: number;
  actualRevision: number;
  remoteDraft: ListeningV2DraftRecord;
  upgradedSlots?: readonly number[];
}

function buildDivergedMasterConflict(
  existing: ListeningV2DraftRecord,
  published: NonNullable<Awaited<ReturnType<typeof getListeningV2PublishedVersion>>>,
  priorPublished: Awaited<ReturnType<typeof getListeningV2PublishedVersion>>,
): DivergedMasterConflict {
  const refBySlot = new Map((published.partRefs ?? []).map((r) => [r.slot, r]));
  const priorRefBySlot = new Map((priorPublished?.partRefs ?? []).map((r) => [r.slot, r]));
  const hydratedWithPins: ListeningV2Document = {
    ...published.document,
    parts: published.document.parts.map((part) => {
      const slotRef = refBySlot.get(part.partNumber);
      if (!slotRef) return part;
      const sourceKey = encodeURIComponent(part.partId).replace(/[.!~*'()_]/gu, (ch) =>
        `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
      const isDerived = slotRef.partMaterialId === `${existing.testId}_part_${sourceKey}`;
      const existingPin = existing.document.parts[part.partNumber - 1]?.libraryPin;
      if (!isDerived || existingPin) {
        return {
          ...part,
          libraryPin: { partMaterialId: slotRef.partMaterialId, versionId: slotRef.versionId },
        };
      }
      return part;
    }) as unknown as ListeningV2Document['parts'],
  };
  const upgradedSlots = (published.partRefs ?? [])
    .filter((r) => priorRefBySlot.get(r.slot)?.versionId !== r.versionId)
    .map((r) => r.slot);
  return {
    expectedRevision: existing.revision,
    actualRevision: existing.revision + 1,
    remoteDraft: {
      ...existing,
      document: hydratedWithPins,
      revision: existing.revision + 1,
      publishedVersionId: published.versionId,
      publishedVersionNumber: published.versionNumber,
      updatedAt: published.publishedAt,
    },
    upgradedSlots,
  };
}

const MACOS_SPINNER_SPOKES = Array.from({ length: 12 }, (_, idx) => idx);

function ListeningV2StudioLoadingIndicator() {
  return (
    <div
      className="lisv2-studio-root lisv2-loading-stage"
      data-studio-theme="light"
      data-testid="lisv2-studio-loading"
      role="status"
      aria-label="Loading Listening V2 Studio"
    >
      <svg
        className="lisv2-macos-spinner"
        viewBox="0 0 28 28"
        width="28"
        height="28"
        aria-hidden="true"
      >
        {MACOS_SPINNER_SPOKES.map((index) => (
          <rect
            key={index}
            className="lisv2-macos-spinner-spoke"
            x="12.75"
            y="1.5"
            width="2.5"
            height="6.75"
            rx="1.25"
            ry="1.25"
            fill="currentColor"
            transform={`rotate(${index * 30} 14 14)`}
            style={{ animationDelay: `${-((12 - index) * 0.08).toFixed(2)}s` }}
          />
        ))}
      </svg>
    </div>
  );
}

export default function ListeningV2StudioPage() {
  const { testId } = useParams<{ testId?: string }>();
  const location = useLocation();
  const { user } = useAuth();
  const { navigateTo } = useNavigation('teacher');
  const { trackAction } = useFeatureTracking(FEATURE_IDS.listeningV2Studio);

  const [status, setStatus] = useState<'loading' | 'ready' | 'error' | 'archived'>('loading');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [draft, setDraft] = useState<ListeningV2DraftRecord | null>(null);
  const [materialKind, setMaterialKind] = useState<ListeningV2MaterialKind | undefined>(undefined);
  const [partRefs, setPartRefs] = useState<readonly ListeningV2PartRef[] | undefined>(undefined);
  const [visibility, setVisibility] = useState<ListeningV2Visibility>('private');
  const [initialDirtySincePublish, setInitialDirtySincePublish] = useState<boolean>(false);
  const [externalResync, setExternalResync] = useState<ListeningV2ExternalResyncPayload | null>(null);
  const resyncTokenRef = useRef<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [divergedConflict, setDivergedConflict] = useState<{
    expectedRevision: number;
    actualRevision: number;
    remoteDraft: ListeningV2DraftRecord;
    upgradedSlots?: readonly number[];
  } | null>(null);
  const [resyncBusy, setResyncBusy] = useState(false);
  const [refUpdateDiscovery, setRefUpdateDiscovery] = useState<ListeningPartReferenceDiscoveryResult | null>(null);
  const pendingLobbyReturnAfterRefUpdateRef = useRef<boolean>(false);
  const creationRequestRef = useRef<{
    key: string;
    promise: Promise<ListeningV2DraftRecord>;
  } | null>(null);
  const draftTestIdRef = useRef<string | null>(null);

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
      draftTestIdRef.current = null;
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
          const metadataRequest = getListeningV2MaterialMetadata(testId);
          const draftRequest = (location.state as StudioLocationState | null)?.listeningV2StudioKind === 'scratch'
            ? Promise.resolve(getListeningV2Draft(testId)).then((value) => ({ value, error: null as unknown }))
              .catch((error: unknown) => ({ value: null, error }))
            : null;
          const meta = await metadataRequest;
          if (cancelled) return;
          if (meta?.state === 'archived' && meta.materialKind !== 'listening-v2-part') {
            setStatus('archived');
            return;
          }
          const collectionDraft = meta?.materialKind === 'listening-v2-full-test' && meta.state === 'draft';
          const publishedMaster = meta?.state === 'published' && meta.materialKind !== 'listening-v2-part';
          if (publishedMaster || collectionDraft) {
            navigateTo('LOBBY', {}, {
              replace: true,
              state: { editListeningV2MasterId: testId, ...(collectionDraft ? { editListeningV2MasterMode: 'draft' } : {}) },
              reason: collectionDraft ? 'listening_v2_collection_draft_redirects_to_master_editor' : 'listening_v2_published_master_redirects_to_master_editor',
            });
            return;
          }
          if (meta?.materialKind === 'listening-v2-part') {
            const { draft: partDraft, metadata: partMeta, divergedLatestDraft } = await openOrCreateListeningV2PartDraft({
              partMaterialId: testId,
              ownerId: ownerId!,
            });
            if (cancelled) return;
            setDraft(partDraft);
            setMaterialKind('listening-v2-part');
            setInitialDirtySincePublish(false);
            setExternalResync(null);
            setDivergedConflict(divergedLatestDraft ? {
              expectedRevision: partDraft.revision,
              actualRevision: divergedLatestDraft.revision,
              remoteDraft: divergedLatestDraft,
            } : null);
            setPartRefs(undefined);
            setVisibility(partMeta.visibility === 'public' ? 'public' : 'private');
            setStatus('ready');

            // Hydrate published comparison in the background so Studio opens without waiting on a 3rd round-trip.
            const partPublishedId = partMeta.latestVersionId ?? partDraft.publishedVersionId;
            if (partPublishedId) {
              void Promise.resolve(getListeningV2PublishedVersion(partPublishedId))
                .catch(() => null)
                .then((partPublished) => {
                  if (cancelled) return;
                  setInitialDirtySincePublish(
                    isListeningV2DraftDirtySincePublish(partDraft.document, partPublished?.document),
                  );
                });
            }
            return;
          }
          const draftResult = draftRequest ? await draftRequest : { value: await getListeningV2Draft(testId), error: null };
          if (cancelled) return;
          if (draftResult.error) throw draftResult.error;
          const existing = draftResult.value;
          if (!existing) {
            setStatus('error');
            setErrorMessage('This Listening V2 test draft could not be found.');
            return;
          }
          if (!meta && existing.publishedVersionId) {
            throw new Error('Listening V2 material status is unavailable. Retry loading before editing.');
          }
          setDraft(existing);
          setMaterialKind(
            meta?.materialKind
              ?? (existing.publishedVersionId ? 'listening-v2-full-test' : 'listening-v2-draft'),
          );
          setInitialDirtySincePublish(false);
          setExternalResync(null);
          setPartRefs(undefined);
          setVisibility(meta?.visibility === 'public' ? 'public' : 'private');
          setDivergedConflict(null);
          setStatus('ready');

          // Hydrate published-version badge, partRefs, and divergence check in the background.
          const latestPublishedId = meta?.latestVersionId ?? existing.publishedVersionId;
          if (latestPublishedId) {
            void Promise.all([
              Promise.resolve(getListeningV2PublishedVersion(latestPublishedId)).catch(() => null),
              existing.publishedVersionId && existing.publishedVersionId !== latestPublishedId
                ? Promise.resolve(getListeningV2PublishedVersion(existing.publishedVersionId)).catch(() => null)
                : Promise.resolve(null),
            ]).then(([published, priorPublished]) => {
              if (cancelled) return;
              setInitialDirtySincePublish(
                isListeningV2DraftDirtySincePublish(existing.document, published?.document, {
                  masterTestId: existing.testId,
                  publishedPartRefs: published?.partRefs,
                }),
              );
              setPartRefs(published?.partRefs);
              if (
                meta?.state === 'published' &&
                meta.latestVersionId &&
                existing.publishedVersionId &&
                meta.latestVersionId !== existing.publishedVersionId &&
                published
              ) {
                setDivergedConflict(buildDivergedMasterConflict(existing, published, priorPublished));
              }
            });
          }
          return;
        }

        const creationKey = `${ownerId}:${location.key}`;
        if (creationRequestRef.current?.key !== creationKey) {
          const state = (location.state ?? null) as StudioLocationState | null;
          const meta = state?.initialMetadata;
          const isPartIntent = new URLSearchParams(location.search).get('intent') === 'part';
          const blankDoc = createBlankListeningV2Document(
            meta?.title?.trim() || (isPartIntent ? 'Untitled Listening Part' : 'Untitled Listening Test'),
          );
          const initialDoc: ListeningV2Document = {
            ...blankDoc,
            description: meta?.description?.trim() ?? blankDoc.description,
            difficulty: normalizeDifficulty(meta?.difficulty),
            durationMinutes:
              typeof meta?.duration === 'number' && meta.duration > 0
                ? meta.duration
                : isPartIntent
                  ? 10
                  : blankDoc.durationMinutes,
            tags: Array.isArray(meta?.tags) ? [...meta.tags] : blankDoc.tags,
            ...(isPartIntent ? { ieltsPartType: 1 as const } : {}),
          };
          creationRequestRef.current = {
            key: creationKey,
            promise: createListeningV2Draft({ ownerId: ownerId!, document: initialDoc }),
          };
        }

        const created = await creationRequestRef.current.promise;
        if (cancelled) return;
        const openImport = parseImportDeepLink(location.search, (location.state ?? null) as StudioLocationState | null);
        draftTestIdRef.current = created.testId;
        setDraft(created);
        setMaterialKind('listening-v2-draft');
        setInitialDirtySincePublish(false);
        setExternalResync(null);
        setStatus('ready');
        navigateTo(
          'TEACHER_LISTENING_V2_DRAFT',
          { testId: created.testId },
          {
            replace: true,
            reason: 'listening_v2_draft_created',
            ...(openImport ? { state: { openImport } } : {}),
          },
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
  }, [testId, user?.uid, navigateTo, location.key, location.search, location.state, loadAttempt]);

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
      setInitialDirtySincePublish(false);
      setExternalResync(null);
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
    async (
      nextVisibility: ListeningV2Visibility,
      expectedRevision: number,
      options?: { readonly publishDerivedPartsPublic?: boolean },
    ) => {
      if (!draft || !user?.uid) {
        throw new Error('Cannot publish without an active teacher session.');
      }
      pendingLobbyReturnAfterRefUpdateRef.current = false;
      const result = await publishListeningV2Draft({
        testId: draft.testId,
        ownerId: user.uid,
        expectedRevision,
        visibility: nextVisibility,
        ...(options?.publishDerivedPartsPublic ? { publishDerivedPartsPublic: true } : {}),
      });
      setVisibility(nextVisibility);
      if (result.materialKind) {
        setMaterialKind(result.materialKind);
      }
      if (result.version.partRefs) {
        setPartRefs(result.version.partRefs);
      }
      setDraft((prev) =>
        prev
          ? {
              ...prev,
              document: result.materialKind === 'listening-v2-part' ? result.version.document : prev.document,
              revision: expectedRevision + 1,
              publishedVersionId: result.version.versionId,
              publishedVersionNumber: result.version.versionNumber,
              updatedAt: result.version.publishedAt,
            }
          : prev,
      );
      if (result.materialKind === 'listening-v2-part' && result.version.versionNumber >= 2) {
        try {
          const found = await discoverOutdatedListeningPartReferences({
            ownerId: user.uid,
            partMaterialId: draft.testId,
            newVersionId: result.version.versionId,
            newVersionNumber: result.version.versionNumber,
            newTitle: result.version.document.title,
          });
          if (found.targets.length > 0) {
            pendingLobbyReturnAfterRefUpdateRef.current = true;
            setRefUpdateDiscovery(found);
          }
        } catch {
          // Reference discovery errors should never block closing Studio after publish.
        }
      }
      return result;
    },
    [draft, user?.uid],
  );

  const handlePublishSuccess = useCallback(() => {
    if (pendingLobbyReturnAfterRefUpdateRef.current) {
      return;
    }
    navigateTo('LOBBY', {}, { replace: true, reason: 'listening_v2_studio_publish_success' });
  }, [navigateTo]);

  const handleListVersions = useCallback(async () => {
    if (!draft) return [];
    return listListeningV2Versions(draft.testId);
  }, [draft]);

  if (status === 'loading' || (status === 'ready' && testId && draft?.testId !== testId)) {
    return <ListeningV2StudioLoadingIndicator />;
  }

  if (status === 'error' || status === 'archived' || !draft) {
    return (
      <div className="lisv2-studio-root" data-testid="lisv2-studio-error">
        <div className="lisv2-studio-backdrop" style={{ position: 'static', background: 'transparent' }}>
          <div className="lisv2-studio-empty">
            <h2>{status === 'archived' ? 'This Listening V2 Master is archived' : 'Unable to open Listening V2 Studio'}</h2>
            <p>{status === 'archived' ? 'Archived Masters cannot be edited.' : errorMessage ?? 'The requested draft could not be loaded.'}</p>
            {status === 'error' && testId && (
              <button type="button" className="lisv2-studio-btn" onClick={() => {
                trackAction('listening_v2_studio_load_retried', { testId });
                setLoadAttempt((attempt) => attempt + 1);
              }}>
                Retry loading
              </button>
            )}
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

  const scopeMode =
    materialKind === 'listening-v2-part'
    || (materialKind !== 'listening-v2-full-test' && draft.document.ieltsPartType !== undefined)
      ? 'part'
      : 'full-test';

  const initialOpenImport = parseImportDeepLink(
    location.search,
    (location.state ?? null) as StudioLocationState | null,
  );

  return (
    <>
      <ListeningV2StudioShell
        key={draft.testId}
        testId={draft.testId}
        ownerId={user?.uid}
        scopeMode={scopeMode}
        materialKind={materialKind}
        initialPartRefs={partRefs}
        initialDraft={draft}
        initialDirtySincePublish={initialDirtySincePublish}
        externalResync={externalResync}
        initialVisibility={visibility}
        initialOpenImport={initialOpenImport}
        onBackToMaterials={handleBackToMaterials}
        onSaveDraft={handleSaveDraft}
        onDuplicateAsCopy={handleDuplicateAsCopy}
        onPublishDraft={handlePublishDraft}
        onPublishSuccess={handlePublishSuccess}
        onListVersions={handleListVersions}
        onTrackAction={trackAction}
        onBuildFullTestFromPart={
          scopeMode === 'part' && draft.publishedVersionId && user?.uid
            ? async () => {
              try {
                const newMasterTestId = await createMasterDraftFromSinglePart({
                  ownerId: user.uid,
                  partMaterialId: draft.testId,
                  versionId: draft.publishedVersionId!,
                });
                trackAction('listening_v2_build_full_test_from_part', {
                  partMaterialId: draft.testId,
                  newMasterTestId,
                });
                toast.success('Created a new Full Test draft with this Listening Part.');
                navigateTo('TEACHER_LISTENING_V2_DRAFT', { testId: newMasterTestId }, {
                  reason: 'build_full_test_from_part', state: { listeningV2StudioKind: 'scratch' },
                });
              } catch (err) {
                toast.error(err instanceof Error ? err.message : 'Could not build Full Test from this Part.');
              }
            }
            : undefined
        }
        renderExternalAudioChooser={({ partId, value, openTriggerToken, onChange }) => (
          <DraftAudioChooser
            testType="ielts-listening"
            draftId={draft.testId}
            sectionId={partId}
            value={value?.externalAudio}
            hideInlinePlayer
            openTriggerToken={openTriggerToken}
            onChange={(externalAudio) => {
              if (externalAudio) {
                const { streamUrl: _oldStream, ...playbackSettings } = value ?? {};
                onChange({
                  ...playbackSettings,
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
      <RevisionConflictModal
        conflict={divergedConflict}
        busy={resyncBusy}
        onKeepAsCopy={() => {
          setResyncBusy(true);
          void handleDuplicateAsCopy(draft.document).finally(() => {
            setResyncBusy(false);
            setDivergedConflict(null);
          });
        }}
        onReloadLatest={() => {
          if (!divergedConflict || !user?.uid) return;
          setResyncBusy(true);
          const op = materialKind === 'listening-v2-part'
            ? resyncListeningV2PartDraft({
                partMaterialId: draft.testId,
                ownerId: user.uid,
                nextDraft: divergedConflict.remoteDraft,
              })
            : resyncListeningV2MasterDraft({
                masterId: draft.testId,
                ownerId: user.uid,
                expectedRevision: draft.revision,
                nextDraft: divergedConflict.remoteDraft,
              });
          void op.then((synced) => {
            setDraft(synced);
            resyncTokenRef.current += 1;
            setExternalResync({
              token: resyncTokenRef.current,
              draft: synced,
              dirtySincePublish: false,
            });
            setDivergedConflict(null);
            toast.info('Reloaded latest published version.');
          }).catch((err) => {
            toast.error(err instanceof Error ? err.message : 'Could not reload latest version.');
          }).finally(() => setResyncBusy(false));
        }}
        onApplyUpgradedSlot={
          materialKind !== 'listening-v2-part' && divergedConflict && user?.uid
            ? () => {
                setResyncBusy(true);
                let mergedDoc = draft.document;
                const latestDoc = divergedConflict.remoteDraft.document;
                const upgradedSlotSet = new Set(divergedConflict.upgradedSlots ?? []);
                for (const refEntry of partRefs ?? []) {
                  const localSlot = mergedDoc.parts[refEntry.slot - 1];
                  const latestSlot = latestDoc.parts[refEntry.slot - 1];
                  const pinChanged =
                    localSlot?.libraryPin?.partMaterialId === refEntry.partMaterialId &&
                    localSlot.libraryPin.versionId !== refEntry.versionId;
                  if (latestSlot && (upgradedSlotSet.has(refEntry.slot) || pinChanged)) {
                    const pkg = extractListeningV2PartPackage(latestDoc, latestSlot, refEntry.partMaterialId);
                    mergedDoc = insertLibraryPartIntoSlot(mergedDoc, refEntry.slot, pkg, {
                      partMaterialId: refEntry.partMaterialId,
                      versionId: refEntry.versionId,
                      versionNumber: latestSlot.libraryPin?.versionNumber ?? localSlot?.libraryPin?.versionNumber ?? 1,
                    });
                  }
                }
                void resyncListeningV2MasterDraft({
                  masterId: draft.testId,
                  ownerId: user.uid,
                  expectedRevision: draft.revision,
                  nextDraft: { ...divergedConflict.remoteDraft, document: mergedDoc },
                }).then((synced) => {
                  setDraft(synced);
                  resyncTokenRef.current += 1;
                  setExternalResync({
                    token: resyncTokenRef.current,
                    draft: synced,
                    dirtySincePublish: isListeningV2DraftDirtySincePublish(
                      synced.document,
                      divergedConflict.remoteDraft.document,
                    ),
                  });
                  setDivergedConflict(null);
                  toast.success('Applied upgraded Part slot(s) while preserving your other edits.');
                }).catch((err) => {
                  toast.error(err instanceof Error ? err.message : 'Could not apply upgraded slot.');
                }).finally(() => setResyncBusy(false));
              }
            : undefined
        }
        onClose={() => setDivergedConflict(null)}
      />
      <ListeningV2UpdateReferencesModal
        open={Boolean(refUpdateDiscovery)}
        discovery={refUpdateDiscovery}
        onClose={() => {
          setRefUpdateDiscovery(null);
          if (pendingLobbyReturnAfterRefUpdateRef.current) {
            pendingLobbyReturnAfterRefUpdateRef.current = false;
            navigateTo('LOBBY', {}, { replace: true, reason: 'listening_v2_studio_publish_success' });
          }
        }}
        onTrackAction={trackAction}
      />
    </>
  );
}
