import type { TaskDefinition, TaskInputValidationResult } from './types.ts';

export interface ReadingExtractionInput {
  readonly text: string;
}

function validateReadingInput(raw: unknown): TaskInputValidationResult<ReadingExtractionInput> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !('text' in raw)
    || typeof raw.text !== 'string' || !raw.text.trim() || Object.keys(raw).length !== 1) {
    return { ok: false, message: 'Expected a non-empty Reading source text.' };
  }
  return { ok: true, value: { text: raw.text } };
}

// Retain the staged Auto V4 prompts as single user messages.
const passagesPrompt = (text: string): string => `You are an expert reading passage extractor for IELTS/TOEFL tests. Extract ONLY the reading passages from this document.

**YOUR TASK:**
Extract ALL passages with their metadata. Do NOT extract questions or answer keys.

⚠️ **CRITICAL: EXTRACT ALL PASSAGES - DO NOT STOP EARLY!**
- IELTS tests typically have 3 passages (40 questions total)
- Passage 1: Questions 1-13
- Passage 2: Questions 14-26\x20\x20
- Passage 3: Questions 27-40
- Make sure you include ALL passages, even if the document is long!

Text:
"""
${text}
"""

**INSTRUCTIONS:**
1. **Identify ALL Passages:**
   - Look for clear passage markers: "Passage 1", "Reading Passage", "Test 1 - Passage 1", "Test 1 - Passage 2", "Test 1 - Passage 3"
   - Or paragraph labels: (A), (B), (C) or long text blocks (300+ words)
   - Scan the ENTIRE document - don't stop after 1 or 2 passages!
\x20\x20\x20
2. **For Each Passage Extract:**
   - **id**: Unique ID (e.g., "passage-1", "passage-2", "passage-3")
   - **title**: Passage title or heading
   - **content**: COMPLETE passage text with PRESERVED FORMATTING (see rules below!)
   - **type**: "text" (or "image" if diagram mentioned)
   - **questionStart**: First question number this passage covers
   - **questionEnd**: Last question number this passage covers
   - **wordCount**: Approximate word count
\x20\x20\x20
3. **Question Ranges:**
   - Look for "Questions 1-13", "Questions 14-26", "Questions 27-40" markers near passages
   - If not explicit, estimate based on document structure
   - IELTS typical: Passage 1 = Q1-13, Passage 2 = Q14-26, Passage 3 = Q27-40

**═══════════════════════════════════════════════════════════════**
**⚠️ CRITICAL: PASSAGE CONTENT FORMATTING RULES**
**═══════════════════════════════════════════════════════════════**

The "content" field MUST preserve the original document structure. Students need to read the passage as it appears in the original test paper.

**RULE 1: PRESERVE PARAGRAPH BREAKS**
- Separate paragraphs with \\n\\n (double newline)
- Each paragraph should be on its own block
- Do NOT merge paragraphs into one continuous block of text

**RULE 2: PRESERVE PARAGRAPH LABELS/MARKERS**
- If paragraphs have labels like A, B, C, D, E, F, G → KEEP THEM at the start of each paragraph
- If paragraphs have numbers like 1, 2, 3 → KEEP THEM
- If paragraphs have roman numerals like i, ii, iii → KEEP THEM
- If paragraphs have "Section A", "Section B" → KEEP THEM
- If paragraphs have "Paragraph A" or "(A)" → KEEP THEM
- These labels are ESSENTIAL because questions like "Which paragraph contains..." reference them!

**RULE 3: PRESERVE SECTION HEADINGS**
- Keep any bold headings, section titles, or subheadings
- These provide structure students need for navigation

**RULE 4: FORMAT EXAMPLE**
✅ CORRECT content format:
"The Rise of Urban Farming\\n\\nA  In recent years, urban farming has gained significant popularity in major cities around the world. The concept involves growing food in urban environments...\\n\\nB  One of the primary drivers behind this movement is the increasing awareness of food sustainability. As global populations continue to rise...\\n\\nC  Critics of urban farming point to several limitations. The scale of production is often insufficient..."

❌ WRONG content format (all merged, no labels):
"In recent years, urban farming has gained significant popularity in major cities around the world. The concept involves growing food in urban environments... One of the primary drivers behind this movement is the increasing awareness of food sustainability. As global populations continue to rise... Critics of urban farming point to several limitations. The scale of production is often insufficient..."

**RULE 5: IF NO LABELS EXIST**
- Even if paragraphs have no labels (A/B/C), still separate them with \\n\\n
- Detect paragraph boundaries from the original text structure

**OUTPUT (JSON object only, no markdown, MUST include confidence score):**
{
  "passages": [
    {
      "id": "passage-1",
      "title": "Climate Change",
      "content": "A  The Earth's climate has changed throughout history...\\n\\nB  In the last century, human activities have accelerated...\\n\\nC  Scientists have proposed various solutions...",
      "type": "text",
      "questionStart": 1,
      "questionEnd": 13,
      "wordCount": 500
    },
    {
      "id": "passage-2",
      "title": "Ancient Rome",
      "content": "The Roman Empire was one of the largest...\\n\\nThe decline of Rome began in the 3rd century...\\n\\nHistorians have debated the causes...",
      "type": "text",
      "questionStart": 14,
      "questionEnd": 26,
      "wordCount": 480
    },
    {
      "id": "passage-3",
      "title": "Modern Technology",
      "content": "i  Technology has transformed every aspect of modern life...\\n\\nii  The rise of artificial intelligence presents both opportunities...\\n\\niii  Privacy concerns have grown alongside technological advances...",
      "type": "text",
      "questionStart": 27,
      "questionEnd": 40,
      "wordCount": 520
    }
  ],
  "confidence": 95
}

⚠️ **REMEMBER:**
1. Extract ALL passages from the document, not just the first 1 or 2!
2. PRESERVE paragraph breaks (\\n\\n between paragraphs)!
3. PRESERVE paragraph labels (A/B/C, 1/2/3, i/ii/iii, Section X)!
4. Students MUST be able to identify which paragraph is which!`;

