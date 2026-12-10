import type { Chunk } from '../../types/document.types';
import type { Result } from '../../types/result.types';
import type {
  IAIService,
  AIParseResult,
  ProviderStatus,
  AIStructuredGenerationOptions,
  WritingSuggestionBatchRequest,
  WritingSuggestionBatchResponse,
  WritingSuggestionScope,
} from './ai.service';
import { validateAIResponse, normalizeQuestionType, normalizeAnswer } from './response.validator';
import { getActiveKeyIds } from '../api-keys.service';
import { extractJSON } from '../test-creation/ai-json-repair';
import { benchKey, isKeyBenched } from '../key-cooldown.service';

// Type-only import to avoid eager loading
type Groq = any;

export const GROQ_MODEL = 'qwen/qwen3.8-27b';

/**
 * Groq AI provider implementation (fallback)
 * Uses Qwen 3.8 27B for structured extraction and grading.
 * Supports multiple API keys with rotation
 */
export class GroqProvider implements IAIService {
  private clients: Groq[] = [];
  private apiKeys: string[] = [];
  private currentKeyIndex = 0;
  private requestCount = 0;
  private sdkLoadPromise: Promise<any> | null = null;

  // Track exhausted keys
  private exhaustedKeys = new Map<number, { timestamp: number; reason: string }>();
  private readonly QUOTA_RESET_HOURS = 24;

  private status: ProviderStatus = {
    name: 'groq',
    available: false,
    lastError: null,
    requestCount: 0,
    lastRequestTime: null,
  };

  constructor() {
    // Don't initialize eagerly - wait until first use
  }

  /**
   * Lazy load the Groq SDK
   */
  private async loadSDK(): Promise<any> {
    if (!this.sdkLoadPromise) {
      this.sdkLoadPromise = import('./browser-provider-clients');
    }

    return this.sdkLoadPromise;
  }

  /**
   * Load active Groq key IDs from the Worker
   */
  private async loadAllGroqApiKeys(): Promise<string[]> {
    return getActiveKeyIds('groq');
  }

  /**
   * Initialize Groq clients with all available keys
   */
  private async initialize(): Promise<void> {
    try {
      // Load SDK first
      const { default: Groq } = await this.loadSDK();

      // Load all keys
      this.apiKeys = await this.loadAllGroqApiKeys();

      if (this.apiKeys.length === 0) {
        console.warn('⚠️ No Groq API keys configured - Groq fallback unavailable');
        return;
      }

      // Create a client for each key
      this.clients = this.apiKeys.map((apiKey, index) => {
        const client = new Groq({
          apiKey,
          maxRetries: 0, // Disable SDK internal retries on 429 — we handle key rotation ourselves
        });
        console.log(`✅ Groq client ${index + 1}/${this.apiKeys.length} initialized`);
        return client;
      });

      this.status.available = true;

      console.log(`✅ Groq provider initialized with ${this.clients.length} key(s) (fallback)`);
    } catch (error) {
      this.status.available = false;
      this.status.lastError = error instanceof Error ? error.message : 'Unknown error';
      console.error('❌ Groq initialization failed:', error);
    }
  }

  /**
   * Get next available (non-exhausted) key in round-robin fashion
   */
  private getNextAvailableKeyRoundRobin(): number {
    this.requestCount++;

    for (let i = 0; i < this.clients.length; i++) {
      const keyIndex = (this.requestCount + i) % this.clients.length;
      if (!this.isKeyExhausted(keyIndex)) {
        return keyIndex;
      }
    }

    // All exhausted, use round-robin anyway
    console.warn('⚠️ [Groq] All keys exhausted, using round-robin anyway');
    return this.requestCount % this.clients.length;
  }

  /**
   * Check if a key is currently exhausted
   */
  private isKeyExhausted(keyIndex: number): boolean {
    // Check centralized cooldown first (shared across all callers)
    const key = this.apiKeys[keyIndex];
    if (key && isKeyBenched(key)) return true;

    const exhaustedKey = this.exhaustedKeys.get(keyIndex);
    if (!exhaustedKey) return false;

    const hoursElapsed = (Date.now() - exhaustedKey.timestamp) / (1000 * 60 * 60);
    if (hoursElapsed >= this.QUOTA_RESET_HOURS) {
      this.exhaustedKeys.delete(keyIndex);
      console.log(`✅ [Groq] Key #${keyIndex + 1} quota reset after ${Math.floor(hoursElapsed)}h`);
      return false;
    }

    return true;
  }

