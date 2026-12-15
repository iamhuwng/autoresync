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
import { loadAllGeminiApiKeys } from '../../config/env.config';
import { validateAIResponse, normalizeQuestionType, normalizeAnswer } from './response.validator';
import { benchKey, isKeyBenched, shouldBenchGeminiKeyError } from '../key-cooldown.service';
import { jsonrepair } from 'jsonrepair';

// Type-only import to avoid eager loading
type GoogleGenerativeAI = any;

/**
 * Gemini AI provider implementation
 * Supports multi-key rotation for rate limit handling
 * Uses dynamic imports to avoid loading the large SDK until needed
 */
export class GeminiProvider implements IAIService {
  private clients: GoogleGenerativeAI[] = [];
  private currentKeyIndex = 0;
  private apiKeys: string[] = [];
  private sdkLoaded = false;
  private sdkModule: any | null = null;
  private sdkLoadPromise: Promise<any> | null = null;

  // Round-robin request counter for load balancing
  private requestCount = 0;

  private status: ProviderStatus = {
    name: 'gemini',
    available: false,
    lastError: null,
    requestCount: 0,
    lastRequestTime: null,
  };

  constructor() {
    // Don't initialize eagerly - wait until first use
  }

  /**
   * Lazy load the Gemini SDK
   */
  private async loadSDK(): Promise<any> {
    if (this.sdkLoaded && this.sdkModule) {
      return this.sdkModule;
    }

    if (!this.sdkLoadPromise) {
      this.sdkLoadPromise = import('./browser-provider-clients').then((module) => {
        this.sdkLoaded = true;
        this.sdkModule = module;
        return module;
      });
    }

    return this.sdkLoadPromise;
  }

  private haveApiKeysChanged(nextKeys: string[]): boolean {
    if (nextKeys.length !== this.apiKeys.length) {
      return true;
    }

    return nextKeys.some((key, index) => key !== this.apiKeys[index]);
  }

  private isRateLimitError(errorMessage?: string): boolean {
    const normalized = errorMessage?.toLowerCase() ?? '';
    return !!normalized
      && !normalized.includes('user_rate_limited')
      && (
        normalized.includes('429') ||
        normalized.includes('rate limit') ||
        normalized.includes('quota')
      );
  }

  private isTransientAvailabilityError(errorMessage?: string): boolean {
    return !!errorMessage && (
      errorMessage.includes('503') ||
      errorMessage.includes('high demand') ||
      errorMessage.includes('temporarily unavailable')
    );
  }

  /**
   * Initialize Gemini clients with all available API keys.
   * `forceRefresh` reloads the current key inventory so long-lived sessions
   * can pick up Firestore-managed keys that became available after first init.
   */
  private async initialize(forceRefresh = false): Promise<void> {
    try {
      // Load SDK first
      const { GoogleGenerativeAI } = await this.loadSDK();

      const nextKeys = forceRefresh || this.clients.length === 0
        ? await loadAllGeminiApiKeys()
        : this.apiKeys;

      if (nextKeys.length === 0) {
        throw new Error('No Gemini API keys configured');
      }

      const shouldRebuildClients = this.clients.length === 0 || this.haveApiKeysChanged(nextKeys);
      this.apiKeys = nextKeys;

      if (shouldRebuildClients) {
        this.clients = this.apiKeys.map(key => new GoogleGenerativeAI(key));
        this.currentKeyIndex = 0;
        const action = forceRefresh ? 'refreshed' : 'initialized';
        console.log(`✅ Gemini provider ${action} with ${this.apiKeys.length} API key(s)`);
      }

      this.status.available = true;
      this.status.lastError = null;
    } catch (error) {
      this.status.available = false;
      this.status.lastError = error instanceof Error ? error.message : 'Unknown error';
      console.error('❌ Gemini initialization failed:', error);
    }
  }

