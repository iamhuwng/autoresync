import { describe, expect, it } from 'vitest';
import {
  hydrateListeningV2Document,
  hydrateListeningV2StudentProjection,
} from './listeningV2Hydration';
import { buildListeningV2StudentProjection } from './listeningV2Projection.service';
import { validateListeningV2Document } from './listeningV2Validation.service';
import { createCanonical40QuestionListeningV2Document } from './fixtures/listeningV2CanonicalFixtures';

/** Simulates Firebase RTDB's behavior of stripping empty arrays and empty objects on write. */
function simulateRtdbStrip<T>(value: T): T {
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) {
      if (node.length === 0) return undefined;
      return node.map(walk);
    }
    if (node && typeof node === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node)) {
        const cleaned = walk(v);
        if (cleaned !== undefined) out[k] = cleaned;
      }
      return Object.keys(out).length === 0 ? undefined : out;
    }
    return node;
  };
  return walk(JSON.parse(JSON.stringify(value))) as T;
}

describe('listeningV2Hydration (Firebase RTDB empty-array round-trip safety)', () => {
  it('re-hydrates empty part.taskGroupIds, doc.tags, and group.paragraphs stripped by RTDB', () => {
    const full = createCanonical40QuestionListeningV2Document();
    const sparseDoc = {
      ...full,
      tags: [],
      parts: [
        full.parts[0],
        { ...full.parts[1], taskGroupIds: [], audio: undefined },
        { ...full.parts[2], taskGroupIds: [], audio: undefined },
        { ...full.parts[3], taskGroupIds: [], audio: undefined },
      ] as typeof full.parts,
    };

    const strippedFromRtdb = simulateRtdbStrip(sparseDoc);
    expect((strippedFromRtdb as any).tags).toBeUndefined();
    expect((strippedFromRtdb.parts[1] as any).taskGroupIds).toBeUndefined();

    const hydrated = hydrateListeningV2Document(strippedFromRtdb);
    expect(hydrated.tags).toEqual([]);
    expect(hydrated.parts[1].taskGroupIds).toEqual([]);
    expect(hydrated.parts[2].taskGroupIds).toEqual([]);
    expect(hydrated.parts[3].taskGroupIds).toEqual([]);

    // Must pass validation and projection without throwing "not iterable"
    const validation = validateListeningV2Document(hydrated);
    expect(validation.canPublish).toBe(true);
    const projection = buildListeningV2StudentProjection(hydrated, {
      testId: 'test-1',
      versionId: 'test-1_v1',
    });
    expect(projection.parts).toHaveLength(4);
    expect(projection.parts[1].taskGroupIds).toEqual([]);
  });

  it('re-hydrates student projections whose empty arrays were stripped by RTDB', () => {
    const full = createCanonical40QuestionListeningV2Document();
    const sparseDoc = {
      ...full,
      tags: [],
      parts: [
        full.parts[0],
        { ...full.parts[1], taskGroupIds: [], audio: undefined },
        { ...full.parts[2], taskGroupIds: [], audio: undefined },
        { ...full.parts[3], taskGroupIds: [], audio: undefined },
      ] as typeof full.parts,
    };
    const projection = buildListeningV2StudentProjection(sparseDoc, {
      testId: 'test-1',
      versionId: 'test-1_v1',
    });

    const stripped = simulateRtdbStrip(projection);
    expect((stripped.parts[1] as any).taskGroupIds).toBeUndefined();
    expect((stripped.numbering.byPartId['part-2'] as any)?.questionNumbers).toBeUndefined();

    const hydrated = hydrateListeningV2StudentProjection(stripped);
    expect(hydrated.tags).toEqual([]);
    expect(hydrated.parts[1].taskGroupIds).toEqual([]);
    expect(hydrated.numbering.byPartId['part-2']?.questionNumbers).toEqual([]);
    for (const optSet of Object.values(hydrated.optionSets)) {
      expect(Array.isArray(optSet.items)).toBe(true);
    }
  });
});
