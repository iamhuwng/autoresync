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

  it('round-trips a valid 101-row vertical merge cleanly and surfaces malformed null cells / huge row keys without crashing on drafts and student projections', () => {
    const full = createCanonical40QuestionListeningV2Document();
    const tableGroupEntry = Object.values(full.taskGroups).find(
      (g) => g.taskType === 'table-completion',
    );
    expect(tableGroupEntry).toBeDefined();
    if (!tableGroupEntry || tableGroupEntry.taskType !== 'table-completion') return;
    const gId = tableGroupEntry.taskGroupId;

    // 1. 101-row single-column vertical merge survives RTDB stripping trailing empty rows
    const merged101Rows = [
      [{ cellId: 'c_tall', role: 'body' as const, rowSpan: 101, colSpan: 1, template: 'Tall cell' }],
      ...Array.from({ length: 100 }, () => []),
    ];
    const tallDoc = {
      ...full,
      taskGroups: {
        ...full.taskGroups,
        [gId]: { ...tableGroupEntry, interactionIds: [], rows: merged101Rows },
      },
    };
    const strippedTall = simulateRtdbStrip(tallDoc);
    const hydratedTall = hydrateListeningV2Document(strippedTall);
    const hydratedTallGroup = hydratedTall.taskGroups[gId]!;
    expect(hydratedTallGroup.taskType === 'table-completion' ? hydratedTallGroup.rows.length : 0).toBe(101);
    const tallIssues = validateListeningV2Document(hydratedTall).blockers.filter(
      (b) => b.taskGroupId === gId && (b.code === 'invalid-table-geometry' || b.code === 'invalid-table-span'),
    );
    expect(tallIssues).toEqual([]);

    // Student projection hydration also restores all 101 rows
    const tallProj = buildListeningV2StudentProjection(hydratedTall, { testId: 't1', versionId: 'v1' });
    const hydratedTallProj = hydrateListeningV2StudentProjection(simulateRtdbStrip(tallProj));
    const projTallGroup = hydratedTallProj.taskGroups[gId]!;
    expect(projTallGroup.taskType === 'table-completion' ? projTallGroup.rows.length : 0).toBe(101);

    // 2. Malformed null slot inside stored row does not crash validation (draft + student projection)
    const malformedNullDoc = structuredClone(full) as unknown as {
      taskGroups: Record<string, { rows: unknown }>;
    };
    malformedNullDoc.taskGroups[gId]!.rows = [
      [{ cellId: 'c1', role: 'body', rowSpan: 1, colSpan: 1, template: 'Ok' }, null],
    ];
    const hydratedNull = hydrateListeningV2Document(malformedNullDoc as unknown as typeof full);
    const nullReport = validateListeningV2Document(hydratedNull);
    expect(nullReport.blockers.some((b) => b.taskGroupId === gId && b.code === 'invalid-table-geometry')).toBe(true);

    const malformedNullProj = structuredClone(tallProj) as unknown as {
      taskGroups: Record<string, { rows: unknown }>;
    };
    malformedNullProj.taskGroups[gId]!.rows = [[null]];
    const hydratedNullProj = hydrateListeningV2StudentProjection(malformedNullProj as unknown as typeof tallProj);
    const projNullGroup = hydratedNullProj.taskGroups[gId]!;
    expect(projNullGroup.taskType === 'table-completion' && projNullGroup.rows[0]?.[0]).toBeTruthy();

    // 3. Huge sparse object keys (including > Number.MAX_SAFE_INTEGER) do not OOM, surface a geometry blocker,
    //    and preserve a non-empty overflow sentinel across Firebase RTDB re-save/reload cycles.
    for (const hugeKey of ['9999999', '9007199254740992']) {
      const hugeKeyDoc = structuredClone(full) as unknown as {
        taskGroups: Record<string, { rows: unknown }>;
      };
      hugeKeyDoc.taskGroups[gId]!.rows = {
        '0': [{ cellId: 'c0', role: 'body', rowSpan: 1, colSpan: 1, template: 'Start' }],
        [hugeKey]: [{ cellId: 'c_huge', role: 'body', rowSpan: 1, colSpan: 1, template: 'Way out' }],
      };
      const hydratedHuge = hydrateListeningV2Document(hugeKeyDoc as unknown as typeof full);
      const hydratedHugeGroup = hydratedHuge.taskGroups[gId]!;
      expect(hydratedHugeGroup.taskType === 'table-completion' ? hydratedHugeGroup.rows.length : 0).toBe(201);
      const hugeReport = validateListeningV2Document(hydratedHuge);
      expect(hugeReport.canPublish).toBe(false);
      expect(hugeReport.blockers.some((b) => b.taskGroupId === gId && b.code === 'invalid-table-geometry')).toBe(true);

      // Simulate saving the hydrated doc back to Firebase RTDB (strips empty arrays) and reloading
      const resaved = hydrateListeningV2Document(simulateRtdbStrip(hydratedHuge));
      const resavedReport = validateListeningV2Document(resaved);
      expect(resavedReport.canPublish).toBe(false);
      expect(resavedReport.blockers.some((b) => b.taskGroupId === gId && b.code === 'invalid-table-geometry')).toBe(true);
    }

    // 4. Sparse JS array holes and cell objects missing `template` hydrate to malformed sentinels without crashing
    const sparseRow: unknown[] = [];
    sparseRow[0] = { cellId: 'c_ok', role: 'body', rowSpan: 1, colSpan: 1, template: 'Ok' };
    sparseRow[2] = { cellId: 'c_missing_tpl', role: 'body', rowSpan: 1, colSpan: 1 };
    const sparseDoc = structuredClone(full) as unknown as {
      taskGroups: Record<string, { rows: unknown }>;
    };
    sparseDoc.taskGroups[gId]!.rows = [sparseRow];
    const hydratedSparse = hydrateListeningV2Document(sparseDoc as unknown as typeof full);
    const hydratedSparseGroup = hydratedSparse.taskGroups[gId]!;
    expect(hydratedSparseGroup.taskType === 'table-completion' ? hydratedSparseGroup.rows[0]?.length : 0).toBe(3);
    const sparseReport = validateListeningV2Document(hydratedSparse);
    expect(sparseReport.canPublish).toBe(false);
    expect(sparseReport.blockers.some((b) => b.taskGroupId === gId && b.code === 'invalid-table-geometry')).toBe(true);

    // 5. Huge width/span geometry (e.g. 5 cells x 200x200 = 200,000 coords) is rejected by the shared cell budget
    const wideDoc = structuredClone(full) as unknown as {
      taskGroups: Record<string, { interactionIds: string[]; rows: unknown }>;
    };
    wideDoc.taskGroups[gId]!.interactionIds = [];
    wideDoc.taskGroups[gId]!.rows = [
      Array.from({ length: 5 }, (_, i) => ({
        cellId: `wide_${i}`,
        role: 'body',
        rowSpan: 200,
        colSpan: 200,
        template: `Cell ${i}`,
      })),
      ...Array.from({ length: 199 }, () => []),
    ];
    const wideReport = validateListeningV2Document(wideDoc as unknown as typeof full);
    expect(wideReport.canPublish).toBe(false);
    expect(wideReport.blockers.some((b) => b.taskGroupId === gId && b.code === 'invalid-table-geometry')).toBe(true);
  });
});
