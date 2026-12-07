import { describe, expect, it } from 'vitest';
import type { ListeningV2Document } from '../../types/listeningV2.types';
import { createCanonical40QuestionListeningV2Document } from './fixtures/listeningV2CanonicalFixtures';
import { findOptionReuseConflicts } from './listeningV2OptionReuse';
import {
  isSafeVisualUrl,
  isTempVisualUrl,
  validateListeningV2StudioDocument,
  validateListeningV2VisualUrls,
} from './listeningV2PartAssembly.service';
import { validateListeningV2Document } from './listeningV2Validation.service';
import {
  ListeningV2PublishBlockedError,
  publishListeningV2FromStore,
  type ListeningV2RtdbAdapter,
} from './listeningV2Publish.service';
import { publishListeningV2PartFromStore } from './listeningV2PartLifecycle.service';
import { extractListeningV2PartPackage } from './listeningV2PartPackages.service';
import { LISTENING_V2_PATHS } from './listeningV2Publish.types';

function createMemoryAdapter(): ListeningV2RtdbAdapter {
  const store = new Map<string, unknown>();
  return {
    read: async <T,>(path: string) => (store.has(path) ? structuredClone(store.get(path)) as T : null),
    write: async (path: string, value: unknown) => { store.set(path, structuredClone(value)); },
    patch: async (updates: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(updates)) store.set(k, structuredClone(v));
    },
  };
}