  /**
   * Parse chunk with Gemini (with round-robin load balancing and rate limit handling)
   */
  async parseChunk(chunk: Chunk): Promise<Result<AIParseResult>> {
    await this.initialize(true);

    if (this.clients.length === 0) {
      return {
        success: false,
        error: 'Gemini clients not initialized',
      };
    }

    // ✅ Round-robin key selection BEFORE request (load balancing)
    this.currentKeyIndex = this.getNextAvailableKeyRoundRobin();
    console.log(`📤 Using Gemini API key ${this.currentKeyIndex + 1}/${this.clients.length} (round-robin)`);

    // Try with selected key
    const result = await this.attemptParse(chunk);

    if (result.success) {
      return result;
    }

    // Separate error types
    const isRateLimitError = this.isRateLimitError(result.error);
    const isTransientAvailabilityError = this.isTransientAvailabilityError(result.error);

    const isTruncationError = result.error?.includes('Incomplete') ||
      result.error?.includes('truncated') ||
      result.error?.includes('Partial response') ||
      result.error?.includes('empty response');

    // For truncation errors, STOP (don't waste other keys)
    if (isTruncationError) {
      console.error('❌ Response truncated (token limit). Not rotating keys.');
      console.error('   This is a document size issue, not a rate limit issue.');
      return {
        success: false,
        error: 'Response truncated - document may be too large for single-pass parsing',
      };
    }

    // For rate limit errors, try other keys
    if (isRateLimitError || isTransientAvailabilityError) {
      const retryReason = isTransientAvailabilityError ? 'temporary provider demand' : 'rate limit';
      console.warn(`⚠️ ${retryReason} on key ${this.currentKeyIndex + 1}, trying other keys...`);

      if (isRateLimitError) {
        this.markKeyExhausted(this.currentKeyIndex, 'Rate limit');
      }

      // Try remaining keys
      for (let attempt = 0; attempt < this.clients.length - 1; attempt++) {
        const nextKey = this.getNextAvailableKey();
        if (nextKey === -1) {
          console.warn('⚠️ All API keys are exhausted');
          break;
        }

        this.currentKeyIndex = nextKey;
        console.log(`🔄 Trying key ${this.currentKeyIndex + 1}/${this.clients.length}`);

        const retryResult = await this.attemptParse(chunk);

        if (retryResult.success) {
          return retryResult;
        }

        if (this.isRateLimitError(retryResult.error)) {
          this.markKeyExhausted(this.currentKeyIndex, 'Rate limit');
          continue;
        }

        if (this.isTransientAvailabilityError(retryResult.error)) {
          continue;
        }

        // Non-rate-limit error, stop trying other keys
        return retryResult;
      }

      return {
        success: false,
        error: 'All Gemini API keys exhausted or rate-limited',
      };
    }

    // For other errors, don't try other keys
    return result;
  }

