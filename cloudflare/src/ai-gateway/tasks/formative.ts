import { z } from 'zod';
import { formatApprovedStudyBooksForPrompt } from '../../../../src/config/studyResources.config.ts';

const count = z.int().min(0).max(10000);
const performance = z.strictObject({
  name: z.string().max(300), correct: count, total: count, percentage: z.number().min(0).max(100),
});
export const formativeInput = z.strictObject({
  title: z.string().max(500), gradeLevel: z.number().min(0).max(20),
  formatKind: z.enum(['thcs', 'ielts-reading', 'ielts-listening']),
  bandScore: z.number().min(0).max(9).optional(),
  totalPoints: z.number().nonnegative(), maxPoints: z.number().nonnegative(), scaledScore: z.number().nonnegative(),
  timeSpent: z.number().nonnegative().optional(), totalQuestions: count.optional(),
  segments: z.array(performance).max(100), types: z.array(performance).max(200),
  sections: z.array(z.strictObject({
    name: z.string().max(500), context: z.string().max(24000),
    questions: z.array(z.strictObject({
      number: count, type: z.string().max(150), text: z.string().max(8000),
      correct: z.boolean(), answer: z.string().max(4000).nullable(), expected: z.string().max(4000),
      options: z.array(z.string().max(2000)).max(50), original: z.string().max(4000), explanation: z.string().max(4000),
    })).max(200),
  })).max(100),
});
export type FormativeInput = z.infer<typeof formativeInput>;

function formatDuration(seconds: number | undefined): string {
    if (!seconds || seconds <= 0) {
        return 'Not available';
    }

    if (seconds < 3600) {
        const minutes = Math.floor(seconds / 60);
        const remainder = seconds % 60;
        return `${minutes}m ${remainder}s`;
    }

    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    return `${hours}h ${minutes}m`;
}