describe('M1b Visual & Option-Image URL Guards', () => {
  it('enforces strict https:// only in isSafeVisualUrl and detects /temp/ case-insensitively', () => {
    expect(isSafeVisualUrl('https://cdn.example.com/images/map.png')).toBe(true);
    expect(isSafeVisualUrl('https:example.com/images/map.png')).toBe(false);
    expect(isSafeVisualUrl('http://cdn.example.com/images/map.png')).toBe(false);
    expect(isSafeVisualUrl('//cdn.example.com/images/map.png')).toBe(false);
    expect(isSafeVisualUrl('/images/map.png')).toBe(false);
    expect(isSafeVisualUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeVisualUrl('data:image/png;base64,AAA')).toBe(false);
    expect(isSafeVisualUrl('')).toBe(false);

    expect(isTempVisualUrl('https://r2.example.com/temp/images/u1/map.png')).toBe(true);
    expect(isTempVisualUrl('https://r2.example.com/v1/TEMP/map.png')).toBe(true);
    expect(isTempVisualUrl('https://r2.example.com/%74emp/map.png')).toBe(true);
    expect(isTempVisualUrl('/temp/map.png')).toBe(true);
    expect(isTempVisualUrl('https://r2.example.com/images/u1/map.png')).toBe(false);
  });

  it('blocks ASSEMBLY_TEMP_VISUAL_URL and option-image-unsafe-url across full-test, part, and publish', async () => {
    const base = createCanonical40QuestionListeningV2Document();
    const visual = base.taskGroups['g2-visual']!;
    if (visual.taskType !== 'visual-labelling') throw new Error('Expected visual-labelling');

    const withTempAndUnsafe: ListeningV2Document = {
      ...base,
      taskGroups: {
        ...base.taskGroups,
        'g2-visual': {
          ...visual,
          imageUrl: 'https://r2.example.com/TEMP/images/u1/map.png',
        },
      },
      optionSets: {
        ...base.optionSets,
        'os-mc-11': {
          ...base.optionSets['os-mc-11']!,
          items: [
            { label: 'A', text: 'Temp opt', imageUrl: 'https://r2.example.com/temp/images/u1/opt-a.png' },
            { label: 'B', text: 'Http opt', imageUrl: 'http://cdn.example.com/opt-b.png' },
            { label: 'C', text: 'Safe opt', imageUrl: 'https://cdn.example.com/opt-c.png' },
          ],
        },
      },
    };

    const fullReport = validateListeningV2StudioDocument(withTempAndUnsafe, 'full-test');
    const partReport = validateListeningV2StudioDocument(withTempAndUnsafe, 'part');
    const visualIssues = validateListeningV2VisualUrls(withTempAndUnsafe);

    for (const blockers of [fullReport.blockers, partReport.blockers, visualIssues]) {
      expect(blockers.filter((b) => b.code === 'ASSEMBLY_TEMP_VISUAL_URL')).toHaveLength(2);
      expect(blockers.filter((b) => b.code === 'option-image-unsafe-url')).toHaveLength(1);
      // Temp URL should NOT also emit option-image-unsafe-url or ASSEMBLY_INVALID_VISUAL_URL
      expect(blockers.some((b) => b.code === 'ASSEMBLY_INVALID_VISUAL_URL')).toBe(false);
    }

    // Worker publish parity: publishListeningV2FromStore rejects with the exact same blockers
    const adapter = createMemoryAdapter();
    await adapter.write(LISTENING_V2_PATHS.draft('t-temp-url'), {
      testId: 't-temp-url',
      ownerId: 'teacher-1',
      revision: 1,
      document: withTempAndUnsafe,
      updatedAt: 1,
    });
    let caught: unknown;
    try {
      await publishListeningV2FromStore({ testId: 't-temp-url', ownerId: 'teacher-1', expectedRevision: 1 }, adapter);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ListeningV2PublishBlockedError);
    const pubBlockers = (caught as ListeningV2PublishBlockedError).blockers;
    expect(pubBlockers.filter((b) => b.code === 'ASSEMBLY_TEMP_VISUAL_URL')).toHaveLength(2);
    expect(pubBlockers.filter((b) => b.code === 'option-image-unsafe-url')).toHaveLength(1);

    // Standalone Part republish parity (publishListeningV2PartFromStore)
    const part2Pkg = extractListeningV2PartPackage(withTempAndUnsafe, withTempAndUnsafe.parts[1], 'part-temp-1', {
      canonicalTitle: 'Riverside Park Map Practice',
      ieltsPartType: 2,
    });
    await adapter.write(LISTENING_V2_PATHS.draft('part-temp-1'), {
      testId: 'part-temp-1',
      ownerId: 'teacher-1',
      revision: 1,
      document: part2Pkg,
      updatedAt: 1,
    });
    await adapter.write(LISTENING_V2_PATHS.materialMetadata('part-temp-1'), {
      engine: 'listening-v2',
      materialKind: 'listening-v2-part',
      testId: 'part-temp-1',
      ownerId: 'teacher-1',
      title: 'Riverside Park Map Practice',
      description: '',
      difficulty: 'Intermediate',
      tags: [],
      visibility: 'private',
      state: 'published',
      latestVersionId: 'part-temp-1_v1',
      latestVersionNumber: 1,
      totalQuestions: 10,
      durationMinutes: 8,
      updatedAt: 1,
    });
    let partCaught: unknown;
    try {
      await publishListeningV2PartFromStore(
        { testId: 'part-temp-1', ownerId: 'teacher-1', expectedRevision: 1 },
        adapter,
      );
    } catch (err) {
      partCaught = err;
    }
    expect(partCaught).toBeInstanceOf(ListeningV2PublishBlockedError);
    const standaloneBlockers = (partCaught as ListeningV2PublishBlockedError).blockers;
    expect(standaloneBlockers.filter((b) => b.code === 'ASSEMBLY_TEMP_VISUAL_URL')).toHaveLength(2);
    expect(standaloneBlockers.filter((b) => b.code === 'option-image-unsafe-url')).toHaveLength(1);

    // First-time 1-Part standalone publish parity (publishListeningV2FromStore -> publishFirstTimeStandalonePartFromStore)
    await adapter.write(LISTENING_V2_PATHS.draft('first-part-temp'), {
      testId: 'first-part-temp',
      ownerId: 'teacher-1',
      revision: 1,
      document: { ...part2Pkg, documentId: 'first-part-temp' },
      updatedAt: 1,
    });
    let firstPartCaught: unknown;
    try {
      await publishListeningV2FromStore(
        { testId: 'first-part-temp', ownerId: 'teacher-1', expectedRevision: 1 },
        adapter,
      );
    } catch (err) {
      firstPartCaught = err;
    }
    expect(firstPartCaught).toBeInstanceOf(ListeningV2PublishBlockedError);
    const firstBlockers = (firstPartCaught as ListeningV2PublishBlockedError).blockers;
    expect(firstBlockers.filter((b) => b.code === 'ASSEMBLY_TEMP_VISUAL_URL')).toHaveLength(2);
    expect(firstBlockers.filter((b) => b.code === 'option-image-unsafe-url')).toHaveLength(1);
  });
});