  /**
   * Attempt to parse with current key
   */
  private async attemptParse(chunk: Chunk): Promise<Result<AIParseResult>> {
    try {
      this.status.requestCount++;
      this.status.lastRequestTime = Date.now();

      const client = this.clients[this.currentKeyIndex];
      if (!client) {
        throw new Error('No client available');
      }

      const model = client.getGenerativeModel({
        model: 'gemini-3.5-flash-lite',
        generationConfig: {
          temperature: 0.1, // Low temperature for consistent parsing
          topP: 0.95,
          topK: 40,
          maxOutputTokens: 65536, // Gemini 3.5 Flash-Lite supports up to 65,536 output tokens
          responseMimeType: 'application/json', // Force JSON output
        },
      });

      const prompt = this.buildPrompt(chunk);
      const result = await model.generateContent(prompt);
      const response = result.response;
      const text = response.text();

      // Check for empty response
      if (!text || text.trim().length === 0) {
        throw new Error('Gemini returned empty response (possible quota/rate limit or content filter)');
      }

      // Parse JSON response
      const parsed = this.extractJSON(text);

      // Log parsed structure for debugging
      const parsedObj = parsed as Record<string, any>;
      const responseEnd = text.substring(Math.max(0, text.length - 100));
      console.log('📊 Parsed AI response structure:', {
        hasPassages: 'passages' in parsedObj,
        hasQuestions: 'questions' in parsedObj,
        hasAnswerKey: 'answerKey' in parsedObj,
        hasConfidence: 'confidence' in parsedObj,
        keys: Object.keys(parsedObj),
        responseLength: text.length,
        responseEnd: responseEnd.length > 50 ? `...${responseEnd.substring(responseEnd.length - 50)}` : responseEnd,
      });

      // Detect truncated responses (missing required fields)
      if (!('questions' in parsedObj) || !('answerKey' in parsedObj) || !('confidence' in parsedObj)) {
        throw new Error('Incomplete response - likely truncated due to token limit or rate limiting');
      }

      // Validate with Zod
      const validation = validateAIResponse(parsed);

      if (!validation.success) {
        console.error('❌ Validation details:', validation.error);
        console.error('📄 Actual response preview:', JSON.stringify(parsed).substring(0, 500));
        return {
          success: false,
          error: `Invalid response format: ${validation.error}`,
        };
      }

      // Post-process: normalize question types and answers
      const normalized = this.normalizeResult(validation.data);

      return {
        success: true,
        data: normalized,
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      this.status.lastError = errorMessage;

      return {
        success: false,
        error: `Gemini parsing failed: ${errorMessage}`,
      };
    }
  }

  /**
   * Build parsing prompt for Gemini
   * Uses focused prompts based on chunk type for better accuracy
   */
  private buildPrompt(chunk: Chunk): string {
    // Route to specific prompt based on chunk type
    switch (chunk.id) {
      case 'passages':
        return this.buildPassagesPrompt(chunk);
      case 'questions':
        return this.buildQuestionsPrompt(chunk);
      case 'answerKey':
        return this.buildAnswerKeyPrompt(chunk);
      default:
        // Fallback to combined prompt for unknown types (including 'section-extraction')
        return this.buildCombinedPrompt(chunk);
    }
  }

  /**
   * Build prompt specifically for parsing passages
   */
  private buildPassagesPrompt(chunk: Chunk): string {
    return `You are a reading passage extractor. Extract ONLY reading passages from this text.

Text:
"""
${chunk.text}
"""

**INSTRUCTIONS:**
1. Find passages with clear markers like "Passage:", "Reading:", or paragraph labels (A, B, C)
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
  "passages": [
    {
      "id": "passage-1",
      "title": "Passage Title",
      "content": "A  First paragraph text here...\\n\\nB  Second paragraph text here...\\n\\nC  Third paragraph text here...",
      "type": "text",
      "questionStart": 1,
      "questionEnd": 10,
      "wordCount": 450
    }
  ],
  "questions": [],
  "answerKey": {},
  "confidence": 95
}`;
  }

  /**
   * Build prompt specifically for parsing questions
   * Uses essence-based IELTS type classification
   */
  private buildQuestionsPrompt(chunk: Chunk): string {
    return `You are an IELTS question parser. Extract ALL questions from this text with accurate type classification.

Text:
"""
${chunk.text}
"""

**INSTRUCTIONS:**
1. Preserve ORIGINAL question numbers (don't renumber)
2. Classify question types ACCURATELY using the list below
3. Extract options for multiple-choice and matching questions
4. For completion: PRESERVE word limits in questionText ("ONE WORD ONLY", "NO MORE THAN TWO WORDS")
5. For table-completion: NEVER rewrite source row wording in questionText; only standardize sectionInstruction metadata if parser recognition needs help

**QUESTION TYPES (use EXACT names):**

**TRUE/FALSE TYPES - Key Distinction: FACTS vs OPINIONS**
- "true-false-not-given" - FACTS: "agree with the INFORMATION given" (TRUE/FALSE/NOT GIVEN)
- "yes-no-not-given" - OPINIONS: "agree with the CLAIMS/VIEWS of the writer" (YES/NO/NOT GIVEN)

**MATCHING TYPES - Key Distinction: WHAT THEY MATCH TO**
- "matching-headings" - MAIN IDEA: "Choose the correct HEADING" (match to heading list i-x)
- "matching-information" - DETAILS: "Which PARAGRAPH/SECTION contains" (match to paragraph letters A-G)
- "matching-features" - ENTITIES: "Match statement to PERSON/THEORY" (match to list of names)
- "matching-sentence-endings" - COMPLETE: "Complete sentence with correct ENDING" (match to endings)

**COMPLETION TYPES - Key Distinction: WORD SOURCE**
- "completion" - Fill blanks using words FROM PASSAGE (preserve word limit!)
- "summary-completion-list" - Fill blanks from PROVIDED WORD BANK (A-H). ⚠️ FIRST question MUST contain the ENTIRE summary paragraph with ALL blanks (______). Subsequent questions get empty questionText "".
- "table-completion" - Fill table cells. Keep the ORIGINAL row/cell wording verbatim in questionText. NEVER change the semantic wording of questionText to make parsing easier. Only standardize sectionInstruction metadata for parser recognition. Use pipe (|) in questionText to preserve column structure. Put headers in sectionInstruction with "TABLE_HEADERS:" prefix. 🚫 NEVER use questionNumber: 0.

**CHOICE TYPES - Key Distinction: NUMBER OF ANSWERS**
- "multiple-choice" - ONE answer: "Choose the correct letter"
- "multiple-select" - TWO+ answers: "Choose TWO/THREE letters"

**OTHER TYPES**
- "short-answer" - Q&A format: "What/When/Where/Who...?"
- "diagram-labeling" - Label diagram/map/plan parts

**MATCHING OPTIONS EXTRACTION:**
1. For matching-headings: Extract from "List of Headings" (i. xxx, ii. xxx...)
2. For matching-information: INFER from "sections A-G" → ["A","B","C","D","E","F","G"]
3. For matching-features: Extract from "List of People/Names" (A. xxx, B. xxx...)
4. For matching-sentence-endings: Extract from "List of Endings"

**STRUCTURED LABEL CONTRACT:**
- For any label-bearing option list, preserve the source labels as structured objects in "labeledOptions"
- Each labeled option must be shaped like { "label": "ii", "text": "The spread of cities" }
- Set "optionLabelFormat" to "roman", "letter", or "number" when labels exist
- If you also include "options", it must contain text only with no embedded labels
- Never duplicate the label inside the option text
- For unlabeled questions, return "labeledOptions": null and "optionLabelFormat": null

**OUTPUT (JSON object only, no markdown):**
{
  "passages": [],
  "questions": [
    {
      "questionNumber": 1,
      "questionText": "Question text here?",
      "type": "matching-headings",
      "options": null,
      "labeledOptions": [
        { "label": "ii", "text": "The spread of cities" },
        { "label": "iv", "text": "The dead" },
        { "label": "ix", "text": "The cities" }
      ],
      "optionLabelFormat": "roman",
      "answer": "",
      "confidence": 95,
      "context": null
    }
  ],
  "answerKey": {},
  "confidence": 90
}`;
  }

  /**
   * Build prompt specifically for parsing answer keys
   */
  private buildAnswerKeyPrompt(chunk: Chunk): string {
    return `You are an answer key parser. Extract answer key mappings from this text.

Text:
"""
${chunk.text}
"""

**INSTRUCTIONS:**
1. Find answer key section (usually labeled "Answers:", "Answer Key:", or similar)
2. Map question numbers to their correct answers
3. Preserve exact answer text (case-sensitive for True/False/Not Given)
4. If no answer key found, return empty object

**OUTPUT (JSON object only, no markdown):**
{
  "passages": [],
  "questions": [],
  "answerKey": {
    "1": "A",
    "2": "B",
    "3": "True"
  },
  "confidence": 95
}`;
  }

  /**
   * Build combined prompt (for interleaved IELTS/TOEFL format)
   */
  private buildCombinedPrompt(chunk: Chunk): string {
    return `You are an expert quiz parser. Extract passages, questions, and answer key. Classify question types accurately.

Text:
"""
${chunk.text}
"""

**QUESTION TYPES:**
- "multiple-choice" - One answer from options (A/B/C/D)
- "yes-no-not-given" - YES/NO/NOT GIVEN
- "true-false-not-given" - True/False/Not Given
- "completion" - Fill in blank (______) 
- "matching" - Match items to people/categories
- "matching-headings" - Choose correct heading for sections
- "matching-information" - Which section contains information
- "matching-features" - Match statements to people
- "matching-sentence-endings" - Complete sentences with endings

**⚠️ CRITICAL FORMATTING RULES for passage "content" field:**
- PRESERVE paragraph breaks: Separate paragraphs with \\n\\n (double newline)
- PRESERVE paragraph labels: Keep A, B, C, i, ii, iii, Section X, etc. at start of each paragraph
- Do NOT merge all text into one continuous block
- Students need paragraph labels to answer "Which paragraph contains..." questions

**OUTPUT (JSON only, no markdown):**
{
  "passages": [
    {
      "id": "passage-1",
      "title": "Passage title",
      "content": "A  First paragraph of the passage...\\n\\nB  Second paragraph of the passage...\\n\\nC  Third paragraph...",
      "type": "text",
      "questionStart": 1,
      "questionEnd": 13,
      "wordCount": 500
    }
  ],
  "questions": [
    {
      "questionNumber": 1,
      "questionText": "Question text",
      "type": "multiple-choice",
      "options": null,
      "labeledOptions": [
        { "label": "A", "text": "first option text" },
        { "label": "B", "text": "second option text" }
      ],
      "optionLabelFormat": "letter",
      "answer": "",
      "passageId": "passage-1",
      "confidence": 95,
      "context": null
    }
  ],
  "answerKey": {
    "1": "YES",
    "2": "temperature"
  },
  "confidence": 90
}

**CRITICAL:**
- Classify question types accurately
- Extract ALL content
- Keep original question numbers
- Always include all 4 fields (passages, questions, answerKey, confidence)
- PRESERVE paragraph structure in passage content (\\n\\n between paragraphs)`;
  }

  /**
   * Extract JSON from response with robust error handling
   * Uses jsonrepair library to fix malformed JSON automatically
   */
  private extractJSON(text: string): unknown {
    // Remove markdown code blocks if present
    let cleaned = text
      .replace(/```json\n?/g, '')
      .replace(/```\n?/g, '')
      .trim();

    // Stage 1: Try direct parse (JSON Mode should give us valid JSON)
    try {
      const parsed = JSON.parse(cleaned);
      // Verify it's an object, not an array
      if (Array.isArray(parsed)) {
        throw new Error('Response is an array, expected object with passages/questions/answerKey/confidence');
      }
      return parsed;
    } catch (firstError) {
      console.warn('⚠️ Direct JSON parse failed, attempting repair...');

      // Stage 2: Extract JSON object (NOT arrays) if embedded in text
      const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        cleaned = jsonMatch[0];
      } else if (cleaned.startsWith('[')) {
        // If response starts with '[', it's a partial response (just one field)
        throw new Error('Partial response detected - AI returned only an array instead of complete object');
      }

      // Stage 3: Use jsonrepair library to fix common issues
      try {
        const repaired = jsonrepair(cleaned);
        console.log('✅ JSON repaired successfully');
        const parsed = JSON.parse(repaired);

        // Verify it's an object after repair
        if (Array.isArray(parsed)) {
          throw new Error('Repaired response is an array, expected object');
        }

        return parsed;
      } catch (repairError) {
        const errorMsg = repairError instanceof Error ? repairError.message : 'Unknown error';
        console.error('❌ JSON repair failed:', errorMsg);
        console.error('Original text length:', text.length);
        console.error('Cleaned text preview:', cleaned.substring(0, 200));
        console.error('Text ends with:', text.substring(Math.max(0, text.length - 100)));
        throw new Error(`JSON parsing failed after repair: ${errorMsg}`);
      }
    }
  }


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
   * Mark an API key as exhausted
   */
  private markKeyExhausted(keyIndex: number, reason: string): void {
    const key = this.apiKeys[keyIndex];
    const keyPreview = key?.substring(key.length - 8) || 'unknown';
    if (key) {
      benchKey(key, 'gemini', reason);
    }
    console.warn(`⚠️ Marked key #${keyIndex + 1} (...${keyPreview}) as exhausted: ${reason}`);
  }

