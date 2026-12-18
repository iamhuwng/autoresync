import {
    composeReadingPassageSetTrustedRecords,
    composeReadingV2CompositionTrustedRecords,
    type ReadingPassageSetTrustedPassageRecord,
    type ReadingV2SubmitLoadedRecords,
    type ReadingV2TrustedSubmissionRequest,
} from '../../functions/src/readingV2SubmitCore';
import type { ReadingV2Document } from '../../src/types/readingV2.types';
import { assertValidReadingV2CanonicalDocument } from '../../src/services/reading-v2/readingV2ContractGuards.service';
import { normalizeReadingV2FirebaseDocument } from '../../src/services/reading-v2/readingV2FirebaseDocument.service';
import { isRecord } from './firestoreValueDecoder';

export interface ReadingV2LoaderSource {
    readonly loadRtdb: <T>(path: string) => Promise<T | null>;
    readonly loadFirestoreDoc: <T>(path: string) => Promise<T | null>;
}

export async function loadPublishedReadingV2Snapshot(
    source: Pick<ReadingV2LoaderSource, 'loadRtdb'>,
    materialId: string,
    snapshotVersionId: string,
): Promise<Record<string, any> | null> {
    const snapshot = await source.loadRtdb<Record<string, any>>(
        `reading_v2/published_snapshots/${materialId}/${snapshotVersionId}`,
    );
    if (!snapshot) return null;
    if (!isRecord(snapshot.document)) {
        throw new Error('Reading V2 published snapshot requires a canonical document.');
    }
    const document = normalizeReadingV2FirebaseDocument(snapshot.document as ReadingV2Document);
    assertValidReadingV2CanonicalDocument(document);
    return { ...snapshot, document };
}

async function loadPassages(
    source: ReadingV2LoaderSource,
    items: Record<string, any>[],
    missingMessage: string,
): Promise<ReadingPassageSetTrustedPassageRecord[]> {
    return Promise.all(items.map(async item => {
        const { passageMaterialId, snapshotVersionId } = item;
        const [snapshot, reviewProjection, metadata] = await Promise.all([
            loadPublishedReadingV2Snapshot(source, passageMaterialId, snapshotVersionId),
            source.loadRtdb<Record<string, any>>(`reading_v2/projections/review/${passageMaterialId}:${snapshotVersionId}`),
            source.loadRtdb<Record<string, any>>(`reading_v2/material_metadata/${passageMaterialId}`),
        ]);
        if (!snapshot || !reviewProjection) throw new Error(missingMessage);
        return { item, snapshot, reviewProjection, metadata };
    }));
}

export const isReadingPassageSetSubmit = (
    request: ReadingV2TrustedSubmissionRequest,
    materialId: string
): boolean =>
    request.context?.surface === 'homework' &&
    materialId.startsWith('reading-passage-set:');

const isCompositionFirstMasterMetadata = (
    metadata: Record<string, any> | null
): metadata is Record<string, any> & { compositionId: string } =>
    metadata?.materialKind === 'reading-v2-full-test-composition' &&
    typeof metadata.compositionId === 'string' &&
    metadata.compositionId.trim().length > 0;

export const loadReadingPassageSetRecords = async (input: {
    source: ReadingV2LoaderSource;
    request: ReadingV2TrustedSubmissionRequest;
    materialId: string;
    snapshotVersionId: string;
    generatedAt: string;
}): Promise<ReadingV2SubmitLoadedRecords> => {
    const homeworkId = input.request.context?.homeworkId;
    if (!homeworkId) {
        throw new Error('Reading Passage set trusted submission requires homeworkId.');
    }

    const homework = await input.source.loadFirestoreDoc<Record<string, any>>(
        `homework_assignments/${homeworkId}`
    );
    if (!homework) {
        throw new Error('Reading Passage set trusted submission could not load homework assignment.');
    }

    if (
        homework.materialType !== 'reading-passage-set' ||
        homework.materialId !== input.materialId ||
        input.snapshotVersionId !== `homework-set:${homework.id ?? homeworkId}`
    ) {
        throw new Error('Reading Passage set trusted submission does not match the assigned homework.');
    }

    const items = Array.isArray(homework.readingPassageSet?.items)
        ? [...homework.readingPassageSet.items].sort((left, right) => Number(left.order) - Number(right.order))
        : [];

    if (items.length === 0) {
        throw new Error('Reading Passage set trusted submission has no assigned passages.');
    }

    const passageRecords = await loadPassages(input.source, items,
        'Reading Passage set trusted submission could not load an assigned passage snapshot.');

    return composeReadingPassageSetTrustedRecords({
        homework: {
            ...homework,
            id: homework.id ?? homeworkId,
        },
        passageRecords,
        generatedAt: input.generatedAt,
    });
};

const loadCompositionFirstMasterRecords = async (input: {
    source: ReadingV2LoaderSource;
    materialId: string;
    snapshotVersionId: string;
    metadata: Record<string, any>;
    generatedAt: string;
}): Promise<ReadingV2SubmitLoadedRecords> => {
    const compositionId = String(input.metadata.compositionId);
    const composition = await input.source.loadRtdb<Record<string, any>>(
        `reading_v2/full_test_composition_versions/${compositionId}/${input.snapshotVersionId}`
    ) ?? await input.source.loadRtdb<Record<string, any>>(
        `reading_v2/full_test_compositions/${compositionId}`
    );

    if (!composition) {
        throw new Error('Reading V2 composition trusted submission could not load the full-test composition.');
    }

    const passageRefs = Array.isArray(composition.passageRefs)
        ? [...composition.passageRefs].sort((left, right) => Number(left.order) - Number(right.order))
        : [];

    if (passageRefs.length === 0) {
        throw new Error('Reading V2 composition trusted submission has no passage refs.');
    }

    const passageRecords = await loadPassages(input.source, passageRefs,
        'Reading V2 composition trusted submission could not load an assigned passage snapshot.');

    return composeReadingV2CompositionTrustedRecords({
        composition,
        materialId: input.materialId,
        snapshotVersionId: input.snapshotVersionId,
        metadata: input.metadata,
        passageRecords,
        generatedAt: input.generatedAt,
    });
};

export const loadStandardReadingV2Records = async (input: {
    source: ReadingV2LoaderSource;
    materialId: string;
    snapshotVersionId: string;
    generatedAt: string;
}): Promise<ReadingV2SubmitLoadedRecords> => {
    const metadata = await input.source.loadRtdb<Record<string, any>>(
        `reading_v2/material_metadata/${input.materialId}`
    );

    if (isCompositionFirstMasterMetadata(metadata)) {
        return loadCompositionFirstMasterRecords({
            source: input.source,
            materialId: input.materialId,
            snapshotVersionId: input.snapshotVersionId,
            metadata,
            generatedAt: input.generatedAt,
        });
    }

    const [snapshot, reviewProjection] = await Promise.all([
        loadPublishedReadingV2Snapshot(
            input.source,
            input.materialId,
            input.snapshotVersionId,
        ),
        input.source.loadRtdb<Record<string, any>>(
            `reading_v2/projections/review/${input.materialId}:${input.snapshotVersionId}`
        ),
    ]);

    return {
        snapshot: snapshot ?? {},
        reviewProjection: reviewProjection ?? {},
        metadata,
    };
};