describe('M1b Structural & Scoring Blockers', () => {
  it('emits sentence-item-token-mismatch and suppresses duplicate orphan-group-interaction', () => {
    const base = createCanonical40QuestionListeningV2Document();
    const sent = Object.values(base.taskGroups).find((g) => g.taskType === 'sentence-completion');
    if (!sent || sent.taskType !== 'sentence-completion') throw new Error('Expected sentence-completion');

    const doc: ListeningV2Document = {
      ...base,
      taskGroups: {
        ...base.taskGroups,
        [sent.taskGroupId]: {
          ...sent,
          items: [
            { interactionId: sent.items[0]!.interactionId, template: 'Missing its own blank completely.' },
            {
              interactionId: sent.items[1]!.interactionId,
              template: `Duplicate {{${sent.items[1]!.interactionId}}} and {{${sent.items[1]!.interactionId}}}.`,
            },
            ...sent.items.slice(2),
          ],
        },
      },
    };

    const report = validateListeningV2Document(doc);
    expect(report.canPublish).toBe(false);
    const mismatches = report.blockers.filter((b) => b.code === 'sentence-item-token-mismatch');
    expect(mismatches).toHaveLength(2);
    expect(report.blockers.some((b) => b.code === 'orphan-group-interaction' && b.interactionId === sent.items[0]!.interactionId)).toBe(false);
  });

  it('detects invalid-table-geometry for out-of-bounds spans, overlaps, and ragged widths while allowing valid merges', () => {
    const base = createCanonical40QuestionListeningV2Document();
    const table = base.taskGroups['g1-table']!;
    if (table.taskType !== 'table-completion') throw new Error('Expected table-completion');

    // Valid 2x3 table with a 2-row merged left cell
    const validMerged: ListeningV2Document = {
      ...base,
      taskGroups: {
        ...base.taskGroups,
        'g1-table': {
          ...table,
          rows: [
            [
              { cellId: 'm0', role: 'header', rowSpan: 2, colSpan: 1, template: 'Schedule' },
              { cellId: 'm1', role: 'body', rowSpan: 1, colSpan: 1, template: '{{i5}}' },
              { cellId: 'm2', role: 'body', rowSpan: 1, colSpan: 1, template: 'Notes' },
            ],
            [
              { cellId: 'm3', role: 'body', rowSpan: 1, colSpan: 2, template: '{{i6}} / {{i7}}' },
            ],
          ],
        },
      },
    };
    expect(validateListeningV2Document(validMerged).blockers.some((b) => b.code === 'invalid-table-geometry')).toBe(false);

    // Out-of-bounds rowSpan + ragged width
    const brokenTable: ListeningV2Document = {
      ...base,
      taskGroups: {
        ...base.taskGroups,
        'g1-table': {
          ...table,
          rows: [
            [
              { cellId: 'b0', role: 'header', rowSpan: 4, colSpan: 1, template: 'Too tall' },
              { cellId: 'b1', role: 'body', rowSpan: 1, colSpan: 1, template: '{{i5}}' },
              { cellId: 'b2', role: 'body', rowSpan: 1, colSpan: 1, template: 'Extra' },
            ],
            [
              { cellId: 'b3', role: 'body', rowSpan: 1, colSpan: 1, template: '{{i6}} {{i7}}' },
            ],
          ],
        },
      },
    };
    const brokenReport = validateListeningV2Document(brokenTable);
    expect(brokenReport.canPublish).toBe(false);
    expect(brokenReport.blockers.some((b) => b.code === 'invalid-table-geometry')).toBe(true);

    // colSpan > 1000 rejected cleanly without huge grid allocation
    const hugeColSpanTable: ListeningV2Document = {
      ...base,
      taskGroups: {
        ...base.taskGroups,
        'g1-table': {
          ...table,
          rows: [[{ cellId: 'huge', role: 'body', rowSpan: 1, colSpan: 1001, template: '{{i5}} {{i6}} {{i7}}' }]],
        },
      },
    };
    const hugeReport = validateListeningV2Document(hugeColSpanTable);
    expect(hugeReport.blockers.some((b) => b.code === 'invalid-table-span')).toBe(true);
    expect(hugeReport.blockers.some((b) => b.code === 'invalid-table-geometry')).toBe(true);
  });

  it('solves bipartite option-reuse conflicts accurately and treats VisualLabelling allowReuse as false by default', () => {
    // Satisfiable: ['A', 'B'] + ['A'] -> B + A
    expect(
      findOptionReuseConflicts([
        { id: 'q1', acceptedLabels: ['A', 'B'] },
        { id: 'q2', acceptedLabels: ['A'] },
      ]).hasConflict,
    ).toBe(false);

    // Unsatisfiable: 3 items sharing only 2 labels, while 4th item ['B', 'C'] can take 'C' and is NOT blamed
    const hallConflict = findOptionReuseConflicts([
      { id: 'q1', acceptedLabels: ['A', 'B'] },
      { id: 'q2', acceptedLabels: ['A', 'B'] },
      { id: 'q3', acceptedLabels: ['A', 'B'] },
      { id: 'q4', acceptedLabels: ['B', 'C'] },
    ]);
    expect(hallConflict.hasConflict).toBe(true);
    expect(hallConflict.conflictingIds).toEqual(['q1', 'q2', 'q3']);
    expect(hallConflict.conflictingIds).not.toContain('q4');

    // VisualLabelling with omitted allowReuse (defaults to false) blocks duplicate 'A'
    const base = createCanonical40QuestionListeningV2Document();
    const visual = base.taskGroups['g2-visual']!;
    if (visual.taskType !== 'visual-labelling') throw new Error('Expected visual-labelling');
    const { allowReuse: _omitted, ...visualWithoutAllowReuse } = visual;

    const doc: ListeningV2Document = {
      ...base,
      taskGroups: {
        ...base.taskGroups,
        'g2-visual': visualWithoutAllowReuse,
      },
      interactions: {
        ...base.interactions,
        i15: { ...base.interactions.i15!, scoringRule: { acceptedAnswers: ['A'] } },
        i16: { ...base.interactions.i16!, scoringRule: { acceptedAnswers: ['a'] } },
      },
    };
    const report = validateListeningV2Document(doc);
    expect(report.canPublish).toBe(false);
    expect(report.blockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'duplicate-option-when-reuse-off',
          taskGroupId: 'g2-visual',
        }),
      ]),
    );
  });
});