  /**
   * Check if a key is currently exhausted
   */
  private isKeyExhausted(keyIndex: number): boolean {
    const key = this.apiKeys[keyIndex];
    return key ? isKeyBenched(key) : false;
  }

  /**
   * Get next available (non-exhausted) key in round-robin fashion
   * This distributes load evenly across all keys BEFORE they hit rate limits
   */
  private getNextAvailableKeyRoundRobin(): number {
    this.requestCount++;

    // Try keys in round-robin order
    for (let i = 0; i < this.clients.length; i++) {
      const keyIndex = (this.requestCount + i) % this.clients.length;
      if (!this.isKeyExhausted(keyIndex)) {
        return keyIndex;
      }
    }

    // All keys are currently benched. Fall back to round-robin in case a cooldown expires mid-flight.
    console.warn('⚠️ All keys are currently benched, using round-robin anyway in case a cooldown expires');
    return this.requestCount % this.clients.length;
  }

  /**
   * Get next available (non-exhausted) key (sequential, for fallback)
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

  /**
   * Grade a writing answer (Phase 2 — Task 6.2)
   */
  async gradeWritingAnswer(
    studentAnswer: string,
    modelAnswers: string[],
    originalSentence: string,
    context?: { sentenceStarter?: string; keyword?: string }
  ): Promise<Result<{ score: number; confidence: number; feedback: string }>> {
    if (this.clients.length === 0) await this.initialize();
    if (this.clients.length === 0) return { success: false, error: 'Gemini clients not initialized' };

    this.currentKeyIndex = this.getNextAvailableKeyRoundRobin();

    try {
      this.status.requestCount++;
      this.status.lastRequestTime = Date.now();
      const client = this.clients[this.currentKeyIndex];
      if (!client) throw new Error('No client available');

      const model = client.getGenerativeModel({
        model: 'gemini-3.5-flash-lite',
        generationConfig: {
          temperature: 0.1,
          maxOutputTokens: 1024,
          responseMimeType: 'application/json',
        },
      });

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

      const result = await model.generateContent(prompt);
      const text = result.response.text();
      const parsed = this.extractJSON(text) as { score: number; confidence: number; feedback: string };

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
      if (this.isRateLimitError(msg)) {
        this.markKeyExhausted(this.currentKeyIndex, 'Rate limit');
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
    if (this.clients.length === 0) return { success: false, error: 'Gemini clients not initialized' };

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
      if (!client) throw new Error('No client available');

      const modelName = 'gemini-3.5-flash-lite';
      const model = client.getGenerativeModel({
        model: modelName,
        generationConfig: {
          temperature: options.temperature ?? 0.1,
          maxOutputTokens: options.maxOutputTokens ?? 16384,
          responseMimeType: 'application/json',
        },
      });

      const rawPrompt = this.buildWritingSuggestionPrompt(request);
      const result = await model.generateContent(rawPrompt);
      const response = result.response as any;
      const rawResponse = response.text();
      const repairedParsedJson = this.extractJSON(rawResponse) as Record<string, any>;

      if (!repairedParsedJson || !Array.isArray(repairedParsedJson.findings) || typeof repairedParsedJson.hasMorePotential !== 'boolean') {
        throw new Error('Invalid writing suggestion batch response shape');
      }

      return {
        success: true,
        data: {
          findings: repairedParsedJson.findings,
          hasMorePotential: repairedParsedJson.hasMorePotential,
          provider: 'gemini',
          model: modelName,
          rawPrompt,
          rawResponse,
          repairedParsedJson,
          finishReason: response.candidates?.[0]?.finishReason ?? null,
          usageMetadata: response.usageMetadata ?? null,
          keyLeaseId: options.keyLeaseId ?? null,
        },
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Unknown error';
      this.status.lastError = msg;
      if (this.isRateLimitError(msg) || (msg.includes('403') && shouldBenchGeminiKeyError(msg))) {
        this.markKeyExhausted(this.currentKeyIndex, msg.includes('403') ? '403 Forbidden' : 'Rate limit');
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
      return { success: false, error: 'No clients initialized' };
    }

    try {
      const client = this.clients[0];
      const model = client.getGenerativeModel({ model: 'gemini-3.5-flash-lite' });
      await model.generateContent('Test connection');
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
    this.currentKeyIndex = 0;
  }
}

/**
 * Singleton instance
 */
export const geminiProvider = new GeminiProvider();
