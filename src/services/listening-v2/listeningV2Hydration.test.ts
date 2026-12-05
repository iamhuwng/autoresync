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

  it('re-hydrates RTDB-stripped empty scoringRule for both single-slot and multi-slot missing answers', () => {
    const full = createCanonical40QuestionListeningV2Document();

    // Find one single-slot interaction and one multi-slot short-answer interaction
    const singleGroup = Object.values(full.taskGroups).find(
      (g) => g.taskType === 'form-completion' && g.interactionIds.length > 0,
    );
    const multiShortGroup = Object.values(full.taskGroups).find(
      (g) => g.taskType === 'short-answer' && g.items.some((item) => item.slotCount > 1),
    );
    expect(singleGroup).toBeDefined();
    expect(multiShortGroup).toBeDefined();

    const singleId = singleGroup!.interactionIds[0]!;
    const multiItem =
      multiShortGroup!.taskType === 'short-answer'
        ? multiShortGroup!.items.find((item) => item.slotCount > 1)!
        : undefined;
    expect(multiItem).toBeDefined();
    const multiId = multiItem!.interactionId;

    const docWithMissingKeys = {
      ...full,
      interactions: {
        ...full.interactions,
        [singleId]: {
          ...full.interactions[singleId]!,
          scoringRule: { acceptedAnswers: [] },
        },
        [multiId]: {
          ...full.interactions[multiId]!,
          scoringRule: { acceptedAnswers: [], acceptedAnswerGroups: [] },
        },
      },
    };

    const stripped = simulateRtdbStrip(docWithMissingKeys);
    expect((stripped.interactions[singleId] as { scoringRule?: unknown }).scoringRule).toBeUndefined();
    expect((stripped.interactions[multiId] as { scoringRule?: unknown }).scoringRule).toBeUndefined();

    const hydrated = hydrateListeningV2Document(stripped);
    expect(hydrated.interactions[singleId]?.scoringRule).toEqual({ acceptedAnswers: [] });
    expect(hydrated.interactions[multiId]?.scoringRule).toEqual({ acceptedAnswers: [] });

    const validation = validateListeningV2Document(hydrated);
    expect(validation.canPublish).toBe(false);
    expect(
      validation.blockers.some(
        (issue) => issue.code === 'missing-answer-key' && issue.interactionId === singleId,
      ),
    ).toBe(true);
    expect(
      validation.blockers.some(
        (issue) => issue.code === 'multi-slot-pool-mismatch' && issue.interactionId === multiId,
      ),
    ).toBe(true);
  });
});