describe('M1b Four Non-Gating Advisory Suggestions', () => {
  it('emits missing-image-alt, matching-fewer-options-than-items, ms-prompt-count-mismatch, and short-answer-prompt-count-mismatch without blocking publish', () => {
    const base = createCanonical40QuestionListeningV2Document();
    const visual = base.taskGroups['g2-visual']!;
    const matching = base.taskGroups['g2-matching']!;
    const ms = base.taskGroups['g2-ms']!;
    const shortAnswer = base.taskGroups['g1-short']!;
    if (
      visual.taskType !== 'visual-labelling'
      || matching.taskType !== 'matching'
      || ms.taskType !== 'multiple-select'
      || shortAnswer.taskType !== 'short-answer'
    ) {
      throw new Error('Expected canonical groups');
    }

    const doc: ListeningV2Document = {
      ...base,
      taskGroups: {
        ...base.taskGroups,
        'g2-visual': { ...visual, imageAlt: '   ' },
        'g2-matching': { ...matching, allowReuse: false },
        'g2-ms': { ...ms, prompt: 'Which THREE facilities will open next spring?', selectionLimit: 2 },
        'g1-short': {
          ...shortAnswer,
          items: [
            shortAnswer.items[0]!,
            { ...shortAnswer.items[1]!, prompt: 'List THREE items required for induction.', slotCount: 2 },
          ],
        },
      },
      optionSets: {
        ...base.optionSets,
        'os-match-18': {
          optionSetId: 'os-match-18',
          items: [
            { label: 'A', text: 'Only A' },
            { label: 'B', text: 'Only B' },
          ],
        },
      },
      interactions: {
        ...base.interactions,
        i18: { ...base.interactions.i18!, scoringRule: { acceptedAnswers: ['A'] } },
        i19: { ...base.interactions.i19!, scoringRule: { acceptedAnswers: ['B'] } },
        i20: { ...base.interactions.i20!, scoringRule: { acceptedAnswers: ['A'] } },
      },
    };

    const report = validateListeningV2Document(doc);
    expect(report.suggestions.map((s) => s.code)).toEqual(
      expect.arrayContaining([
        'missing-image-alt',
        'matching-fewer-options-than-items',
        'ms-prompt-count-mismatch',
        'short-answer-prompt-count-mismatch',
      ]),
    );

    // Verb-anchored MS count should NOT false-positive on "Which two activities take place at three locations?"
    // and "Name one reason" should flag a 2-slot short-answer item
    const nuancedDoc: ListeningV2Document = {
      ...base,
      taskGroups: {
        ...base.taskGroups,
        'g2-ms': {
          ...ms,
          prompt: 'Which two activities take place at three locations?',
          selectionLimit: 2,
        },
        'g1-short': {
          ...shortAnswer,
          items: [
            shortAnswer.items[0]!,
            { ...shortAnswer.items[1]!, prompt: 'Name one reason for the delay.', slotCount: 2 },
          ],
        },
      },
    };
    const nuancedReport = validateListeningV2Document(nuancedDoc);
    expect(nuancedReport.suggestions.some((s) => s.code === 'ms-prompt-count-mismatch')).toBe(false);
    expect(nuancedReport.suggestions.some((s) => s.code === 'short-answer-prompt-count-mismatch')).toBe(true);

    // "What are the three reasons..." and "What are three reasons..." should match single-spaced text
    const whatAreDoc: ListeningV2Document = {
      ...base,
      taskGroups: {
        ...base.taskGroups,
        'g1-short': {
          ...shortAnswer,
          items: [
            { ...shortAnswer.items[0]!, prompt: 'What are the two reasons given?', slotCount: 1 },
            { ...shortAnswer.items[1]!, prompt: 'What are three items needed?', slotCount: 2 },
          ],
        },
      },
    };
    const whatAreReport = validateListeningV2Document(whatAreDoc);
    expect(whatAreReport.suggestions.filter((s) => s.code === 'short-answer-prompt-count-mismatch')).toHaveLength(2);
  });

  it('treats undefined allowReuse as non-reusable on matching and skips stale optionSetId on text-entry visual-labelling', () => {
    const base = createCanonical40QuestionListeningV2Document();
    const matching = base.taskGroups['g2-matching']!;
    const visual = base.taskGroups['g2-visual']!;
    if (matching.taskType !== 'matching' || visual.taskType !== 'visual-labelling') {
      throw new Error('Expected matching and visual-labelling groups');
    }

    const { allowReuse: _omitted, ...matchingWithoutReuse } = matching;
    const { optionSetId: _omittedOpt, ...visualWithoutOpt } = visual;
    const doc: ListeningV2Document = {
      ...base,
      taskGroups: {
        ...base.taskGroups,
        'g2-matching': matchingWithoutReuse as typeof matching,
        'g2-visual': { ...visualWithoutOpt, presentation: 'text-entry' },
      },
      optionSets: {
        ...base.optionSets,
        'os-stale-vis': {
          optionSetId: 'os-stale-vis',
          items: [{ label: 'A', text: 'Stale', imageUrl: 'http://insecure.example.com/bad.png' }],
        },
      },
      interactions: {
        ...base.interactions,
        i18: { ...base.interactions.i18!, scoringRule: { acceptedAnswers: ['A'] } },
        i19: { ...base.interactions.i19!, scoringRule: { acceptedAnswers: ['A'] } },
        // Stale interaction.optionSetId on a text-entry visual group should not trigger option-image-unsafe-url
        i14: { ...base.interactions.i14!, optionSetId: 'os-stale-vis' },
      },
    };

    const report = validateListeningV2StudioDocument(doc, 'full-test');
    expect(report.blockers.some((b) => b.code === 'duplicate-option-when-reuse-off' && b.taskGroupId === 'g2-matching')).toBe(true);
    expect(report.blockers.some((b) => b.code === 'option-image-unsafe-url' && b.optionSetId === 'os-stale-vis')).toBe(false);
  });
});
