import { describe, it, expect, vi } from 'vitest';
import {
  readThcsCourseSummaries,
  readThcsSourceReview,
  readThcsStudentTest,
  submitThcsStudentAttempt,
} from '../thcsStudentClient';

describe('thcsStudentClient', () => {
  const optionsBase = {
    workerOrigin: 'https://upload-signer.example',
    getIdToken: async () => 'test-token',
  };

  it('chunks course_summary requests into <= 20 testIds to stay within Cloudflare Free subrequest limits', async () => {
    const requestedChunks: string[][] = [];
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { mode: string; courseId: string; testIds: string[] };
      expect(body.mode).toBe('course_summary');
      expect(body.courseId).toBe('course-1');
      expect(body.testIds.length).toBeLessThanOrEqual(20);
      requestedChunks.push(body.testIds);
      return Response.json({
        summaries: Object.fromEntries(
          body.testIds.map((id) => [
            id,
            {
              id,
              title: `Test ${id}`,
              duration: 45,
              sectionCount: 2,
              questionCount: 10,
              hasExternalAudio: false,
              externalAudioVersionId: null,
            },
          ]),
        ),
      });
    });

    const ids = Array.from({ length: 25 }, (_, idx) => `thcs-${idx + 1}`);
    const summaries = await readThcsCourseSummaries(
      { courseId: 'course-1', testIds: [...ids, 'thcs-1'] },
      { ...optionsBase, fetchImpl },
    );

    expect(requestedChunks).toHaveLength(2);
    expect(requestedChunks[0]).toHaveLength(20);
    expect(requestedChunks[1]).toHaveLength(5);
    expect(Object.keys(summaries)).toHaveLength(25);
  });

  it('reads server-shuffled THCS test, source_review, and submits via r2-upload-signer', async () => {
    const fetchImpl = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url);
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if (target.endsWith('/api/thcs/student/read') && body.mode === 'homework') {
        return Response.json({
          document: { id: 'thcs-1', metadata: { title: 'Midterm', duration: 45 }, sections: [] },
          serverShuffled: true,
          shuffleSeed: 'hw_att_1',
        });
      }
      if (target.endsWith('/api/thcs/student/read') && body.mode === 'source_review') {
        return Response.json({
          source: { id: 'thcs-1', metadata: { title: 'Midterm', duration: 45 }, sections: [] },
        });
      }
      if (target.endsWith('/api/thcs/student/submit')) {
        return Response.json({
          resultId: 'res-thcs-1',
          totalScore: 8,
          maxScore: 10,
          percentage: 80,
          scaledScore: 8,
          pendingWritingCount: 0,
          gradingStatus: 'fully-graded',
          questionCorrectMap: { '1': true },
        });
      }
      throw new Error(`Unexpected URL ${target}`);
    });

    const readRes = await readThcsStudentTest(
      { mode: 'homework', testId: 'thcs-1', homeworkId: 'hw-1', attemptId: 'hw_att_1' },
      { ...optionsBase, fetchImpl },
    );
    expect(readRes.serverShuffled).toBe(true);
    expect(readRes.shuffleSeed).toBe('hw_att_1');

    const review = await readThcsSourceReview('res-thcs-1', { ...optionsBase, fetchImpl });
    expect(review?.id).toBe('thcs-1');

    const submitRes = await submitThcsStudentAttempt(
      {
        mode: 'homework',
        testId: 'thcs-1',
        homeworkId: 'hw-1',
        attemptId: 'hw_att_1',
        answers: { '1': 'A' },
        timeElapsed: 120,
        operationId: '11111111-1111-4111-8111-111111111111',
      },
      { ...optionsBase, fetchImpl },
    );
    expect(submitRes.resultId).toBe('res-thcs-1');
    expect(submitRes.scaledScore).toBe(8);
  });
});
