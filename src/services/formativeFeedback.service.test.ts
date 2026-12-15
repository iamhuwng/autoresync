import { formativeFeedbackTask } from '../../cloudflare/src/ai-gateway/tasks/learning.ts';
import { formativeInput } from '../../cloudflare/src/ai-gateway/tasks/formative.ts';
import { INBOUND_MAX_BYTES } from '../../cloudflare/src/ai-gateway/tasks/routing.ts';
import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  buildFeedbackInput,
  buildFallbackQuestionExplanation,
  generateFormativeFeedbackSnapshot,
  getRenderableQuestionExplanations,
  isWeakQuestionExplanation,
  needsAiFeedbackUpgrade,
  validateAIFeedbackResponse,
} from './formativeFeedback.service';

vi.mock('firebase/auth', () => ({
  getAuth: () => ({
    currentUser: {
      getIdToken: async () => 'test-token',
    },
  }),
}));

function makeGatewaySuccessResponse(payload: unknown, model = 'gemini/gemini-3.5-flash-lite') {
  return Response.json({
    text: JSON.stringify(payload),
    meta: {
      provider: model.startsWith('cf/') ? 'workers-ai' : 'gemini',
      model,
      taskVersion: 2,
      attempts: [{ model, outcome: 'ok' }],
    },
  });
}