  private keyFingerprint(keyIndex: number): string {
    const key = this.apiKeys[keyIndex] ?? '';
    let hash = 0x811c9dc5;

    for (let index = 0; index < key.length; index += 1) {
      hash ^= key.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193);
    }

    return `groq-${(hash >>> 0).toString(16).padStart(8, '0')}`;
  }

  /**
   * Mark a key as exhausted
   */
  private markKeyExhausted(keyIndex: number, reason: string): void {
    this.exhaustedKeys.set(keyIndex, {
      timestamp: Date.now(),
      reason,
    });
    const key = this.apiKeys[keyIndex];
    console.warn(`⚠️ [Groq] Marked key #${keyIndex + 1} (${this.keyFingerprint(keyIndex)}) as exhausted: ${reason}`);

    // Also register in centralized cooldown so other callers skip this key too
    if (key) {
      benchKey(key, 'groq', reason);
    }
  }

  /**
   * Get next available key (sequential, for fallback)
   */
  private getNextAvailableKey(): number {
    for (let i = 0; i < this.clients.length; i++) {
      const nextIndex = (this.currentKeyIndex + i + 1) % this.clients.length;
      if (!this.isKeyExhausted(nextIndex)) {
        return nextIndex;
      }
    }
    return -1; // All keys exhausted
  }

  private async createCompletionWithKeyRotation(request: Record<string, unknown>, initialKeyIndex: number): Promise<{ completion: any; keyIndex: number }> {
    let keyIndex = initialKeyIndex;
    let lastError: unknown;
    const attempted = new Set<number>();

    while (attempted.size < this.clients.length) {
      attempted.add(keyIndex);
      try {
        const client = this.clients[keyIndex];
        if (!client) throw new Error('No client available');
        return { completion: await client.chat.completions.create(request), keyIndex };
      } catch (error) {
        lastError = error;
        const message = error instanceof Error ? error.message : String(error);
        if (!this.isRateLimitError(message) && !this.isHardKeyError(message)) throw error;

        this.markKeyExhausted(keyIndex, this.isRateLimitError(message) ? 'Rate limit' : 'Key rejected');
        const nextKey = Array.from({ length: this.clients.length }, (_, offset) => (keyIndex + offset + 1) % this.clients.length)
          .find((candidate) => !attempted.has(candidate) && !this.isKeyExhausted(candidate));
        if (nextKey === undefined) break;
        keyIndex = nextKey;
        this.currentKeyIndex = keyIndex;
      }
    }

    throw lastError instanceof Error ? lastError : new Error('All Groq API keys exhausted or rejected');
  }

  /**
   * Clean up expired exhausted keys
   */
  private cleanupExhaustedKeys(): void {
    const now = Date.now();
    const resetTimeMs = this.QUOTA_RESET_HOURS * 60 * 60 * 1000;

    for (const [keyIndex, data] of this.exhaustedKeys.entries()) {
      if (now - data.timestamp >= resetTimeMs) {
        this.exhaustedKeys.delete(keyIndex);
        console.log(`🔄 [Groq] Cleaned up exhausted key #${keyIndex + 1}`);
      }
    }
  }

  private isRateLimitError(errorMessage?: string): boolean {
    if (errorMessage?.includes('user_rate_limited')) return false;
    return !!errorMessage && (
      errorMessage.includes('429') ||
      errorMessage.includes('rate limit') ||
      errorMessage.includes('quota')
    );
  }

  private isHardKeyError(errorMessage?: string): boolean {
    if (errorMessage?.includes('user_unauthorized') || errorMessage?.includes('user_account_disabled')) return false;
    return !!errorMessage && (
      errorMessage.includes('401') ||
      errorMessage.includes('403') ||
      errorMessage.toLowerCase().includes('forbidden') ||
      errorMessage.toLowerCase().includes('invalid api key') ||
      errorMessage.toLowerCase().includes('api key expired') ||
      errorMessage.toLowerCase().includes('unauthorized')
    );
  }

  /**
   * Parse chunk with Groq (with round-robin load balancing)
   */
  async parseChunk(chunk: Chunk): Promise<Result<AIParseResult>> {
    // Lazy initialize on first use
    if (this.clients.length === 0) {
      await this.initialize();
    }

    if (this.clients.length === 0) {
      return {
        success: false,
        error: 'Groq clients not initialized'
      };
    }

    // Clean up expired exhausted keys
    this.cleanupExhaustedKeys();

    // Round-robin key selection
    this.currentKeyIndex = this.getNextAvailableKeyRoundRobin();
    console.log(`📤 [Groq parseChunk] Using key ${this.currentKeyIndex + 1}/${this.clients.length} (round-robin)`);

    // Try with selected key
    const result = await this.attemptParseChunk(chunk);

    if (result.success) {
      return result;
    }

    // Check for rate limit error
    const isRateLimitError = this.isRateLimitError(result.error);

    if (isRateLimitError || this.isHardKeyError(result.error)) {
      const reason = isRateLimitError ? 'Rate limit' : 'Key rejected';
      console.warn(`⚠️ [Groq] ${reason} on key ${this.currentKeyIndex + 1}, trying other keys...`);
      this.markKeyExhausted(this.currentKeyIndex, reason);

      // Try remaining keys
      for (let attempt = 0; attempt < this.clients.length - 1; attempt++) {
        const nextKey = this.getNextAvailableKey();
        if (nextKey === -1) {
          console.warn('⚠️ All Groq API keys are exhausted');
          break;
        }

        this.currentKeyIndex = nextKey;
        console.log(`🔄 [Groq] Trying key ${this.currentKeyIndex + 1}/${this.clients.length}`);

        const retryResult = await this.attemptParseChunk(chunk);
        if (retryResult.success) {
          return retryResult;
        }

        if (this.isRateLimitError(retryResult.error) || this.isHardKeyError(retryResult.error)) {
          this.markKeyExhausted(this.currentKeyIndex, this.isRateLimitError(retryResult.error) ? 'Rate limit' : 'Key rejected');
          continue;
        }

        return retryResult;
      }

      return {
        success: false,
        error: 'All Groq API keys exhausted or rate-limited',
      };
    }

    return result;
  }

  /**
   * Attempt to parse with current key
   */
  private async attemptParseChunk(chunk: Chunk): Promise<Result<AIParseResult>> {
    try {
      this.status.requestCount++;
      this.status.lastRequestTime = Date.now();

      const client = this.clients[this.currentKeyIndex];
      if (!client) {
        throw new Error('No client available');
      }

      const completion = await client.chat.completions.create({
        model: GROQ_MODEL,
        messages: [
          {
            role: 'system',
            content: 'You are an expert quiz parser. Return only valid JSON, no markdown.',
          },
          {
            role: 'user',
            content: this.buildPrompt(chunk),
          },
        ],
        temperature: 0.1,
        max_tokens: 8192,
      });

      const text = completion.choices[0]?.message?.content;

      if (!text) {
        return { success: false, error: 'Empty response from Groq' };
      }

      const parsed = extractJSON(text);

      // Log parsed structure for debugging
      const parsedObj = parsed as Record<string, any>;
      console.log('📊 Groq parsed structure:', {
        hasPassages: 'passages' in parsedObj,
        hasQuestions: 'questions' in parsedObj,
        hasAnswerKey: 'answerKey' in parsedObj,
        hasConfidence: 'confidence' in parsedObj,
        keys: Object.keys(parsedObj),
        firstQuestionKeys: parsedObj.questions?.[0] ? Object.keys(parsedObj.questions[0]) : [],
      });

      const validation = validateAIResponse(parsed);

      if (!validation.success) {
        console.error('❌ Groq validation failed:', validation.error);
        console.error('📄 Sample question:', JSON.stringify(parsedObj.questions?.[0] || {}, null, 2));
        return {
          success: false,
          error: `Invalid response format: ${validation.error}`,
        };
      }

      // Post-process: normalize question types and answers
      const normalized = this.normalizeResult(validation.data);

      return { success: true, data: normalized };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      this.status.lastError = errorMessage;

      return {
        success: false,
        error: `Groq parsing failed: ${errorMessage}`,
      };
    }
  }

  /**
   * Build parsing prompt (focused prompts based on chunk type)
   */
  private buildPrompt(chunk: Chunk): string {
    // Use same focused approach as Gemini for consistency
    switch (chunk.id) {
      case 'passages':
        return this.buildPassagesPrompt(chunk);
      case 'questions':
        return this.buildQuestionsPrompt(chunk);
      case 'answerKey':
        return this.buildAnswerKeyPrompt(chunk);
      default:
        return this.buildCombinedPrompt(chunk);
    }
  }

  private buildPassagesPrompt(chunk: Chunk): string {
    return `You are a reading passage extractor. Extract ONLY reading passages from this text.

Text:
"""
${chunk.text}
"""

**INSTRUCTIONS:**
1. Find passages with clear markers like "Passage:", "Reading:", or paragraph labels
2. Extract title and full content for each passage
3. Determine which question numbers each passage covers
4. If NO clear passages exist, return empty array

**⚠️ CRITICAL FORMATTING RULES for "content" field:**
- PRESERVE paragraph breaks: Separate paragraphs with \\n\\n (double newline)
- PRESERVE paragraph labels: Keep A, B, C, i, ii, iii, Section X, etc. at the start of each paragraph
- Do NOT merge all text into one continuous block
- Students need paragraph labels to answer "Which paragraph contains..." questions

**OUTPUT (JSON object only, no markdown):**
{
  "passages": [{"id": "passage-1", "title": "Title", "content": "A  First paragraph...\\n\\nB  Second paragraph...", "type": "text", "questionStart": 1, "questionEnd": 10, "wordCount": 450}],
  "questions": [],
  "answerKey": {},
  "confidence": 95
}`;
  }

  private buildQuestionsPrompt(chunk: Chunk): string {
    return `You are a quiz question parser for IELTS Reading tests. Extract ALL questions with their details.

Text:
"""
${chunk.text}
"""

**INSTRUCTIONS:**
1. Preserve ORIGINAL question numbers (don't renumber)
2. Identify question type accurately using the guide below
3. Extract options for matching/choice questions
4. For completion: extract ONLY the sentence with the blank (______)
5. For table-completion: NEVER rewrite source row wording in questionText; only standardize sectionInstruction metadata if parser recognition needs help

**═══════════════════════════════════════════════════════════════**
**QUESTION TYPE CLASSIFICATION GUIDE (ESSENCE-BASED)**
**═══════════════════════════════════════════════════════════════**

**GROUP 1: TRUE/FALSE (Distinguish by FACTS vs OPINIONS)**
| Type | Key Phrase | What it Checks |
|------|-----------|---------------|
| "true-false-not-given" | "agree with the INFORMATION" | Facts in passage |
| "yes-no-not-given" | "agree with the CLAIMS/VIEWS" | Writer's opinions |

**GROUP 2: MATCHING (Distinguish by WHAT THEY MATCH TO)**
| Type | Match TO | Typical Instruction |
|------|----------|-------------------|
| "matching-headings" | Roman numerals (i-x) | "Choose the correct heading" |
| "matching-information" | Paragraph letters (A-G) | "Which paragraph contains..." |
| "matching-features" | Named entity list (people, theories) | "Match statements to persons" |
| "matching-sentence-endings" | Endings list (A-G) | "Complete with correct ending" |

**GROUP 3: COMPLETION (Distinguish by WORD SOURCE)**
| Type | Word Source | Key Indicator |
|------|------------|---------------|
| "sentence-completion" | From passage | "complete using words FROM THE PASSAGE" |
| "summary-completion-text" | From passage | Summary paragraph with blanks. MUST assign a 'summaryGroupId' (e.g. "sc-1") to all questions under the same instruction block. Increment (e.g. "sc-2") if a new summary instruction block appears in the same passage. |
| "summary-completion-list" | From box/list | "Choose from the BOX/LIST below". ⚠️ FIRST question MUST have ENTIRE summary paragraph with ALL blanks (______). Subsequent questions get empty questionText. MUST assign a 'summaryGroupId' (e.g. "sc-1") to all questions under the same instruction block. Increment (e.g. "sc-2") if a new summary instruction block appears in the same passage. NEVER put this property on non-summary questions. |
| "note-completion" | From passage | Notes/bullet format with blanks |
| "table-completion" | From passage | Table format with blanks — see TABLE FORMAT RULES below |
| "flowchart-completion" | From passage | Flowchart/diagram with blanks |
| "diagram-labeling" | From passage/list | Label parts of diagram |

**⚠️ TABLE FORMAT RULES (for "table-completion" ONLY):**
- questionText MUST use PIPE character to separate columns, preserving original table layout
- Preserve the ORIGINAL row/cell wording verbatim in questionText. Do NOT paraphrase, summarize, reorder, or rewrite table rows into prose sentences.
- NEVER change the semantic wording of questionText to make parsing easier. If the source says "DNA analysis of bat ______", keep that wording instead of rewriting it as a standalone sentence.
- The ONLY field you may standardize for parser recognition is sectionInstruction (for example adding "TABLE_HEADERS:" and moving answer-rule text there).
- Example: questionText = "Gingko Biloba PIPE ______ PIPE Improves cognitive function" (replace PIPE with the actual pipe character)
- Put column headers in sectionInstruction: "TABLE_HEADERS: Plant Species PIPE Native Region PIPE Medicinal Use. Complete the table below."
- Use underscores (______) for blanks, NOT dots
- 🚫 ABSOLUTELY FORBIDDEN: Do NOT create ANY question with questionNumber: 0
- 🚫 ABSOLUTELY FORBIDDEN: Do NOT create a header-only row as a question
- Headers are METADATA, not questions

**GROUP 4: CHOICE (Distinguish by NUMBER OF ANSWERS)**
| Type | Answers | Typical Instruction |
|------|---------|-------------------|
| "multiple-choice" | ONE | "Choose ONE letter A-D" |
| "multiple-select" | TWO+ | "Choose TWO letters A-E" |

**GROUP 5: OTHER**
| Type | Description |
|------|-------------|
| "short-answer" | Open-ended question requiring text answer |

**OUTPUT (JSON object only, no markdown):**
{
  "passages": [],
  "questions": [{"questionNumber": 1, "questionText": "...", "type": "true-false-not-given", "options": null, "answer": "", "confidence": 95, "context": null}],
  "answerKey": {},
  "confidence": 90
}`;
  }

  private buildAnswerKeyPrompt(chunk: Chunk): string {
    return `You are an answer key parser. Extract answer key mappings from this text.

Text:
"""
${chunk.text}
"""

**INSTRUCTIONS:**
1. Find answer key section (labeled "Answers:", "Answer Key:", etc.)
2. Map question numbers to their correct answers
3. Preserve exact answer text (case-sensitive)

**OUTPUT (JSON object only, no markdown):**
{
  "passages": [],
  "questions": [],
  "answerKey": {"1": "A", "2": "B", "3": "True"},
  "confidence": 95
}`;
  }

  private buildCombinedPrompt(chunk: Chunk): string {
    return `You are an expert quiz parser specializing in IELTS and TOEFL reading tests. Analyze this document and extract ALL passages, questions, and answer key.

**DOCUMENT FORMAT:**
This document may have an INTERLEAVED structure:
- Passage 1 → Questions 1-13
- Passage 2 → Questions 14-26
- Passage 3 → Questions 27-40
- Answer Key (at the end)

**EXTRACTION RULES:**

1. **PASSAGES:**
   - Look for markers like "Reading Passage 1", "Test 1 - Reading Passage 2", "### **Passage 3**"
   - Extract the COMPLETE passage text with PRESERVED paragraph breaks (\\n\\n between paragraphs)
   - PRESERVE paragraph labels (A, B, C, i, ii, iii, Section X) at the start of each paragraph
   - Extract all paragraphs until the next "Questions" marker
   - Identify which question numbers each passage covers
   - Set questionStart and questionEnd based on the question range for that passage

2. **QUESTIONS:**
   - Extract ALL questions (preserve original numbers: 1, 2, 3... 40)
   - For each question, identify its type (multiple-choice, completion, yes-no-not-given, etc.)
   - Extract options if present
   - Link each question to its passage using passageId (e.g., "passage-1", "passage-2", "passage-3")
   - For IELTS format: capture context structure if questions are grouped under section headings

3. **ANSWER KEY:**
   - Look for "Answer Key" section (usually at the end)
   - Extract ALL question-answer mappings
   - Preserve exact answer format (A/B/C/D, YES/NO, text answers)

4. **QUESTION TYPES (Use SPECIFIC types, not generic):**
   **True/False:** "true-false-not-given" (facts) or "yes-no-not-given" (opinions)
   **Matching:** "matching-headings", "matching-information", "matching-features", "matching-sentence-endings"
   **Completion:** "sentence-completion", "summary-completion-text", "summary-completion-list", "note-completion", "table-completion" (use pipe | for columns, keep source questionText verbatim, and only standardize sectionInstruction), "flowchart-completion", "diagram-labeling"
   **Choice:** "multiple-choice" (one answer), "multiple-select" (multiple answers)
   **Other:** "short-answer"

**CRITICAL:** Extract EVERYTHING. Do not skip any passages or questions.

Text:
"""
${chunk.text}
"""

**OUTPUT (JSON object only, no markdown):**
{
  "passages": [
    {
      "id": "passage-1",
      "title": "Passage title",
      "content": "A  First paragraph of the passage...\\n\\nB  Second paragraph...\\n\\nC  Third paragraph...",
      "type": "text",
      "questionStart": 1,
      "questionEnd": 13,
      "wordCount": 500
    }
  ],
  "questions": [
    {
      "questionNumber": 1,
      "questionText": "Question text?",
      "type": "yes-no-not-given",
      "options": null,
      "answer": "",
      "passageId": "passage-1",
      "confidence": 95,
      "context": null
    }
  ],
  "answerKey": {
    "1": "YES",
    "2": "NO",
    "3": "NOT GIVEN"
  },
  "confidence": 90
}`;
  }

  // extractJSON, sanitizeJsonControlChars, aggressiveJsonRepair, repairTruncatedJson
  // are now imported from ../test-creation/ai-json-repair.ts

  /**
   * Normalize result (question types, answers)
   */
  private normalizeResult(result: AIParseResult): AIParseResult {
    return {
      ...result,
      questions: result.questions.map(q => ({
        ...q,
        type: normalizeQuestionType(q.type),
        answer: normalizeAnswer(q.answer, q.type),
      })),
    };
  }

  /**
   * Grade a writing answer (Phase 2 — Task 6.3)
   */
  async gradeWritingAnswer(
    studentAnswer: string,
    modelAnswers: string[],
    originalSentence: string,
    context?: { sentenceStarter?: string; keyword?: string }
  ): Promise<Result<{ score: number; confidence: number; feedback: string }>> {
    if (this.clients.length === 0) await this.initialize();
    if (this.clients.length === 0) return { success: false, error: 'Groq clients not initialized' };

    this.cleanupExhaustedKeys();
    this.currentKeyIndex = this.getNextAvailableKeyRoundRobin();

    try {
      this.status.requestCount++;
      this.status.lastRequestTime = Date.now();
      const client = this.clients[this.currentKeyIndex];
      if (!client) throw new Error('No client available');

      const contextStr = context?.sentenceStarter
        ? `The student should continue the sentence starting with: "${context.sentenceStarter}".`
        : context?.keyword
          ? `The student should rewrite using the word: "${context.keyword}".`
          : '';

      const prompt = `You are an expert English teacher grading a sentence rewriting exercise.

Original sentence: "${originalSentence}"
Model answer(s): ${modelAnswers.map(a => `"${a}"`).join(', ')}
Student answer: "${studentAnswer}"
${contextStr}

Is the student's rewrite semantically equivalent to the model answer(s)?
Consider: grammar correctness, meaning preservation, natural English.

Respond with JSON only:
{"score": 0-100, "confidence": 0-100, "feedback": "brief constructive feedback"}`;

      const { completion } = await this.createCompletionWithKeyRotation({
        model: GROQ_MODEL,
        messages: [
          { role: 'system', content: 'You are an English grading expert. Return only valid JSON.' },
          { role: 'user', content: prompt },
        ],
        temperature: 0.1,
        max_tokens: 256,
      }, this.currentKeyIndex);

      const text = completion.choices[0]?.message?.content;
      if (!text) throw new Error('Empty response from Groq');

      const parsed = extractJSON(text) as { score: number; confidence: number; feedback: string };

      return {
        success: true,
        data: {
          score: typeof parsed.score === 'number' ? parsed.score : 0,
          confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 50,
          feedback: parsed.feedback || '',
        },
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unknown error';
      this.status.lastError = msg;
      if (this.isRateLimitError(msg) || this.isHardKeyError(msg)) {
        this.markKeyExhausted(this.currentKeyIndex, this.isRateLimitError(msg) ? 'Rate limit' : 'Key rejected');
      }
      return { success: false, error: `Writing grading failed: ${msg}` };
    }
  }

  private getWritingSuggestionScopeInstruction(scope: WritingSuggestionScope): string {
    switch (scope) {
      case 'grammar-correction':
        return 'Return grammar findings only. Return only precise micro-fixes that can be corrected with a short replacement.';
      case 'grammar-improvement':
        return 'Return grammar findings only. Return only broader improvement guidance items that should stay as comments, not direct micro-corrections.';
      case 'vocabulary-correction':
        return 'Return vocabulary/expression findings only. Return only precise micro-fixes that can be corrected with a short replacement.';
      case 'vocabulary-improvement':
        return 'Return vocabulary/expression findings only. Return only broader improvement guidance items that should stay as comments, not direct micro-corrections.';
      case 'combined':
      default:
        return 'Return both grammar and vocabulary/expression findings. Include both corrections and improvement comments when appropriate.';
    }
  }

  private buildWritingSuggestionPrompt(request: WritingSuggestionBatchRequest): string {
    const priorLedger = request.priorFindingsLedger.length > 0
      ? JSON.stringify(request.priorFindingsLedger, null, 2)
      : '[]';

    return [
      'You are a careful IELTS writing grading assistant.',
      'Return only valid JSON with no markdown fences and no explanatory prose.',
      'Analyze the full essay as one entity while anchoring each finding to the provided indexed sentence text.',
      this.getWritingSuggestionScopeInstruction(request.scope),
      `Return up to ${request.maxFindings} distinct findings in this batch.`,
      'Prefer distinct issues over alternate rewrites of the same issue.',
      'Do not return any finding that substantially repeats something already present in priorFindingsLedger.',
      'If there are clearly more worthwhile new findings after this batch, set hasMorePotential to true. Otherwise set it to false.',
      'anchorText must exactly match the provided sentence text.',
      'confidence must be an integer from 0 to 100.',
      'replacementText is optional and should be omitted for comment-style findings.',
      'Use only these issueFamily values:',
      'tense, agreement, article, plural, preposition, punctuation, sentence-structure, capitalization, pronoun, word-choice, collocation, word-form, spelling, register, awkward-phrase, task1-reporting.',
      '',
      'Return exactly this JSON shape:',
      '{',
      '  "findings": [',
      '    {',
      '      "focus": "grammar" | "vocabulary-expression",',
      '      "kind": "comment" | "correction",',
      '      "sentenceIndex": 0,',
      '      "anchorText": "",',
      '      "issueFamily": "",',
      '      "title": "",',
      '      "reason": "",',
      '      "replacementText": "",',
      '      "confidence": 0',
      '    }',
      '  ],',
      '  "hasMorePotential": false',
      '}',
      '',
      `Task prompt:\n${request.taskPrompt}`,
      '',
      `Essay structure:\n${JSON.stringify(request.essay, null, 2)}`,
      '',
      `Prior findings ledger:\n${priorLedger}`,
    ].join('\n');
  }

  async generateWritingSuggestionBatch(
    request: WritingSuggestionBatchRequest,
    options: AIStructuredGenerationOptions & {
      preferredKeyIndex?: number;
      keyLeaseId?: string | null;
    } = {}
  ): Promise<Result<WritingSuggestionBatchResponse>> {
    if (this.clients.length === 0) await this.initialize();
    if (this.clients.length === 0) return { success: false, error: 'Groq clients not initialized' };

    this.cleanupExhaustedKeys();
    if (
      typeof options.preferredKeyIndex === 'number'
      && this.clients[options.preferredKeyIndex]
      && !this.isKeyExhausted(options.preferredKeyIndex)
    ) {
      this.currentKeyIndex = options.preferredKeyIndex;
    } else {
      this.currentKeyIndex = this.getNextAvailableKeyRoundRobin();
    }

    try {
      this.status.requestCount++;
      this.status.lastRequestTime = Date.now();

      const client = this.clients[this.currentKeyIndex];
      if (!client) {
        throw new Error('No client available');
      }

      const modelName = GROQ_MODEL;
      const rawPrompt = this.buildWritingSuggestionPrompt(request);
      const { completion, keyIndex: usedKeyIndex } = await this.createCompletionWithKeyRotation({
        model: modelName,
        messages: [
          {
            role: 'system',
            content: 'You are a careful IELTS writing grading assistant. Return only valid JSON.',
          },
          {
            role: 'user',
            content: rawPrompt,
          },
        ],
        temperature: options.temperature ?? 0.1,
        max_tokens: options.maxOutputTokens ?? 8192,
      }, this.currentKeyIndex);

      const rawResponse = completion.choices[0]?.message?.content || '';
      const repairedParsedJson = extractJSON(rawResponse) as Record<string, any>;
      if (!repairedParsedJson || !Array.isArray(repairedParsedJson.findings) || typeof repairedParsedJson.hasMorePotential !== 'boolean') {
        throw new Error('Invalid writing suggestion batch response shape');
      }

      return {
        success: true,
        data: {
          findings: repairedParsedJson.findings,
          hasMorePotential: repairedParsedJson.hasMorePotential,
          provider: 'groq',
          model: modelName,
          rawPrompt,
          rawResponse,
          repairedParsedJson,
          finishReason: completion.choices[0]?.finish_reason ?? null,
          usageMetadata: (completion as unknown as { usage?: Record<string, unknown> }).usage ?? null,
          keyLeaseId: usedKeyIndex === options.preferredKeyIndex ? options.keyLeaseId ?? null : null,
        },
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unknown error';
      this.status.lastError = msg;
      if (this.isRateLimitError(msg) || this.isHardKeyError(msg)) {
        this.markKeyExhausted(this.currentKeyIndex, this.isRateLimitError(msg) ? 'Rate limit' : 'Key rejected');
      }
      return { success: false, error: `Writing suggestion batch failed: ${msg}` };
    }
  }

  /**
   * Get provider status
   */
  getStatus(): ProviderStatus {
    return { ...this.status };
  }

  /**
   * Test connection
   */
  async testConnection(): Promise<Result> {
    // Lazy initialize on first use
    if (this.clients.length === 0) {
      await this.initialize();
    }

    if (this.clients.length === 0) {
      return { success: false, error: 'Client not initialized' };
    }

    try {
      const client = this.clients[0];
      if (!client) {
        return { success: false, error: 'No client available' };
      }
      await client.chat.completions.create({
        model: GROQ_MODEL,
        messages: [{ role: 'user', content: 'Test' }],
        max_tokens: 10,
      });
      return { success: true, data: undefined };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Connection test failed',
      };
    }
  }

  /**
   * Reset error state
   */
  reset(): void {
    this.status.lastError = null;
  }
}

/**
 * Singleton instance
 */
export const groqProvider = new GroqProvider();