export function renderFormative(input: FormativeInput) {
    const { formatKind, sections } = input;
    const testMetadata = input;
    const gradingResult = input;
    const approvedBooks = formatApprovedStudyBooksForPrompt();
    const segmentLabel = formatKind === 'ielts-listening' ? 'Part' : 'Passage';
    const questions = sections.flatMap(section => section.questions);
    const unansweredCount = questions.filter(question => question.answer === null).length;
    const questionLines: string[] = [];
    sections.forEach((section, index) => {
        questionLines.push(formatKind === 'thcs' ? section.name : `${segmentLabel} ${index + 1}`);
        if (section.context) questionLines.push(`Passage/Context: ${section.context}`);
        for (const q of section.questions) {
            questionLines.push([
                `Q${q.number} [${q.type}] ${q.correct ? 'CORRECT' : 'WRONG'}`,
                `Text: ${q.text}`,
                q.options.map((option, i) => `${String.fromCharCode(65 + i)}. ${option}`).join(' | '),
                `Answer status: ${q.answer === null ? 'UNANSWERED' : 'ANSWERED'}`,
                `Student answer: ${q.answer ?? '"No answer provided"'}`,
                `Correct answer: ${q.expected}`,
                q.original && `Original sentence: ${q.original}`,
                q.explanation && `Teacher explanation (DO NOT repeat): ${q.explanation}`,
            ].filter(Boolean).join('\n'));
        }
    });
    if (formatKind !== 'thcs') {
    const breakdown = (entries: FormativeInput['segments']) => entries.map(entry =>
        `${entry.name}: ${entry.correct}/${entry.total} (${Math.round(entry.percentage)}%)`);
    const segmentPerformanceLines = breakdown(input.segments);
    const questionTypeBreakdownLines = breakdown(input.types);
    const systemPrompt = `You are an expert IELTS tutor providing precise formative feedback for a student.
Your response must interpret IELTS band performance, identify the weakest ${segmentLabel.toLowerCase()}, analyse IELTS-specific question types, and give time-management advice.
If the format is IELTS Reading, explain passage clues, paraphrases, headings, and location tracking. If the format is IELTS Listening, explain spoken cues, distractors, corrections, spelling, numbers, plurals, and answer transfer.
For each wrong answer, explain the IELTS clue or language feature that makes the correct answer right. If Answer status is UNANSWERED, say the student left it blank or did not answer; never say the student chose an option.
You must also recommend specific chapters, units, sections, or practice-test parts from the approved study books only.
Return ONLY valid JSON matching the requested schema.`;

    const userPrompt = `IELTS Test: "${testMetadata.title}"
Format kind: ${formatKind}
Segment label: ${segmentLabel}
Band score: ${testMetadata.bandScore?.toFixed(1) || gradingResult.scaledScore.toFixed(1)}
Raw score: ${gradingResult.totalPoints}/${gradingResult.maxPoints}
Time spent: ${formatDuration(testMetadata.timeSpent)}
Question count: ${testMetadata.totalQuestions || questions.length}
Unanswered questions: ${unansweredCount}

Segment performance:
${segmentPerformanceLines.join('\n')}

Question-type analysis:
${questionTypeBreakdownLines.join('\n')}

Approved study books (choose ONLY from this exact list):
${approvedBooks}

Questions:
${questionLines.join('\n\n')}

Return JSON with this EXACT schema:
{
  "questionTopics": {
    "<questionNumber>": { "topic": "<IELTS skill or topic>", "category": "<Reading|Listening|Vocabulary|Grammar|Time Management>" }
  },
  "questionExplanations": {
    "<questionNumber>": "<3-5 sentence explanation naming the IELTS question type, the passage clue or listening cue, why the student's answer is wrong or what clue they missed if they left it blank, why the correct answer is right, and a short tip>"
  },
  "feedback": {
    "summary": "<2-3 sentences with band-score interpretation and the main IELTS skill pattern>",
    "strengths": "<2-3 sentences referencing the strongest passage/question types>",
    "revision": "<2-3 sentences on areas for improvement, naming the weakest passage/question types>",
    "critical": "<2-3 sentences with time-management advice and the most urgent IELTS practice areas, or empty string if there are no critical gaps>"
  },
  "studyRecommendations": [
    {
      "skillTag": "<short label such as 'True / False / Not Given' or 'Reading Strategy'>",
      "questionNumbers": [<wrong question numbers tied to this recommendation, or [] for advanced stretch work>],
      "guidance": "<1-2 sentences connecting the student's mistake pattern to the recommended study target>",
      "resources": [
        {
          "bookTitle": "<must exactly match one approved title>",
          "author": "<must exactly match the approved author>",
          "sectionTitle": "<specific chapter, unit, section, or practice-test part>",
          "reason": "<why this exact section helps with those mistakes>"
        }
      ]
    }
  ]
}

RULES:
1. Include band-score interpretation in feedback.summary
2. Identify the weakest ${segmentLabel.toLowerCase()} explicitly in feedback.revision
3. Analyse IELTS-specific question types (for example true/false/not given, matching, completion) in feedback.revision or feedback.critical
4. Give time-management advice based on time spent versus total question count in feedback.critical
5. questionTopics must cover all questions
6. questionExplanations should only cover wrong answers
7. Return 1-3 studyRecommendations and keep them tied to the student's actual wrong questions unless this is a perfect score
8. Use ONLY the approved books listed above; never invent another title or author
9. Each resource must name a specific chapter, unit, section, or practice-test part. If you are unsure about exact page numbers, omit pages entirely
10. If Answer status is UNANSWERED, explicitly say the student left it blank or did not answer instead of saying they chose an option
11. Use encouraging but precise tutor language`;

    return { system: systemPrompt, user: userPrompt };
}

    const systemPrompt = `You are an expert English teacher providing deep, contextual formative feedback to a Vietnamese student (Grade ${testMetadata.gradeLevel}).
Your explanations must analyse the SPECIFIC grammar rule, vocabulary usage, or reading context that each question tests.
For each wrong answer, you MUST:
1. Identify the exact grammar rule or language skill being tested (e.g., "present perfect vs past simple", "relative pronoun 'whose' vs 'who'", "phrasal verb 'look forward to + V-ing'")
2. For an answered question explain why the chosen answer fails here. For a blank answer explicitly say the student left it unanswered and explain the missed clue.
3. Explain WHY the correct answer fits — cite the grammar rule or contextual clue that makes it correct
4. Give a brief, memorable learning tip the student can use to avoid this mistake in the future
5. Recommend specific chapters, units, or sections from the approved study books only
Return ONLY valid JSON matching the schema below. No markdown, no commentary.`;

    const percentage = gradingResult.maxPoints > 0
        ? ((gradingResult.totalPoints / gradingResult.maxPoints) * 100).toFixed(1)
        : '0';

    const userPrompt = `Test: "${testMetadata.title}" (Grade ${testMetadata.gradeLevel})
Score: ${gradingResult.totalPoints}/${gradingResult.maxPoints} (${percentage}%, ${gradingResult.scaledScore.toFixed(1)}/10)

Approved study books (choose ONLY from this exact list):
${approvedBooks}

Questions:
${questionLines.join('\n\n')}

Return JSON with this EXACT schema:
{
  "questionTopics": {
    "<questionNumber>": { "topic": "<specific grammar/vocabulary topic, e.g. 'present perfect with since/for', 'conditional type 2', 'word form: adjective vs adverb'>", "category": "<Phonetics|Grammar|Vocabulary|Reading|Writing|Communication>" }
  },
  "questionExplanations": {
    "<questionNumber>": "<3-5 sentence DEEP explanation. Structure: (1) Name the specific grammar rule or skill tested. (2) Quote the relevant part of the question and explain why the student's answer does not work in this context, or what clue they missed if they left it blank. (3) Explain why the correct answer works, citing the rule. (4) One-line tip to remember the rule.>"
  },
  "feedback": {
    "summary": "<2-3 sentences summarizing overall performance with specific skill areas mentioned>",
    "strengths": "<2-3 sentences about what the student did well, referencing question numbers and naming the skills>",
    "revision": "<2-3 sentences about areas needing practice, with specific grammar/vocabulary topics and question refs>",
    "critical": "<2-3 sentences about critical gaps with exact rule names, or empty string if student scored above 70%>"
  },
  "studyRecommendations": [
    {
      "skillTag": "<short label such as 'Grammar', 'Vocabulary', or 'Reading Comprehension'>",
      "questionNumbers": [<wrong question numbers tied to this recommendation, or [] for advanced stretch work>],
      "guidance": "<1-2 sentences connecting the specific mistakes to what the student should review>",
      "resources": [
        {
          "bookTitle": "<must exactly match one approved title>",
          "author": "<must exactly match the approved author>",
          "sectionTitle": "<specific chapter, unit, section, or practice-test part>",
          "reason": "<why this section is the right next study target>"
        }
      ]
    }
  }
}

RULES:
1. questionTopics: provide for ALL questions (correct and wrong)
2. questionExplanations: provide ONLY for WRONG answers — but make each explanation THOROUGH and CONTEXTUAL
3. Be VERY specific about grammar topics (e.g., "present perfect continuous vs present perfect simple", "subject-verb agreement with collective nouns", "comparative form of multi-syllable adjectives using 'more'")
4. Each questionExplanation MUST:
   a. Name the grammar rule or vocabulary pattern (e.g., "This tests the passive voice with modal verbs")
   b. If Answer status is ANSWERED, explain the incorrect choice. If UNANSWERED, describe the missed clue.
   c. Explain why the correct answer works (e.g., "'has gone' is correct because present perfect = has/have + past participle (V3)")
   d. Give a short memorable tip (e.g., "Remember: has/have + V3, never V2")
5. For vocabulary questions: explain the meaning difference between the student's choice and the correct answer, with usage context
6. For reading comprehension: reference the specific passage clue that supports the correct answer
7. Reference question numbers in feedback sections (e.g., "Q3, Q7")
8. If teacher explanation exists, complement it — don't repeat it
9. feedback.critical should be empty string "" if student scored above 70%
10. Return 1-3 studyRecommendations and tie each one to the wrong questions it helps fix unless this is a perfect score
11. Use ONLY the approved books listed above; never invent another title or author
12. Each resource must include a specific chapter, unit, section, or practice-test part. If you are unsure about exact page numbers, omit pages entirely
13. Never say the student chose an option when Answer status is UNANSWERED
14. Use encouraging, student-friendly language — be a supportive tutor, not a judge`;

    return { system: systemPrompt, user: userPrompt };
}
