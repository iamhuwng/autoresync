import { describe, expect, it } from 'vitest';
import {
    decodeFirestoreDocument,
    isReadingPassageSetSubmit,
    loadReadingPassageSetRecords,
    loadStandardReadingV2Records,
    type ReadingV2LoaderSource,
} from './index';

function fixture(records: Record<string, unknown>) {
    const calls: string[] = [];
    const read = async <T>(path: string): Promise<T | null> => {
        calls.push(path);
        return (records[path] ?? null) as T | null;
    };
    const source: ReadingV2LoaderSource = {
        loadRtdb: path => read('rtdb/' + path),
        loadFirestoreDoc: path => read('firestore/' + path),
    };
    return { calls, source };
}

const basic = { materialId: 'm', snapshotVersionId: 'v', generatedAt: '2026-01-01T00:00:00Z' };
const metadataPath = 'rtdb/reading_v2/material_metadata/m';
const snapshotPath = 'rtdb/reading_v2/published_snapshots/m/v';
const versionPath = 'rtdb/reading_v2/full_test_composition_versions/c/v';
const currentPath = 'rtdb/reading_v2/full_test_compositions/c';
const metadata = { materialKind: 'reading-v2-full-test-composition', compositionId: 'c' };
const set = {
    materialId: 'reading-passage-set:h',
    snapshotVersionId: 'homework-set:h',
    generatedAt: basic.generatedAt,
    request: {
        deliveryEngine: 'reading-v2',
        projectionId: 'projection',
        sourceSnapshotVersionId: 'homework-set:h',
        answers: [],
        context: { surface: 'homework', homeworkId: 'h' },
    },
} as const;

describe('Reading V2 trusted loaders', () => {
    it('preserves missing records for the route to classify as 404', async () => {
        const { source, calls } = fixture({});
        await expect(loadStandardReadingV2Records({ ...basic, source })).resolves.toEqual({
            snapshot: {}, reviewProjection: {}, metadata: null,
        });
        expect(calls).toEqual([metadataPath, snapshotPath, 'rtdb/reading_v2/projections/review/m:v']);
    });

    it('rejects a published record without a canonical document', async () => {
        const { source } = fixture({ [snapshotPath]: { document: [] } });
        await expect(loadStandardReadingV2Records({ ...basic, source })).rejects.toThrow('canonical document');
    });

    it.each([true, false])('only falls back when the pinned composition is absent (pinned %s)', async pinned => {
        const { source, calls } = fixture({
            [metadataPath]: metadata,
            [versionPath]: pinned ? { passageRefs: [] } : null,
            [currentPath]: { passageRefs: [{ order: 1, passageMaterialId: 'm', snapshotVersionId: 'v' }] },
        });
        await expect(loadStandardReadingV2Records({ ...basic, source })).rejects.toThrow(
            pinned ? 'no passage refs' : 'could not load an assigned passage snapshot',
        );
        expect(calls.slice(0, 2)).toEqual([metadataPath, versionPath]);
        expect(calls.includes(currentPath)).toBe(!pinned);
        expect(calls.includes(snapshotPath)).toBe(!pinned);
    });

    it('routes sets only on homework and checks assignment identity before loading passages', async () => {
        expect(isReadingPassageSetSubmit(set.request, set.materialId)).toBe(true);
        expect(isReadingPassageSetSubmit({ ...set.request, context: {} }, set.materialId)).toBe(false);
        expect(isReadingPassageSetSubmit(set.request, 'm')).toBe(false);
        const path = 'firestore/homework_assignments/h';
        const { source, calls } = fixture({
            [path]: { id: 'other', materialType: 'reading-passage-set', materialId: set.materialId },
        });
        await expect(loadReadingPassageSetRecords({ ...set, source })).rejects.toThrow('does not match');
        expect(calls).toEqual([path]);
    });

    it('loads assigned passages in order and rejects missing snapshots', async () => {
        const path = 'firestore/homework_assignments/h';
        const items = ['second', 'first'].map((passageMaterialId, index) => ({
            passageMaterialId, order: 2 - index, snapshotVersionId: 'v',
        }));
        const { source, calls } = fixture({
            [path]: { materialType: 'reading-passage-set', materialId: set.materialId, readingPassageSet: { items } },
        });
        await expect(loadReadingPassageSetRecords({ ...set, source })).rejects.toThrow('assigned passage snapshot');
        expect(calls.filter(path => path.includes('published_snapshots'))).toEqual([
            'rtdb/reading_v2/published_snapshots/first/v',
            'rtdb/reading_v2/published_snapshots/second/v',
        ]);
        expect(items[0].passageMaterialId).toBe('second');
    });

    it('decodes nested Firestore values, preserving nulls and omitted containers', () => {
        expect(decodeFirestoreDocument({})).toBeNull();
        expect(decodeFirestoreDocument({ fields: {
            items: { arrayValue: { values: [
                { mapValue: { fields: { order: { integerValue: '3' }, id: { stringValue: 'm' } } } },
                { booleanValue: false }, { nullValue: null }, { doubleValue: 1.5 },
                { timestampValue: basic.generatedAt }, { arrayValue: {} }, { mapValue: {} },
            ] } },
        } })).toEqual({ items: [{ order: 3, id: 'm' }, false, null, 1.5, basic.generatedAt, [], {}] });
    });
});