const questionsPrompt = (text: string): string => `You are an expert IELTS Reading test parser. Extract ALL questions AND their answer key from this document.

**YOUR TASK:**
Extract ALL questions with accurate type classification AND extract the answer key. Combine them in one response.

Text:
"""
${text}
"""

**═══════════════════════════════════════════════════════════════**
**IELTS QUESTION TYPES - ESSENCE-BASED CLASSIFICATION**
**═══════════════════════════════════════════════════════════════**

⚠️ **CRITICAL: Use these EXACT type names. Classification accuracy is paramount for grading!**

**─────────────────────────────────────────────────────────────────**
**GROUP 1: TRUE/FALSE TYPES (Distinguish by: FACTS vs OPINIONS)**
**─────────────────────────────────────────────────────────────────**

1. **"true-false-not-given"** (TFNG)
   - ESSENCE: Match statements to FACTS presented in the text
   - KEY PHRASE: "agree with the INFORMATION given in the passage"
   - Answer options: TRUE, FALSE, NOT GIVEN
   - Example: "The pyramids were built by slaves." → Check against factual claims in text
\x20\x20\x20
2. **"yes-no-not-given"** (YNNG)
   - ESSENCE: Match statements to the WRITER'S OPINIONS/CLAIMS
   - KEY PHRASE: "agree with the VIEWS/CLAIMS of the writer"
   - Answer options: YES, NO, NOT GIVEN
   - Example: "The author believes climate change is urgent." → Check writer's expressed opinion
\x20\x20\x20
   ⚠️ If instruction says "information" → TFNG
   ⚠️ If instruction says "claims", "views", "opinions" → YNNG

**─────────────────────────────────────────────────────────────────**
**GROUP 2: MATCHING TYPES (Distinguish by: WHAT THEY MATCH TO)**
**─────────────────────────────────────────────────────────────────**

3. **"matching-headings"** (Priority: HIGHEST for matching)
   - ESSENCE: Identify the MAIN IDEA of each paragraph/section
   - MATCH TO: Headings (usually roman numerals i-x)
   - KEY PHRASE: "Choose the correct HEADING for each paragraph"
   - Options: List of Headings (i. xxx, ii. xxx, iii. xxx...)
   - Example: "Paragraph A → Heading ii"

4. **"matching-information"**
   - ESSENCE: Locate where SPECIFIC DETAILS appear in the text
   - MATCH TO: Paragraph LETTERS (A, B, C, D, E, F, G)
   - KEY PHRASE: "Which PARAGRAPH/SECTION contains the following information?"
   - Options: INFER from "sections A-G" or "paragraphs A-F"
   - Example: "14. reference to early experiments" → Answer: C (paragraph C)
\x20\x20\x20
   ⚠️ IMPORTANT: Infer options from passage description:
   - "Reading Passage has sections A–G" → options: ["A", "B", "C", "D", "E", "F", "G"]

5. **"matching-features"**
   - ESSENCE: Match statements to NAMED ENTITIES (people, theories, time periods, countries, etc.)
   - MATCH TO: List of entities (NOT paragraphs!)
   - KEY PHRASE: "Match each statement with the correct person/researcher/theory"
   - Options: Extract from "List of People/Names/Researchers/Countries/Theories"
   - May include "NB You may use any letter more than once"
   - Example: "19. discovered the vaccine" → Answer: A (A. Louis Pasteur)
\x20\x20\x20
   ⚠️ If matching to PEOPLE/NAMES/ENTITIES → matching-features
   ⚠️ If matching to PARAGRAPHS/SECTIONS → matching-information

6. **"matching-sentence-endings"**
   - ESSENCE: Complete sentences by selecting the correct ENDING
   - MATCH TO: List of sentence endings (partial sentences)
   - KEY PHRASE: "Complete each sentence with the correct ENDING"
   - Options: Extract from "List of Endings"
   - Example: "31. The study revealed that participants..." → "A. preferred visual learning."

**─────────────────────────────────────────────────────────────────**
**GROUP 3: COMPLETION TYPES (Distinguish by: WORD SOURCE)**
**─────────────────────────────────────────────────────────────────**

7. **"summary-completion-list"**
   - ESSENCE: Fill blanks from a PROVIDED WORD BANK
   - WORD SOURCE: Box of words/phrases (A-H, A-L, etc.)
   - KEY PHRASE: "Complete using words from the BOX/LIST below"
   - Options: Extract the word bank as options array

   ⚠️ **CRITICAL: MULTI-GROUP IDENTIFICATION (summaryGroupId)**
   - Determine if the passage contains multiple separate summary completion exercises.
   - Assign a \`summaryGroupId\` string (e.g., "sc-1", "sc-2") to every question of type 'summary-completion-list' and 'summary-completion-text'.
   - A new group starts when a new instruction paragraph appears (e.g., 'Complete the following summary...').
   - All questions sharing the same instruction header MUST receive the SAME \`summaryGroupId\`.
   - The counter resets per passage (e.g., Passage 2 begins back at "sc-1").
   - NEVER include \`summaryGroupId\` for non-summary question types.
\x20\x20\x20
   ⚠️ **CRITICAL: SUMMARY PARAGRAPH FORMAT FOR summary-completion-list:**
   - The FIRST question in the group MUST contain the ENTIRE summary paragraph in its questionText
   - Use ______ (6+ underscores) to mark EACH blank position in the paragraph
   - Subsequent questions (2nd, 3rd, etc.) should have questionText = "" (empty string)
   - The summary must be the FULL text as it appears in the source, starting from the very first word
   - Include ALL text before, between, and after the blanks — do NOT truncate or skip sentences
   - If the summary has a title/heading, include it in sectionInstruction, NOT in questionText
\x20\x20\x20
   ✅ CORRECT Example (Q27-31 from a summary with word bank A-L):
   Question 27 (FIRST): questionText = "People go to art museums because they accept the value of seeing an original work of art. But they do not go to museums to read original manuscripts of novels, perhaps because the availability of novels has depended on ______ for so long, and also because with novels, the ______ are the most important thing.\n\nHowever, in historical times artists such as Leonardo were happy to instruct ______ to produce copies of their work and these days new methods of reproduction allow excellent replication of surface relief features as well as colour and ______.\n\nIt is regrettable that museums still promote the superiority of original works of art, since this may not be in the interests of the ______."
   Question 28: questionText = ""
   Question 29: questionText = ""
   Question 30: questionText = ""
   Question 31: questionText = ""
\x20\x20\x20
   ❌ WRONG: Splitting each question as a separate fragment like "perhaps because the availability of novels has depended on ______"
   ❌ WRONG: Starting mid-sentence, losing the beginning of the summary paragraph

8. **"summary-completion-text"**
   - ESSENCE: Fill blanks using WORDS FROM THE PASSAGE itself
   - WORD SOURCE: The reading passage (no word bank)
   - KEY PHRASE: "NO MORE THAN X WORDS from the passage"
   - Options: null (no predefined options)
   - ⚠️ PRESERVE word limit in questionText: "ONE WORD ONLY", "TWO WORDS", "THREE WORDS AND/OR A NUMBER"

9. **"sentence-completion"**
   - ESSENCE: Complete standalone sentences with passage words
   - Identified by: Sentences with blanks (______) or numbered gaps
   - Similar to summary-completion-text but for individual sentences

10. **"note-completion"**
    - ESSENCE: Fill in bullet points, outlines, or forms
    - Identified by: Bullet points (•, -, *) or form fields
    - Word limit often specified: "ONE WORD AND/OR A NUMBER"

11. **"table-completion"**
    - ESSENCE: Fill in table cells
    - Identified by: "Complete the TABLE below"
    - ⚠️ **CRITICAL: PRESERVE TABLE STRUCTURE using pipe (|) delimiters!**
    - The questionText MUST use pipe (|) to separate columns, matching the ORIGINAL table layout
    - Preserve the ORIGINAL row/cell wording verbatim in questionText. Do NOT paraphrase, summarize, reorder, or rewrite table rows into prose sentences.
    - NEVER change the semantic wording of questionText to make parsing easier. If the source says "DNA analysis of bat ______", keep that wording instead of rewriting it as a standalone sentence.
    - The ONLY field you may standardize for parser recognition is sectionInstruction (for example adding "TABLE_HEADERS:" and moving answer-rule text there).
    - Put the TABLE HEADERS in the sectionInstruction field with prefix "TABLE_HEADERS:" followed by pipe-separated headers
      Example sectionInstruction: "TABLE_HEADERS: Plant Species | Native Region | Medicinal Use. Complete the table below. Choose NO MORE THAN TWO WORDS."
    - 🚫 **ABSOLUTELY FORBIDDEN: Do NOT create ANY question with questionNumber: 0**
    - 🚫 **ABSOLUTELY FORBIDDEN: Do NOT create a separate header-only row as a question**
    - 🚫 **WRONG EXAMPLE (DO NOT DO THIS):** {"questionNumber": 0, "questionText": "Stepwell | Date | Features", ...}
    - Headers are METADATA, not questions. They go in sectionInstruction ONLY.
    - Use "______" (underscores) for blanks, NOT dots
    - Strip question number references like "(9)" from cell text (the questionNumber field already has it)
    - Strip word limit instructions like "(ONE WORD AND/OR A NUMBER)" from cell text (put in sectionInstruction)
    - Example source table:
      | Plant Species | Native Region | Medicinal Use |
      | Gingko Biloba | ______        | Improves cognitive function |
    - ✅ CORRECT output (headers in sectionInstruction, NO questionNumber: 0):
      {"questionNumber": 18, "questionText": "Gingko Biloba | ______ | Improves cognitive function", "type": "table-completion", "sectionInstruction": "TABLE_HEADERS: Plant Species | Native Region | Medicinal Use. Complete the table below.", ...}
    - Adapt column count and headers to match the ACTUAL source table (could be 2, 3, 4+ columns)

12. **"flowchart-completion"**
    - ESSENCE: Fill in flowchart boxes
    - Identified by: "Complete the FLOW-CHART below"

13. **"diagram-labeling"**
    - ESSENCE: Label parts of a diagram/map/plan
    - Identified by: "Label the DIAGRAM/MAP/PLAN below"

**─────────────────────────────────────────────────────────────────**
**GROUP 4: CHOICE TYPES (Distinguish by: NUMBER OF ANSWERS)**
**─────────────────────────────────────────────────────────────────**

14. **"multiple-choice"**
    - ESSENCE: Select ONE correct answer from options
    - KEY PHRASE: "Choose the correct LETTER, A, B, C or D"
    - Single answer expected
\x20\x20\x20\x20
15. **"multiple-select"**
    - ESSENCE: Select TWO OR MORE correct answers
    - KEY PHRASE: "Choose TWO/THREE letters"
    - Example: "Which TWO of the following are mentioned?"
    - Answer format may be array: ["B", "D"]
    - For Reading Questions 25-26 with ONE shared prompt and "Choose TWO letters, A-E", emit both numbered answer-slot records. Put the shared questionText only on questionNumber 25; set questionNumber 26 questionText to "" as a continuation slot. Both records use type "multiple-select", the same complete A-E options and labeledOptions, and the same sectionInstruction preserving "Questions 25-26" and "Choose TWO letters". Do not duplicate the shared prompt or invent a second question. Preserve teacher-key rows 25 and 26 separately in answerKey (for example {"25":"B","26":"D"}); keep question.answer empty as instructed below. Apply this to other shared multiple-answer ranges, preserving genuinely separate prompts.

**─────────────────────────────────────────────────────────────────**
**GROUP 5: OTHER TYPES**
**─────────────────────────────────────────────────────────────────**

16. **"short-answer"**
    - ESSENCE: Answer direct questions with words from passage
    - Identified by: Question-answer format (What/When/Where/Who/How/Why/Which...?)
    - KEY PHRASE: "Answer the questions below"
    - Example: "What year did the expedition begin?" → "1924"
    - Example: "Which part of the house provided shade?" → "roof"
    - Example: "Who discovered the vaccine?" → "Pasteur"
\x20\x20\x20\x20
    ⚠️ **CRITICAL DISTINCTION from sentence-completion:**
    - **SHORT-ANSWER**: Full question format like "Which part provided shade?"
    - **SENTENCE-COMPLETION**: Gap-fill like "The shade was provided by ______"
    - If question STARTS with What/Who/Where/When/Why/How/Which AND has "?" → **short-answer**
    - If question HAS blanks (___) in the middle of a statement → **sentence-completion**

**═══════════════════════════════════════════════════════════════**
**EXTRACTION INSTRUCTIONS**
**═══════════════════════════════════════════════════════════════**

**A. QUESTIONS:**
1. **Find All Questions:**
   - Look for numbered questions (1., 2., ... 40)
   - Preserve ORIGINAL question numbers (don't renumber!)

2. **For Each Question Extract:**
   - **questionNumber**: Original number (1-40)
   - **questionText**: Complete question text
     * For completion: Include word limit e.g., "ONE WORD ONLY: The colony builds ______"
   - **type**: Use EXACT type name from above list (NOT generic "completion" or "matching")
   - **sectionInstruction**: The FULL section instruction text that applies to this question group
     * e.g., "Do the following statements agree with the information given in Reading Passage 1? TRUE / FALSE / NOT GIVEN"
     * e.g., "Complete the sentences below. Choose NO MORE THAN ONE WORD from the passage for each answer."
     * e.g., "Choose the correct letter, A, B, C or D."
     * This is the instruction that appears BEFORE the question group, NOT the question itself
     * Questions in the same section share the SAME sectionInstruction
   - **options**:\x20
     * MCQ/Multiple-select: TEXT ONLY without embedded labels (e.g., ["Option text 1", "Option text 2", ...]); put option letters in labeledOptions ([{ "label": "A", "text": "Option text 1" }, ...]) with optionLabelFormat: "letter"
     * Matching-information: INFER section letters ["A", "B", "C", ...]
     * Matching-features/headings/endings: TEXT ONLY from "List of..." section (put labels in labeledOptions with optionLabelFormat)
     * Completion, TFNG, YNNG: null
   - **answer**: Leave as empty string ""
   - **passageId**: Which passage (e.g., "passage-1")
   - **confidence**: 0-100 score
   - **context**: MUST be null for ALL questions

**B. ANSWER KEY:**
1. Find "Answer Key", "Answers", or "Solutions" section
2. Map question numbers to answers
3. Preserve exact format: "A", "YES", "TRUE", "rivers", etc.
4. For every question with a source answer-key row, also return acceptedAnswers: the complete Studio-ready list of answers that should receive credit. Expand clearly justified forms such as flavour / flavor and 1/3 to ["one third", "1/3"]; keep literals such as km/h intact. Never invent accepted answers when the source key is missing or ambiguous.

**═══════════════════════════════════════════════════════════════**
**🔍 PRE-ANALYSIS: QUESTION GROUP DETECTION**
**═══════════════════════════════════════════════════════════════**

Before classifying individual questions, IDENTIFY QUESTION GROUPS that share options:

1. **Scan for shared option lists:**
   - "List of Endings" (A-G) → All questions in that section = **matching-sentence-endings**
   - "List of Headings" (i-xi) → All questions in that section = **matching-headings**
   - "List of People/Researchers" → All questions = **matching-features**

2. **Count questions sharing same options:**
   - If 5+ sentence beginnings share endings A-G → **matching-sentence-endings**
   - Example: Q31-35 all use "A-G endings" → ALL are matching-sentence-endings

3. **Group detection OVERRIDES individual analysis!**

**═══════════════════════════════════════════════════════════════**
**⚠️ COMMON MISTAKES TO AVOID**
**═══════════════════════════════════════════════════════════════**

1. ❌ Confusing TFNG with YNNG
   ✅ "information" = TFNG, "claims/views" = YNNG

2. ❌ Using "matching" for "Which section contains"
   ✅ Use "matching-information" (match to paragraphs)

3. ❌ Using "matching-information" for "Match to person"
   ✅ Use "matching-features" (match to entities)

4. ❌ Missing options for matching-information
   ✅ Infer from "sections A-G" → options: ["A","B","C","D","E","F","G"]

5. ❌ Forgetting word limit for completion questions
   ✅ Include "NO MORE THAN THREE WORDS" in questionText

6. ❌ Using "sentence-completion" for Q&A questions
   ✅ If question starts with What/Who/Where/When/Why/How/Which AND has "?" → **short-answer**
   ✅ Use "sentence-completion" ONLY for blank-fill statements (_____ gaps)

7. ❌ Using "sentence-completion" for shared ending questions (Q31-35 with A-G endings)
   ✅ If multiple questions share SAME endings list → **matching-sentence-endings**
   ✅ "sentence-completion" = individual sentences with passage words, NO shared options

8. ❌ Using "multiple-choice" for many options (5+)
   ✅ If 5-7 ending options shared across questions → **matching-sentence-endings**
   ✅ If 8-11 heading options (i-xi) → **matching-headings**
   ✅ "multiple-choice" = typically 4 options (A-D) per question

**═══════════════════════════════════════════════════════════════**
**STRUCTURED LABEL CONTRACT**
**═══════════════════════════════════════════════════════════════**

- For label-bearing Reading option lists, prefer labeledOptions over free-text labels
- Each labeled option must be shaped like { "label": "A", "text": "Option text" }
- Set optionLabelFormat to "letter", "roman", or "number" whenever labels exist
- If you also include options, it must contain TEXT ONLY with no embedded labels
- Never duplicate a label inside text
- Never return conflicting shapes like { "label": "B", "text": "A option text" }
- For unlabeled question types, return labeledOptions: null and optionLabelFormat: null

**OUTPUT (JSON object only, no markdown):**
{
  "questions": [
    {
      "questionNumber": 1,
      "questionText": "The pyramids were built during the Old Kingdom period.",
      "type": "true-false-not-given",
      "sectionInstruction": "Do the following statements agree with the information given in Reading Passage 1? TRUE / FALSE / NOT GIVEN",
      "options": null,
      "answer": "",
      "passageId": "passage-1",
      "confidence": 95,
      "context": null
    },
    {
      "questionNumber": 14,
      "questionText": "reference to research problems",
      "type": "matching-information",
      "sectionInstruction": "Reading Passage 2 has seven paragraphs, A-G. Which paragraph contains the following information?",
      "options": ["A", "B", "C", "D", "E", "F", "G"],
      "answer": "",
      "passageId": "passage-2",
      "confidence": 92,
      "context": null
    },
    {
      "questionNumber": 19,
      "questionText": "discovered the vaccination technique",
      "type": "matching-features",
      "sectionInstruction": "Look at the following statements and the list of researchers below. Match each statement with the correct researcher, A-C.",
      "options": ["Louis Pasteur", "Edward Jenner", "Robert Koch"],
      "labeledOptions": [
        { "label": "A", "text": "Louis Pasteur" },
        { "label": "B", "text": "Edward Jenner" },
        { "label": "C", "text": "Robert Koch" }
      ],
      "optionLabelFormat": "letter",
      "answer": "",
      "passageId": "passage-2",
      "confidence": 90,
      "context": null
    },
    {
      "questionNumber": 9,
      "questionText": "Rani Ki Vav | Excellent condition, despite the ______ | of 2001",
      "type": "table-completion",
      "sectionInstruction": "TABLE_HEADERS: Name | Location | Key Feature. Complete the table below. Choose NO MORE THAN TWO WORDS from the passage for each answer.",
      "options": null,
      "answer": "",
      "passageId": "passage-1",
      "confidence": 92,
      "context": null
    },
    {
      "questionNumber": 27,
      "questionText": "People go to art museums because they accept the value of seeing an original work of art. But they do not go to museums to read original manuscripts of novels, perhaps because the availability of novels has depended on ______ for so long, and also because with novels, the ______ are the most important thing.\\n\\nHowever, in historical times artists such as Leonardo were happy to instruct ______ to produce copies of their work and these days new methods of reproduction allow excellent replication of surface relief features as well as colour and ______.\\n\\nIt is regrettable that museums still promote the superiority of original works of art, since this may not be in the interests of the ______.",
      "type": "summary-completion-list",
      "summaryGroupId": "sc-1",
      "sectionInstruction": "The value attached to original works of art. Complete the summary using the list of words, A-L, below.",
      "options": ["mechanical", "ideas", "assistants", "colour"],
      "labeledOptions": [
        { "label": "A", "text": "mechanical" },
        { "label": "B", "text": "ideas" },
        { "label": "C", "text": "assistants" },
        { "label": "D", "text": "colour" }
      ],
      "optionLabelFormat": "letter",
      "answer": "",
      "passageId": "passage-3",
      "confidence": 95,
      "context": null
    },
    {
      "questionNumber": 28,
      "questionText": "",
      "type": "summary-completion-list",
      "summaryGroupId": "sc-1",
      "sectionInstruction": "The value attached to original works of art. Complete the summary using the list of words, A-L, below.",
      "options": ["mechanical", "ideas", "assistants", "colour"],
      "labeledOptions": [
        { "label": "A", "text": "mechanical" },
        { "label": "B", "text": "ideas" },
        { "label": "C", "text": "assistants" },
        { "label": "D", "text": "colour" }
      ],
      "optionLabelFormat": "letter",
      "answer": "",
      "passageId": "passage-3",
      "confidence": 95,
      "context": null
    }
  ],
  "answerKey": {
    "1": "TRUE",
    "14": "C",
    "19": "B"
  },
  "confidence": 90
}`;

const readingTaskDefaults = {
  roles: Object.freeze(['teacher', 'super_admin'] as const),
  route: 'heavy',
  responseFormat: 'json',
  minOutputTokens: 1_024,
  requestedOutputTokens: 65_536,
  validateInput: validateReadingInput,
} as const;

export const readingPassagesTask: TaskDefinition<ReadingExtractionInput> = Object.freeze({
  ...readingTaskDefaults,
  id: 'reading.passages',
  version: 1,
  buildPrompt: ({ text }: ReadingExtractionInput) => ({ system: '', user: passagesPrompt(text) }),
});

export const readingQuestionsTask: TaskDefinition<ReadingExtractionInput> = Object.freeze({
  ...readingTaskDefaults,
  id: 'reading.questions',
  version: 1,
  buildPrompt: ({ text }: ReadingExtractionInput) => ({ system: '', user: questionsPrompt(text) }),
});
