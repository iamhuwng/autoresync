import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  verifyReadingV2SpareCorpusData,
  verifyReadingV2SpareCorpusFile,
} from '../verify-reading-v2-spare-corpus.mjs';

const createSanitizedProjection = (overrides = {}) => ({
  deliveryEngine: 'reading-v2',
  plane: 'projection',
  schemaVersion: 1,
  ownerId: 'teacher-synthetic-1',
  projectionKind: 'student-safe',
  sourceSnapshotVersionId: 'snap-1',
  generatedAt: '2026-06-15T10:00:00.000Z',
  projectionId: 'student-safe:mat-1:snap-1',
  sourceDocumentId: 'doc-1',
  content: {
    title: 'Synthetic Passage',
    sections: [{ sectionId: 'sec-1', title: 'Passage 1', stimulusIds: ['stim-1'], taskGroupIds: ['tg-1'] }],
    stimuli: [{ stimulusId: 'stim-1', kind: 'passage', content: { kind: 'passage-content', paragraphs: [{ text: 'Synthetic text.' }] }, anchorIds: [] }],
    anchors: [],
    taskGroups: [{
      taskGroupId: 'tg-1',
      officialTaskType: 'multiple-choice',
      engineeringFamily: 'choice',
      instructionBlocks: [{ id: 'i-1', text: 'Choose A or B.' }],
      stimulusRefs: [{ stimulusId: 'stim-1' }],
      interactions: [{
        interactionId: 'int-1',
        taskGroupId: 'tg-1',
        displayNumber: 1,
        responseShape: { kind: 'single-choice', optionSetId: 'opt-1' },
      }],
    }],
    optionSets: [{
      optionSetId: 'opt-1',
      taskGroupId: 'tg-1',
      options: [{ optionId: 'opt-1-a', label: 'A', text: 'Option A' }],
    }],
  },
  ...overrides,
});

const createValidSpareCorpus = () => ({
  reading_v2: {
    projections: {
      student_safe_tests: { 'mat-1:snap-1': createSanitizedProjection() },
      review: { 'mat-1:snap-1': createSanitizedProjection({ projectionKind: 'review' }) },
    },
    full_test_compositions: {
      'comp-1': {
        deliveryEngine: 'reading-v2',
        plane: 'packaging',
        schemaVersion: 1,
        compositionId: 'comp-1',
        testMaterialId: 'mat-full-1',
        ownerId: 'teacher-synthetic-1',
        passageRefs: [{ order: 1, passageMaterialId: 'mat-1', snapshotVersionId: 'snap-1' }],
      },
    },
    material_metadata: {
      'mat-1': {
        deliveryEngine: 'reading-v2',
        materialId: 'mat-1',
        ownerId: 'teacher-synthetic-1',
        state: 'published',
        publishedSnapshotVersionId: 'snap-1',
      },
      'mat-removed-1': {
        deliveryEngine: 'reading-v2',
        materialId: 'mat-removed-1',
        ownerId: 'teacher-synthetic-1',
        state: 'removed',
        publishedSnapshotVersionId: 'snap-removed-1',
      },
    },
  },
});

describe('verify-reading-v2-spare-corpus', () => {
  it('passes a sanitized spare RTDB export file with valid projections, compositions, and metadata (including removed)', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'reading-v2-spare-verify-'));
    try {
      const exportPath = join(tempDir, 'sanitized-export.json');
      writeFileSync(exportPath, JSON.stringify(createValidSpareCorpus()), 'utf8');
      const report = verifyReadingV2SpareCorpusFile(exportPath);
      expect(report.checked).toBe(5);
      expect(report.passed).toBe(5);
      expect(report.failed).toBe(0);
      expect(report.failures).toEqual([]);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('flags leaked answer keys, broken optionSet references, missing assignmentManifest, and invalid metadata', () => {
    const corpus = createValidSpareCorpus();
    corpus.reading_v2.projections.student_safe_tests['mat-leak:snap-1'] = createSanitizedProjection({
      leakedPayload: { acceptableAnswers: ['secret'] },
    });
    corpus.reading_v2.projections.student_safe_tests['mat-broken-opt:snap-1'] = createSanitizedProjection({
      content: {
        ...createSanitizedProjection().content,
        optionSets: [],
      },
    });
    corpus.reading_v2.projections.assignment_payloads = {
      'hw-1:comp-v1': createSanitizedProjection({
        projectionId: '',
        sourceSnapshotVersionId: '',
      }),
    };
    corpus.reading_v2.material_metadata['mat-bad'] = {
      deliveryEngine: 'reading-v2',
      materialId: 'mat-bad',
      ownerId: 'teacher-synthetic-1',
      state: 'published',
    };

    const report = verifyReadingV2SpareCorpusData(corpus);
    expect(report.checked).toBe(9);
    expect(report.passed).toBe(5);
    expect(report.failed).toBe(4);
    expect(report.failures.some((f) => f.path.includes('mat-leak') && f.errors.some((e) => e.includes('acceptableAnswers')))).toBe(true);
    expect(report.failures.some((f) => f.path.includes('mat-broken-opt') && f.errors.some((e) => e.includes('optionSet')))).toBe(true);
    expect(report.failures.some((f) => f.path.includes('hw-1') && f.errors.includes('missing assignmentManifest') && f.errors.includes('missing projectionId'))).toBe(true);
    expect(report.failures.some((f) => f.path.includes('mat-bad') && f.errors.some((e) => e.includes('publishedSnapshotVersionId')))).toBe(true);
  });

  it('rejects unrelated exports, non-object buckets, mismatched bucket kinds, and never echoes raw untrusted values', () => {
    const unrelated = verifyReadingV2SpareCorpusData({ users: {} });
    expect(unrelated.failed).toBe(1);

    const malformedBucket = verifyReadingV2SpareCorpusData({
      reading_v2: { projections: { student_safe_tests: 'not-an-object' } },
    });
    expect(malformedBucket.failed).toBe(1);

    const malformedEntry = verifyReadingV2SpareCorpusData({
      reading_v2: {
        projections: {
          student_safe_tests: {
            'mat-bad-kind:snap-1': createSanitizedProjection({
              projectionKind: 'SENSITIVE_UNTRUSTED_VALUE',
              content: {
                sections: [{}],
                stimuli: [{}],
                taskGroups: [{ taskGroupId: 'tg-1', interactions: [{ interactionId: 'i-1', displayNumber: 1 }] }],
              },
            }),
          },
        },
      },
    });
    expect(malformedEntry.failed).toBe(1);
    const errs = malformedEntry.failures[0].errors.join('; ');
    expect(errs).toMatch(/expected student-safe/);
    expect(errs).toMatch(/missing sectionId/);
    expect(errs).toMatch(/missing stimulusId/);
    expect(errs).toMatch(/invalid responseShape/);
    expect(errs).not.toContain('SENSITIVE_UNTRUSTED_VALUE');
  });
});
