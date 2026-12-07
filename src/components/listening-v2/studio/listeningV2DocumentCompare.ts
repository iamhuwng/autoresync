import type { ListeningV2Document, ListeningV2PartNumber } from '../../../types/listeningV2.types';
import { hydrateListeningV2Document } from '../../../services/listening-v2/listeningV2Hydration';
import {
  extractListeningV2PartPackage,
  listeningV2PartContentFingerprint,
  type ListeningV2PartRef,
} from '../../../services/listening-v2/listeningV2PartPackages.service';

function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  const source = value as Record<string, unknown>;
  const sortedKeys = Object.keys(source).sort();
  const result: Record<string, unknown> = {};
  for (const key of sortedKeys) {
    const entry = source[key];
    if (entry !== undefined) {
      result[key] = canonicalizeValue(entry);
    }
  }
  return result;
}

function encodeDerivedPartSourceKey(partId: string): string {
  return encodeURIComponent(partId).replace(
    /[.!~*'()_]/gu,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function wrapperFieldsMatch(a: ListeningV2Document, b: ListeningV2Document): boolean {
  return (
    a.title === b.title
    && (a.description ?? '') === (b.description ?? '')
    && a.difficulty === b.difficulty
    && (a.targetBand ?? '') === (b.targetBand ?? '')
    && a.durationMinutes === b.durationMinutes
    && a.ieltsPartType === b.ieltsPartType
    && JSON.stringify(a.tags ?? []) === JSON.stringify(b.tags ?? [])
  );
}

/**
 * Produces a deterministic serialized representation of a normalized
 * ListeningV2Document so working drafts can be compared accurately against
 * published versions regardless of RTDB undefined/empty-array stripping or key order.
 */
export function serializeNormalizedListeningV2Document(doc: ListeningV2Document): string {
  const hydrated = hydrateListeningV2Document(doc);
  return JSON.stringify(canonicalizeValue(hydrated));
}

export interface CompareListeningV2PublishedOptions {
  readonly masterTestId?: string;
  readonly publishedPartRefs?: readonly ListeningV2PartRef[];
}

/**
 * Returns `true` when the normalized working draft document differs from the
 * latest published version document.
 * For Master tests with `publishedPartRefs`, compares wrapper metadata, slot
 * content fingerprints, and `libraryPin` identity against `publishedPartRefs`
 * (matching the server-side Master cleanliness check) so persisted `libraryPin`s
 * on a clean Master draft are never falsely reported as dirty.
 */
export function isListeningV2DraftDirtySincePublish(
  workingDoc: ListeningV2Document,
  publishedDoc: ListeningV2Document | null | undefined,
  options?: CompareListeningV2PublishedOptions,
): boolean {
  if (!publishedDoc) return false;

  const partRefs = options?.publishedPartRefs;
  const masterTestId = options?.masterTestId;
  if (partRefs && masterTestId) {
    const draftHydrated = hydrateListeningV2Document(workingDoc);
    const pubHydrated = hydrateListeningV2Document(publishedDoc);
    if (!wrapperFieldsMatch(draftHydrated, pubHydrated)) return true;

    const refBySlot = new Map<ListeningV2PartNumber, ListeningV2PartRef>(
      partRefs.map((ref) => [ref.slot, ref]),
    );
    for (const slot of [1, 2, 3, 4] as const) {
      const draftPart = draftHydrated.parts[slot - 1];
      const pubPart = pubHydrated.parts[slot - 1];
      if (!draftPart || !pubPart) return true;
      const pubRef = refBySlot.get(slot);
      if (!pubRef) {
        const hasAudio = Boolean(
          draftPart.audio?.audioUrl?.trim()
          || draftPart.audio?.assetId
          || draftPart.audio?.externalAudio,
        );
        const hasTranscript = Array.isArray(draftPart.transcript) && draftPart.transcript.length > 0;
        if (
          draftPart.taskGroupIds.length > 0
          || pubPart.taskGroupIds.length > 0
          || draftPart.libraryPin
          || hasAudio
          || hasTranscript
          || draftPart.title.trim() !== pubPart.title.trim()
        ) {
          return true;
        }
        continue;
      }
      if (draftPart.taskGroupIds.length === 0 || pubPart.taskGroupIds.length === 0) return true;
      const draftFp = listeningV2PartContentFingerprint(
        extractListeningV2PartPackage(draftHydrated, draftPart, pubRef.partMaterialId),
      );
      const pubFp = listeningV2PartContentFingerprint(
        extractListeningV2PartPackage(pubHydrated, pubPart, pubRef.partMaterialId),
      );
      if (draftFp !== pubFp) return true;

      const derivedId = `${masterTestId}_part_${encodeDerivedPartSourceKey(draftPart.partId)}`;
      const isDerived = pubRef.partMaterialId === derivedId;
      const pin = draftPart.libraryPin;
      if (isDerived) {
        if (pin && (pin.partMaterialId !== pubRef.partMaterialId || pin.versionId !== pubRef.versionId)) {
          return true;
        }
      } else if (!pin || pin.partMaterialId !== pubRef.partMaterialId || pin.versionId !== pubRef.versionId) {
        return true;
      }
    }
    return false;
  }

  return (
    serializeNormalizedListeningV2Document(workingDoc)
    !== serializeNormalizedListeningV2Document(publishedDoc)
  );
}
