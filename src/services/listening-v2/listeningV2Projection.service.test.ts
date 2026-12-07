import { describe, expect, it } from 'vitest';
import { LISTENING_V2_ENGINE } from '../../types/listeningV2Taxonomy';
import { createCanonical40QuestionListeningV2Document } from './fixtures/listeningV2CanonicalFixtures';
import {
  buildListeningV2PreviewProjection,
  buildListeningV2StudentProjection,
  sliceProjectionToPart,
} from './listeningV2Projection.service';

describe('listeningV2Projection.service', () => {
  it('strips all scoringRule, acceptedAnswers, and private transcripts from student projection', () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const projection = buildListeningV2StudentProjection(doc, {
      testId: 'test-lisv2-1',
      versionId: 'ver-1',
    });

    expect(projection.projectionKind).toBe('student');
    expect(projection.engine).toBe(LISTENING_V2_ENGINE);
    expect(projection.totalQuestions).toBe(40);
    expect(projection.testId).toBe('test-lisv2-1');
    expect(projection.versionId).toBe('ver-1');

    // Every interaction has derived numbering and zero scoringRule
    expect(projection.interactions['i13-14']).toMatchObject({
      displayRange: '13–14',
      numbers: [13, 14],
      slotCount: 2,
      taskType: 'multiple-select',
    });
    for (const interaction of Object.values(projection.interactions)) {
      expect(interaction).not.toHaveProperty('scoringRule');
      expect(interaction).not.toHaveProperty('acceptedAnswers');
      expect(interaction).not.toHaveProperty('acceptedAnswerGroups');
    }

    // Stringified payload must contain ZERO canonical answer keys or private transcript text
    const serialized = JSON.stringify(projection);
    expect(serialized).not.toContain('scoringRule');
    expect(serialized).not.toContain('acceptedAnswers');
    expect(serialized).not.toContain('acceptedAnswerGroups');
    expect(serialized).not.toContain('Good morning, Oakwood Sports Centre.');

    // Deep check: canary answer keys and unapproved extra fields on taskGroups/optionSets must never leak
    const docWithCanaries = {
      ...doc,
      taskGroups: {
        ...doc.taskGroups,
        'g1-form': {
          ...doc.taskGroups['g1-form']!,
          secretTeacherNote: 'SECRET_GROUP_LEAK_42',
        } as any,
      },
      optionSets: {
        ...doc.optionSets,
        'os-mc-11': {
          ...doc.optionSets['os-mc-11']!,
          secretAnswerHint: 'SECRET_OPTIONSET_LEAK_42',
        } as any,
      },
      interactions: {
        ...doc.interactions,
        i1: {
          ...doc.interactions.i1!,
          scoringRule: { acceptedAnswers: ['CANARY_SINGLE_ANSWER_999'] },
        },
        'i9-10': {
          ...doc.interactions['i9-10']!,
          scoringRule: {
            acceptedAnswers: [],
            acceptedAnswerGroups: [['CANARY_GROUP_A_999'], ['CANARY_GROUP_B_999']],
          },
        },
      },
    };
    const canarySerialized = JSON.stringify(buildListeningV2StudentProjection(docWithCanaries));
    expect(canarySerialized).not.toContain('CANARY_SINGLE_ANSWER_999');
    expect(canarySerialized).not.toContain('CANARY_GROUP_A_999');
    expect(canarySerialized).not.toContain('CANARY_GROUP_B_999');
    expect(canarySerialized).not.toContain('SECRET_GROUP_LEAK_42');
    expect(canarySerialized).not.toContain('SECRET_OPTIONSET_LEAK_42');
    expect(serialized).not.toContain('Harrison');
    expect(serialized).not.toContain('shared database');
    expect(serialized).not.toContain('asphalt');
  });

  it('builds a preview projection with engine marker and optional transcript inclusion', () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const preview = buildListeningV2PreviewProjection(doc, { includeTranscript: true });

    expect(preview.projectionKind).toBe('preview');
    expect(preview.engine).toBe(LISTENING_V2_ENGINE);
    expect(preview.parts[0].transcript).toHaveLength(1);
    expect(JSON.stringify(preview)).not.toContain('scoringRule');
    expect(JSON.stringify(preview)).not.toContain('Harrison');
  });

  it('redacts externalAudio provider reference into opaque assetId with empty audioUrl', () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const externalDoc = {
      ...doc,
      parts: [
        {
          ...doc.parts[0],
          audio: {
            audioUrl: 'https://private-b2.example/secret-url.mp3',
            streamUrl: 'https://private-b2.example/stream.mp3',
            externalAudio: { assetId: 'b2-asset-uuid-1', scope: 'section' as const },
          },
        },
        doc.parts[1],
        doc.parts[2],
        doc.parts[3],
      ] as typeof doc.parts,
    };

    const projection = buildListeningV2StudentProjection(externalDoc);
    expect(projection.parts[0].audio).toEqual({
      audioUrl: '',
      assetId: 'b2-asset-uuid-1',
    });
    expect(JSON.stringify(projection)).not.toContain('private-b2.example');
  });

  it('sliceProjectionToPart filters parts and orderedInteractions while preserving Part 2-4 original Q# numbers', () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const fullProjection = buildListeningV2StudentProjection(doc);

    const part2 = sliceProjectionToPart(fullProjection, 2);
    expect(part2.parts).toHaveLength(1);
    expect(part2.parts[0]?.partNumber).toBe(2);
    expect(part2.totalQuestions).toBe(10);
    expect(part2.numbering.totalQuestions).toBe(10);
    expect(part2.numbering.orderedInteractions.every((item) => item.partNumber === 2)).toBe(true);
    // Original Q# numbers (11..20) are preserved in both orderedInteractions and byInteractionId
    expect(part2.numbering.orderedInteractions[0]?.start).toBe(11);
    expect(part2.numbering.byInteractionId['i13-14']?.displayRange).toBe('13–14');
    expect(part2.numbering.byInteractionId['i13-14']?.numbers).toEqual([13, 14]);

    const part4 = sliceProjectionToPart(fullProjection, 4);
    expect(part4.parts).toHaveLength(1);
    expect(part4.parts[0]?.partNumber).toBe(4);
    expect(part4.numbering.orderedInteractions[0]?.start).toBe(31);
    expect(part4.numbering.orderedInteractions.at(-1)?.end).toBe(40);
  });
});