describe('formativeFeedback.service', () => {
  it('flags the old boilerplate explanation as weak', () => {
    expect(
      isWeakQuestionExplanation(
        'You chose "D", but the correct answer is "B". Review the grammar rule or vocabulary pattern behind this question and try again with similar exercises.',
      ),
    ).toBe(true);

    expect(
      isWeakQuestionExplanation(
        'This question tests present perfect in the sentence "She has lived here since 2020." You chose "lived", but the correct answer is "has lived" because "since 2020" requires the present perfect to connect past time with the present. To solve it correctly, identify the time marker first and then choose the verb form that matches that timeline.',
      ),
    ).toBe(false);

    expect(
      isWeakQuestionExplanation(
        'This question tests sentence arrangement in the context of "a. Maria: When I told my parents I wanted to study engineering...". You left this question unanswered, but the correct answer is "C" (c-e-a-d-b). Missing a response here usually means the key grammar or meaning clue in the prompt was not fully tracked. The correct answer works because the correct answer is the option that works with both the language pattern and the overall meaning of the prompt. When you review it, go back to Sentence Arrangement and trace the exact clue before choosing again. A reliable way to solve questions like this is to read the whole prompt carefully, identify the key clue that controls the answer, remove options that only partially fit, and then select the answer that remains correct in full context.',
      ),
    ).toBe(true);

    expect(
      isWeakQuestionExplanation(
        'The strongest clue for this question is "Beyond Boundaries: Inventions That Break the Rules and Set New Standards". Because you left it blank, the fastest way in is to anchor your answer to that exact clue instead of trying to remember the whole passage at once. The correct answer is "B" (challenge) because it is the option that preserves the full meaning of the relevant line, not just part of the topic. A good method is to find the key line first, paraphrase it in simple words, and then choose the option that says the same thing without adding or changing information.',
      ),
    ).toBe(true);

    expect(
      isWeakQuestionExplanation(
        'This is an ordering question, so the key is to find the sentence that can open the paragraph without depending on anything earlier. Sentence d has to come first because it introduces the main situation before the later sentences react to it or add consequences. A common trap here is that several orders look possible at first, but only one sequence lets every sentence connect smoothly to the one before it. When you solve these questions, lock the opening sentence first, then use pronouns, connectors, and repeated ideas to test each next link instead of guessing the whole order at once.',
      ),
    ).toBe(true);
  });

  it('rejects AI responses that miss or weaken required wrong-answer explanations', () => {
    const raw = {
      questionTopics: {
        Q1: { topic: 'vocabulary in context', category: 'Reading' },
      },
      questionExplanations: {
        Q1: 'The strongest clue for this question is "Beyond Boundaries". Because you left it blank, the fastest way in is to anchor your answer to that exact clue instead of trying to remember the whole passage at once. The correct answer is "B" because it preserves the full meaning of the line. A good method is to find the key line first, paraphrase it in simple words, and then choose the option that says the same thing without adding or changing information.',
      },
      feedback: {
        summary: 'You need more practice with reading comprehension.',
        strengths: '',
        revision: '',
        critical: '',
      },
      studyRecommendations: [],
    };

    expect(validateAIFeedbackResponse(raw, ['1'])).toBeNull();
    expect(validateAIFeedbackResponse(raw, ['2'])).toBeNull();
  });

  it('filters weak saved question explanations out of the renderable map', () => {
    const strongExplanation = 'This question tests the present perfect. The clue "since 2020" shows the action started in the past and still continues now, so "has lived" works while "lived" wrongly finishes the action in the past. Use has/have + past participle when a past starting point is still connected to the present.';
    expect(
      getRenderableQuestionExplanations({
        Q1: 'You did not answer this question. The correct answer is "D". Review the grammar rule or vocabulary pattern behind this question and try again with similar exercises.',
        '2': strongExplanation,
      }),
    ).toEqual({
      '2': strongExplanation,
    });
  });

  it('builds a detailed sentence-arrangement fallback explanation from the original prompt', () => {
    const explanation = buildFallbackQuestionExplanation(
      12,
      {
        questionNumber: 12,
        isCorrect: false,
        studentAnswer: '',
        correctAnswer: 'C',
        pointsEarned: 0,
        pointsMax: 1,
      } as any,
      {
        intent: 'sentence-arrangement',
        text: 'a. Maria: When I told my parents I wanted to study engineering, they seemed worried. b. Their reaction made me doubt myself for a while. c. At first, I felt excited because I had finally chosen the career I really wanted. d. Later, my science teacher encouraged me to trust my ability. e. Then they suggested I consider nursing instead.',
        options: ['a-b-c-d-e', 'b-a-d-c-e', 'c-a-e-b-d', 'e-c-a-b-d'],
      },
    );

    expect(explanation).toContain('Sentence c has to come first');
    expect(explanation).toContain('c-a-e-b-d');
    expect(explanation).toContain('Sentence a');
    expect(explanation).toContain('Sentence e');
    expect(explanation).not.toContain('A reliable way to solve questions like this is to');
  });

  it('builds a clue-based grammar fallback explanation instead of generic scaffolding', () => {
    const explanation = buildFallbackQuestionExplanation(
      5,
      {
        questionNumber: 5,
        isCorrect: false,
        studentAnswer: 'B',
        correctAnswer: 'C',
        pointsEarned: 0,
        pointsMax: 1,
      } as any,
      {
        intent: 'mcq-grammar',
        text: 'She ___ in Hanoi since 2020.',
        options: ['lives', 'lived', 'has lived', 'was living'],
      },
    );

    expect(explanation).toContain('"since"');
    expect(explanation).toContain('"B" (lived)');
    expect(explanation).toContain('"C" (has lived)');
    expect(explanation).toContain('present perfect');
    expect(explanation).not.toContain('The correct answer works because the correct answer is');
  });

  it('includes approved-book chapter recommendation instructions in the THCS prompt', () => {
    const gradingResult = {
      totalPoints: 7,
      maxPoints: 10,
      scaledScore: 7.0,
      sectionResults: [],
      questionResults: {
        5: {
          questionNumber: 5,
          isCorrect: false,
          studentAnswer: 'B',
          correctAnswer: 'C',
          pointsEarned: 0,
          pointsMax: 1,
        },
      },
    } as any;

    const sections = [
      {
        id: 'section-1',
        name: 'Grammar',
        questions: [
          {
            questionNumber: 5,
            questionText: 'Choose the best answer.',
            type: 'mcq-grammar',
            options: ['A', 'B', 'C', 'D'],
            correctAnswer: 'C',
          },
        ],
      },
    ] as any;

    const input = buildFeedbackInput(gradingResult, sections, {
      title: 'THCS Progress Check',
      gradeLevel: 8,
      family: 'thcs',
      type: 'THCS-THPT',
    });
    const prompt = formativeFeedbackTask.buildPrompt(formativeInput.parse(input));

    expect(prompt.user).toContain('Approved study books');
    expect(prompt.user).toContain('English Grammar in Use (5th Edition)');
    expect(prompt.user).toContain('"studyRecommendations"');
    expect(prompt.user).toContain('"sectionTitle"');
  });

  it('labels unanswered THCS responses as unanswered in the AI prompt', () => {
    const gradingResult = {
      totalPoints: 0,
      maxPoints: 1,
      scaledScore: 0,
      sectionResults: [],
      questionResults: {
        1: {
          questionNumber: 1,
          isCorrect: false,
          studentAnswer: '',
          correctAnswer: 'B',
          pointsEarned: 0,
          pointsMax: 1,
        },
      },
    } as any;

    const sections = [
      {
        id: 'section-1',
        name: 'Grammar',
        questions: [
          {
            questionNumber: 1,
            questionText: 'Choose the best answer.',
            type: 'mcq-grammar',
            options: ['challenger', 'challenge', 'challenging', 'challenged'],
            correctAnswer: 'B',
          },
        ],
      },
    ] as any;

    const input = buildFeedbackInput(gradingResult, sections, {
      title: 'THCS Progress Check',
      gradeLevel: 8,
      family: 'thcs',
      type: 'THCS-THPT',
    });
    const prompt = formativeFeedbackTask.buildPrompt(formativeInput.parse(input));

    expect(prompt.user).toContain('Answer status: UNANSWERED');
    expect(prompt.user).toContain('Student answer: "No answer provided"');
    expect(prompt.user).not.toContain('Student chose:');
    expect(prompt.user).toContain('Never say the student chose an option when Answer status is UNANSWERED');
  });

  it('uses the IELTS-specific prompt branch when metadata family is ielts', () => {
    const gradingResult = {
      totalPoints: 30,
      maxPoints: 40,
      scaledScore: 6.5,
      sectionResults: [
        {
          sectionId: 'passage-1',
          sectionName: 'Passage 1',
          pointsEarned: 10,
          pointsMax: 13,
          correctCount: 10,
          totalCount: 13,
          percentage: 76.9,
          intentBreakdown: {
            true_false_not_given: { correct: 4, total: 6 },
            matching: { correct: 6, total: 7 },
          },
        },
      ],
      questionResults: {
        1: {
          questionNumber: 1,
          isCorrect: false,
          studentAnswer: 'False',
          correctAnswer: 'True',
          pointsEarned: 0,
          pointsMax: 1,
        },
      },
    } as any;

    const sections = [
      {
        id: 'passage-1',
        name: 'Passage 1',
        questions: [
          {
            questionNumber: 1,
            questionText: 'Question 1',
            type: 'true_false_not_given',
          },
        ],
      },
    ] as any;

    const input = buildFeedbackInput(gradingResult, sections, {
      title: 'IELTS Reading Test 1',
      gradeLevel: 9,
      family: 'ielts',
      type: 'ielts_reading',
      bandScore: 6.5,
      timeSpent: 2100,
      totalQuestions: 40,
      passageResults: [
        { passageName: 'Passage 1', questionRange: [1, 13], correct: 10, total: 13, percentage: 76.9 },
      ],
    });
    const prompt = formativeFeedbackTask.buildPrompt(formativeInput.parse(input));

    expect(prompt.system).toContain('IELTS tutor');
    expect(prompt.user).toContain('Band score');
    expect(prompt.user).toContain('Segment performance');
    expect(prompt.user).toContain('Question-type analysis');
    expect(prompt.user).toContain('time-management advice');
    expect(prompt.user).toContain('Grammar for IELTS');
    expect(prompt.user).toContain('"studyRecommendations"');
  });

  it('labels IELTS listening prompts with part-based breakdown metadata', () => {
    const gradingResult = {
      totalPoints: 33,
      maxPoints: 40,
      scaledScore: 7.5,
      sectionResults: [
        {
          sectionId: 'part-1',
          sectionName: 'Part 1',
          pointsEarned: 8,
          pointsMax: 10,
          correctCount: 8,
          totalCount: 10,
          percentage: 80,
          intentBreakdown: {
            form_completion: { correct: 8, total: 10 },
          },
        },
      ],
      questionResults: {
        1: {
          questionNumber: 1,
          isCorrect: false,
          studentAnswer: '',
          correctAnswer: 'railway station',
          pointsEarned: 0,
          pointsMax: 1,
        },
      },
    } as any;

    const sections = [
      {
        id: 'part-1',
        name: 'Part 1',
        questions: [
          {
            questionNumber: 1,
            questionText: 'Question 1',
            type: 'form_completion',
          },
        ],
      },
    ] as any;

    const input = buildFeedbackInput(gradingResult, sections, {
      title: 'IELTS Listening Test 1',
      gradeLevel: 9,
      family: 'ielts',
      type: 'ielts_listening',
      formatKind: 'ielts-listening',
      segmentLabel: 'Part',
      bandScore: 7.5,
      timeSpent: 2100,
      totalQuestions: 40,
      passageResults: [
        { passageName: 'Part 1', questionRange: [1, 10], correct: 8, total: 10, percentage: 80 },
      ],
    });
    const prompt = formativeFeedbackTask.buildPrompt(formativeInput.parse(input));

    expect(prompt.system).toContain('IELTS tutor');
    expect(prompt.user).toContain('Segment label: Part');
    expect(prompt.user).toContain('Segment performance');
    expect(prompt.user).toContain('Question-type analysis');
    expect(prompt.user).toContain('time-management advice');
    expect(prompt.user).toContain('"studyRecommendations"');
  });

  it('marks saved AI feedback for upgrade when blank answers are described as chosen answers', () => {
    const feedback = {
      totalCorrect: 0,
      totalQuestions: 1,
      generationMode: 'ai',
      aiFeedback: {
        summary: 'Needs revision.',
        strengths: '',
        revision: 'Focus on grammar.',
        critical: '',
      },
      questionExplanations: {
        '1': 'The student chose "challenger", but the correct answer is "challenge" because the sentence needs a verb.',
      },
      fallbackQuestionExplanations: {
        '1': 'Because you left it blank, the best starting point is to identify the controlling clue in the sentence first, then test each option against that clue.',
      },
    } as any;

    const questionResults = [
      {
        questionNumber: 1,
        isCorrect: false,
        studentAnswer: '—',
        correctAnswer: 'B',
      },
    ] as any;

    expect(needsAiFeedbackUpgrade(feedback, questionResults)).toBe(true);
  });

  describe('live gateway resilience regressions', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    });

    it('preserves valid explanations when validateAIFeedbackResponse is called with default requiredExplanationKeys', () => {
      const strongExplanation =
        'This IELTS Reading short-answer item tests locating specific facts in Passage 1. Because you left the question blank and did not provide an answer, focus on scanning paragraph 2 for the exact date synonym. The passage explicitly states the museum opened in 1924, so "1924" is the correct answer. Always underline the keyword in the question before scanning.';
      const validated = validateAIFeedbackResponse({
        questionTopics: {
          '3': { topic: 'Short Answer Scanning', category: 'Reading' },
        },
        questionExplanations: {
          '3': strongExplanation,
        },
        feedback: {
          summary: 'Band 6.0 reading performance with solid gist comprehension.',
          strengths: 'Strong accuracy on Passage 1 detail items.',
          revision: 'Practice scanning for numbers in short-answer questions.',
          critical: 'Manage time to avoid leaving final items blank.',
        },
        studyRecommendations: [
          {
            skillTag: 'Grammar Accuracy',
            questionNumbers: [3],
            guidance: 'Review core grammar patterns to avoid careless mistakes.',
            resources: [
              {
                bookTitle: 'English Grammar in Use (5th Edition)',
                author: 'Raymond Murphy (Cambridge University Press)',
                sectionTitle: 'Unit 7: Present perfect 1',
                reason: 'Reinforces tense accuracy for reading paraphrases.',
              },
            ],
          },
        ],
      });

      expect(validated).not.toBeNull();
      expect(validated?.questionExplanations).toEqual({ '3': strongExplanation });
      expect(validated?.studyRecommendations[0]?.resources[0]).toMatchObject({
        bookTitle: 'English Grammar in Use (5th Edition)',
        author: 'Raymond Murphy',
      });
    });

    it('filters extra correct-question explanations cleanly without failing the batch', () => {
      const q1Explanation =
        'This IELTS Reading question tests True/False/Not Given paraphrase matching in Passage 1. You chose FALSE, which misses the synonym "rapid expansion" in paragraph 2 that directly confirms the statement. Therefore TRUE is correct. Always match the full claim against the exact sentence in the passage.';
      const q2ExtraExplanation =
        'This IELTS Reading question tests matching headings in Passage 1. You answered correctly by linking the topic sentence in paragraph 3 to the heading about renewable energy investment. Keep using topic sentences to confirm paragraph focus quickly.';

      const validated = validateAIFeedbackResponse(
        {
          questionTopics: {
            '1': { topic: 'True/False/Not Given', category: 'Reading' },
            '2': { topic: 'Matching Headings', category: 'Reading' },
          },
          questionExplanations: {
            '1': q1Explanation,
            '2': q2ExtraExplanation,
          },
          feedback: {
            summary: 'Good overall accuracy with one TFNG miss in Passage 1.',
            strengths: 'Strong heading matching on Q2.',
            revision: 'Double-check synonym paraphrases in TFNG statements.',
            critical: '',
          },
          studyRecommendations: [],
        },
        ['1'],
        { kind: 'ielts-reading' },
      );

      expect(validated).not.toBeNull();
      expect(validated?.questionExplanations).toEqual({ '1': q1Explanation });
    });

    it('accepts natural Gemini unanswered phrasings and still rejects hallucinated chosen answers on blank items', async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      vi.stubEnv('VITE_THCS_GEMMA_WORKER_URL', 'https://gateway.example');

      const gradingResult = {
        testId: 'ielts-3q',
        studentId: 'student-1',
        totalPoints: 1,
        maxPoints: 3,
        scaledScore: 4.5,
        sectionResults: [],
        questionResults: {
          1: { questionNumber: 1, isCorrect: true, studentAnswer: 'TRUE', correctAnswer: 'TRUE', pointsEarned: 1, pointsMax: 1 },
          2: { questionNumber: 2, isCorrect: false, studentAnswer: 'FALSE', correctAnswer: 'NOT GIVEN', pointsEarned: 0, pointsMax: 1 },
          3: { questionNumber: 3, isCorrect: false, studentAnswer: '', correctAnswer: 'solar panels', pointsEarned: 0, pointsMax: 1 },
        },
      } as any;

      const sections = [
        {
          id: 'passage-1',
          name: 'Passage 1',
          passage: { content: 'Paragraph 1 discusses how coastal towns installed solar panels to lower energy bills.' },
          questions: [
            { questionNumber: 1, questionText: 'Coastal towns reduced energy bills.', type: 'true_false_not_given', correctAnswer: 'TRUE' },
            { questionNumber: 2, questionText: 'All residents voted for the plan.', type: 'true_false_not_given', correctAnswer: 'NOT GIVEN' },
            { questionNumber: 3, questionText: 'What equipment did towns install?', type: 'short_answer', correctAnswer: 'solar panels' },
          ],
        },
      ] as any;

      const meta = {
        title: 'IELTS Reading Mini Check',
        gradeLevel: 9,
        family: 'ielts' as const,
        kind: 'ielts-reading' as const,
        formatKind: 'ielts-reading' as const,
        bandScore: 4.5,
        totalQuestions: 3,
        timeSpent: 420,
      };

      const basePayload = {
        questionTopics: {
          '1': { topic: 'True/False/Not Given', category: 'Reading' },
          '2': { topic: 'True/False/Not Given', category: 'Reading' },
          '3': { topic: 'Short Answer', category: 'Reading' },
        },
        feedback: {
          summary: 'Band 4.5 performance showing careful work on Q1 but gaps on Q2 and Q3.',
          strengths: 'Passage 1 factual confirmation on Q1 was accurate.',
          revision: 'Distinguish FALSE from NOT GIVEN and scan for short-answer keywords.',
          critical: 'Pace yourself so Short Answer items are never left blank.',
        },
        studyRecommendations: [],
      };

      const q2Valid =
        'This is a True/False/Not Given question testing whether Passage 1 mentions a resident vote. You chose FALSE, which requires a direct contradiction in the passage, whereas the text simply omits any mention of a vote. Therefore NOT GIVEN is correct. Check whether the passage actually disagrees before choosing FALSE.';

      // 1) Live Gemini wording for unanswered Q3 + extra Q1 explanation should PASS (and filter Q1 out)
      fetchMock.mockResolvedValueOnce(
        makeGatewaySuccessResponse({
          ...basePayload,
          questionExplanations: {
            '1': 'Extra explanation for correct Q1 that should be filtered out cleanly without failing the batch because Passage 1 confirms it.',
            '2': q2Valid,
            '3': 'This is a Short Answer question where the student left the question blank and did not provide an answer. The passage explicitly states in paragraph 1 that coastal towns installed solar panels, so "solar panels" fits the word limit. Scan for action verbs like "installed" to locate short answers fast.',
          },
        }),
      );

      const goodSnapshot = await generateFormativeFeedbackSnapshot(gradingResult, sections, meta, 'result-ielts-3q-good');
      expect(goodSnapshot.aiApplied).toBe(true);
      expect(goodSnapshot.mode).toBe('ai');
      expect(Object.keys(goodSnapshot.feedback.questionExplanations || {}).sort()).toEqual(['2', '3']);
      expect(needsAiFeedbackUpgrade(goodSnapshot.feedback, gradingResult.questionResults, meta)).toBe(false);

      // 2) Hallucinated "you chose B" on unanswered Q3 must still be rejected
      fetchMock.mockResolvedValueOnce(
        makeGatewaySuccessResponse({
          ...basePayload,
          questionExplanations: {
            '2': q2Valid,
            '3': 'This is a Short Answer question in Passage 1. You chose B, which does not match paragraph 1 where coastal towns installed solar panels. Always check the exact wording in the passage before transferring your answer.',
          },
        }),
      );

      const hallucinatedSnapshot = await generateFormativeFeedbackSnapshot(gradingResult, sections, meta, 'result-ielts-3q-bad');
      expect(hallucinatedSnapshot.aiApplied).toBe(false);
      expect(hallucinatedSnapshot.mode).toBe('deterministic');
    });

    it('accepts a 40Q IELTS result with 7/40 valid AI explanations, canonicalizes publisher-appended authors, and does not trigger needsAiFeedbackUpgrade', async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      vi.stubEnv('VITE_THCS_GEMMA_WORKER_URL', 'https://gateway.example');

      const questionResults: Record<number, any> = {};
      const sections: any[] = [];
      const passageRanges: Array<[string, number, number]> = [
        ['Passage 1', 1, 13],
        ['Passage 2', 14, 26],
        ['Passage 3', 27, 40],
      ];

      for (const [name, start, end] of passageRanges) {
        const questions: any[] = [];
        for (let q = start; q <= end; q += 1) {
          const isUnanswered = q % 5 === 0;
          questionResults[q] = {
            questionNumber: q,
            isCorrect: false,
            studentAnswer: isUnanswered ? '' : 'FALSE',
            correctAnswer: 'TRUE',
            pointsEarned: 0,
            pointsMax: 1,
          };
          questions.push({
            questionNumber: q,
            questionText: `Statement ${q} regarding ${name}.`,
            type: 'true_false_not_given',
            correctAnswer: 'TRUE',
          });
        }
        sections.push({
          id: name.toLowerCase().replace(/\s+/g, '-'),
          name,
          passage: { content: `${name} discusses research findings across multiple paragraphs.` },
          questions,
        });
      }

      const gradingResult = {
        testId: 'ielts-40q',
        studentId: 'student-1',
        totalPoints: 0,
        maxPoints: 40,
        scaledScore: 0,
        sectionResults: [],
        questionResults,
      } as any;

      const meta = {
        title: 'IELTS Reading Full Mock 40Q',
        gradeLevel: 12,
        family: 'ielts' as const,
        kind: 'ielts-reading' as const,
        formatKind: 'ielts-reading' as const,
        bandScore: 0,
        totalQuestions: 40,
        timeSpent: 1800,
        passageResults: [
          { passageName: 'Passage 1', questionRange: [1, 13] as [number, number], correct: 0, total: 13, percentage: 0 },
          { passageName: 'Passage 2', questionRange: [14, 26] as [number, number], correct: 0, total: 13, percentage: 0 },
          { passageName: 'Passage 3', questionRange: [27, 40] as [number, number], correct: 0, total: 14, percentage: 0 },
        ],
      };

      const allTopics: Record<string, { topic: string; category: string }> = {};
      for (let q = 1; q <= 40; q += 1) {
        allTopics[String(q)] = { topic: 'True/False/Not Given', category: 'Reading' };
      }

      // Live-style partial coverage (7 explanations + 1 hallucinated blank item that should be dropped without failing the batch)
      const partialExplanations: Record<string, string> = {};
      for (const qNum of [1, 4, 8, 14, 19, 28, 34]) {
        partialExplanations[String(qNum)] =
          `This IELTS Reading True/False/Not Given item tests paraphrase recognition in the passage for Q${qNum}. You chose FALSE, which misreads the supporting paragraph clue that directly confirms the statement. Therefore TRUE is the right answer. Underline key qualifiers and verify synonyms before deciding.`;
      }
      // Q5 is blank — hallucinated "You chose B" must be dropped cleanly while preserving the 7 valid explanations
      partialExplanations['5'] =
        'This IELTS Reading question tests scanning in Passage 1. You chose B, which contradicts paragraph 2. Always verify the exact paragraph before answering.';

      fetchMock.mockResolvedValueOnce(
        makeGatewaySuccessResponse(
          {
            questionTopics: allTopics,
            questionExplanations: partialExplanations,
            feedback: {
              summary: 'Band 0.0 diagnostic attempt highlighting key opportunities across all three IELTS Reading passages.',
              strengths: 'You completed the timed session and surfaced clear TFNG patterns to target first.',
              revision: 'Focus on Passage 1-3 True/False/Not Given paraphrases and locating exact paragraph evidence.',
              critical: 'Spend 15-20 minutes per passage and never leave questions unanswered at the end.',
            },
            studyRecommendations: [
              {
                skillTag: 'IELTS Reading Paraphrase',
                questionNumbers: [1, 4, 8],
                guidance: 'Practice locating synonym paraphrases in Passage 1-3.',
                resources: [
                  {
                    bookTitle: 'The Official Cambridge Guide to IELTS',
                    author: 'Pauline Cullen & Amanda French (Cambridge University Press)',
                    sectionTitle: 'Reading Skills Unit 3: Identifying Information (TFNG)',
                    reason: 'Directly trains distinguishing TRUE, FALSE, and NOT GIVEN clues.',
                  },
                ],
              },
              {
                skillTag: 'Grammar Foundations',
                questionNumbers: [14, 19],
                guidance: 'Strengthen sentence structure recognition for complex academic clauses.',
                resources: [
                  {
                    bookTitle: 'English Grammar in Use (5th Edition)',
                    author: 'Raymond Murphy (Cambridge University Press)',
                    sectionTitle: 'Units 92-95: Relative Clauses',
                    reason: 'Helps unpack long academic sentences accurately.',
                  },
                ],
              },
            ],
          },
          'cf/gemma-4-26b-a4b-it',
        ),
      );

      const snapshot = await generateFormativeFeedbackSnapshot(gradingResult, sections, meta, 'reading-v2-result-40q');
      expect(snapshot.aiApplied).toBe(true);
      expect(snapshot.mode).toBe('ai');
      expect(snapshot.feedback.aiModel).toBe('cf/gemma-4-26b-a4b-it');
      expect(Object.keys(snapshot.feedback.questionExplanations || {}).sort((a, b) => Number(a) - Number(b))).toEqual([
        '1', '4', '8', '14', '19', '28', '34',
      ]);
      expect(snapshot.feedback.questionExplanations?.['5']).toBeUndefined();
      expect(snapshot.feedback.studyRecommendations).toHaveLength(2);
      expect(snapshot.feedback.studyRecommendations?.[1]?.resources[0]).toMatchObject({
        bookTitle: 'English Grammar in Use (5th Edition)',
        author: 'Raymond Murphy',
      });
      expect(Object.keys(snapshot.feedback.fallbackQuestionExplanations || {})).toHaveLength(40);

      // Must NOT trigger an infinite auto-upgrade loop when checked with a saved TestResultRecord-shaped context
      const savedResultRecordLike = {
        testType: 'ielts_reading',
        testSkill: 'reading',
        bandScore: 0,
        ieltsData: { passageResults: meta.passageResults },
      } as any;
      expect(needsAiFeedbackUpgrade(snapshot.feedback, Object.values(questionResults), savedResultRecordLike)).toBe(false);
    });

    it('bounds 155Q multi-section THCS inputs under 180 KB with round-robin cross-section coverage and validates cleanly', async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      vi.stubEnv('VITE_THCS_GEMMA_WORKER_URL', 'https://gateway.example');

      const sectionSpecs = [
        { name: 'Section 1: Phonetics', count: 20, intent: 'pronunciation' },
        { name: 'Section 2: Grammar', count: 20, intent: 'mcq-grammar' },
        { name: 'Section 3: Vocabulary', count: 20, intent: 'mcq-vocabulary' },
        { name: 'Section 4: Cloze Passage', count: 20, intent: 'cloze' },
        { name: 'Section 5: Reading Passage 1', count: 20, intent: 'reading-comprehension' },
        { name: 'Section 6: Reading Passage 2', count: 20, intent: 'reading-comprehension' },
        { name: 'Section 7: Error Identification', count: 20, intent: 'error-identification' },
        { name: 'Section 8: Sentence Transformation', count: 15, intent: 'sentence-rewrite' },
      ];

      const questionResults: Record<number, any> = {};
      const sectionResults: any[] = [];
      const sections: any[] = [];
      let nextQ = 1;
      let totalCorrect = 0;

      for (let sIdx = 0; sIdx < sectionSpecs.length; sIdx += 1) {
        const spec = sectionSpecs[sIdx];
        const sectionQuestions: any[] = [];
        let sectionCorrect = 0;

        for (let i = 0; i < spec.count; i += 1) {
          const qNum = nextQ++;
          const isCorrect = i % 3 === 0;
          if (isCorrect) {
            sectionCorrect += 1;
            totalCorrect += 1;
          }
          questionResults[qNum] = {
            questionNumber: qNum,
            isCorrect,
            studentAnswer: isCorrect ? 'C' : (i % 5 === 0 ? '' : 'B'),
            correctAnswer: 'C',
            pointsEarned: isCorrect ? 1 : 0,
            pointsMax: 1,
          };
          sectionQuestions.push({
            questionNumber: qNum,
            questionText: `Q${qNum} (${spec.name}): ${'Choose the best grammatical form for this Vietnamese THCS sentence. '.repeat(30)}`,
            type: spec.intent,
            intent: spec.intent,
            options: ['option A '.repeat(25), 'option B '.repeat(25), 'option C '.repeat(25), 'option D '.repeat(25)],
            correctAnswer: 'C',
          });
        }

        sectionResults.push({
          sectionId: `sec-${sIdx + 1}`,
          sectionName: spec.name,
          pointsEarned: sectionCorrect,
          pointsMax: spec.count,
          correctCount: sectionCorrect,
          totalCount: spec.count,
          percentage: (sectionCorrect / spec.count) * 100,
          intentBreakdown: {
            [spec.intent]: { correct: sectionCorrect, total: spec.count },
          },
        });

        sections.push({
          id: `sec-${sIdx + 1}`,
          name: spec.name,
          passage: { content: `${spec.name} context: ${'Đoạn văn luyện tập tiếng Anh THCS rất dài. '.repeat(400)}` },
          questions: sectionQuestions,
        });
      }

      const gradingResult = {
        testId: 'thcs-155q',
        studentId: 'student-1',
        totalPoints: totalCorrect,
        maxPoints: 155,
        scaledScore: Number(((totalCorrect / 155) * 10).toFixed(2)),
        sectionResults,
        questionResults,
      } as any;

      const meta = {
        title: 'Comprehensive 155Q THCS Revision Test',
        gradeLevel: 9,
        family: 'thcs' as const,
        type: 'THCS-THPT',
      };

      const boundedInput = buildFeedbackInput(gradingResult, sections, meta);
      const parsed = formativeInput.parse(boundedInput);
      const serializedBytes = new TextEncoder().encode(
        JSON.stringify({ taskId: 'feedback.formative', input: parsed }),
      ).byteLength;

      expect(serializedBytes).toBeLessThan(INBOUND_MAX_BYTES);
      expect(parsed.totalQuestions).toBe(155);
      expect(parsed.totalPoints).toBe(totalCorrect);
      expect(parsed.maxPoints).toBe(155);
      expect(parsed.types.length).toBeGreaterThanOrEqual(6);

      const promptedQuestions = parsed.sections.flatMap((s) => s.questions);
      expect(promptedQuestions.length).toBeLessThanOrEqual(25);
      expect(promptedQuestions.length).toBe(25);
      // Every one of the 8 sections must be represented (round-robin, not first 25 from Section 1!)
      expect(parsed.sections).toHaveLength(8);
      expect(parsed.sections.every((s) => s.questions.length >= 3)).toBe(true);

      // AI returns topics for 23/25 prompted questions (minor omission) and explanations for 10 prompted wrong questions
      const aiTopics: Record<string, { topic: string; category: string }> = {};
      for (const q of promptedQuestions.slice(0, 23)) {
        aiTopics[String(q.number)] = { topic: `Rule for ${q.type}`, category: 'Grammar' };
      }
      const aiExplanations: Record<string, string> = {};
      for (const q of promptedQuestions.filter((item) => !item.correct).slice(0, 10)) {
        aiExplanations[String(q.number)] = q.answer === null
          ? `This question tests verb agreement in ${q.type}. You left this item blank and did not answer it. The subject is singular, so option C fits the grammar rule accurately. Always check subject-verb agreement before moving on.`
          : `This question tests verb agreement in ${q.type}. You chose B, which breaks the tense rule required by the time cue in the sentence. Option C is correct because it keeps the clause consistent. Underline the time expression before choosing.`;
      }

      fetchMock.mockResolvedValueOnce(
        makeGatewaySuccessResponse(
          {
            questionTopics: aiTopics,
            questionExplanations: aiExplanations,
            feedback: {
              summary: 'Solid effort across this 155-question THCS comprehensive test with clear grammar and reading targets.',
              strengths: 'You maintained steady baseline accuracy across phonetics and core vocabulary.',
              revision: 'Prioritize verb agreement, error identification, and cloze connectors across sections.',
              critical: 'Focus on systematic elimination on long multi-section exams so blanks do not pile up.',
            },
            studyRecommendations: [
              {
                skillTag: 'Grammar',
                questionNumbers: promptedQuestions.slice(0, 3).map((q) => q.number),
                guidance: 'Review core verb tenses and clause structure.',
                resources: [
                  {
                    bookTitle: 'English Grammar in Use (5th Edition)',
                    author: 'Raymond Murphy (Cambridge University Press)',
                    sectionTitle: 'Units 1-18: Present and Past Tenses',
                    reason: 'Builds reliable tense accuracy across grammar and cloze sections.',
                  },
                ],
              },
            ],
          },
          'cf/gemma-4-26b-a4b-it',
        ),
      );

      const snapshot = await generateFormativeFeedbackSnapshot(gradingResult, sections, meta, 'thcs-result-155q');
      expect(snapshot.aiApplied).toBe(true);
      expect(snapshot.mode).toBe('ai');
      expect(Object.keys(snapshot.feedback.questionExplanations || {})).toHaveLength(10);
      expect(needsAiFeedbackUpgrade(snapshot.feedback, gradingResult.questionResults, meta)).toBe(false);
    });
  });
});
