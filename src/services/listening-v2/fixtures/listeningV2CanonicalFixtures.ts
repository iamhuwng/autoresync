import type {
  ListeningV2Document,
  ListeningV2Interaction,
  ListeningV2OptionSet,
  ListeningV2TaskGroup,
} from '../../../types/listeningV2.types';
import {
  LISTENING_V2_ENGINE,
  LISTENING_V2_SCHEMA_VERSION,
} from '../../../types/listeningV2Taxonomy';

/**
 * Canonical 40-question IELTS Listening V2 fixture exercising all 13 task types
 * across Parts 1-4 (10 questions per part, zero publish blockers, zero suggestions).
 */
export function createCanonical40QuestionListeningV2Document(): ListeningV2Document {
  const optionSets: Record<string, ListeningV2OptionSet> = {
    'os-mc-11': {
      optionSetId: 'os-mc-11',
      items: [
        { label: 'A', text: 'The east entrance is closed for repairs' },
        { label: 'B', text: 'Guided walks now start every half hour' },
        { label: 'C', text: 'Bicycles are no longer allowed near the pond' },
      ],
    },
    'os-mc-12': {
      optionSetId: 'os-mc-12',
      items: [
        { label: 'A', text: 'Local school children' },
        { label: 'B', text: 'Retired gardeners' },
        { label: 'C', text: 'University ecology students' },
      ],
    },
    'os-ms-13': {
      optionSetId: 'os-ms-13',
      title: 'New Park Facilities',
      items: [
        { label: 'A', text: 'Solar-heated greenhouse' },
        { label: 'B', text: 'Outdoor amphitheatre' },
        { label: 'C', text: 'Boat hire jetty' },
        { label: 'D', text: 'Sensory herb garden' },
        { label: 'E', text: 'Indoor climbing wall' },
      ],
    },
    'os-map-15': {
      optionSetId: 'os-map-15',
      title: 'Map Locations',
      items: [
        { label: 'A', text: 'North Gate' },
        { label: 'B', text: 'Bridge Path' },
        { label: 'C', text: 'Old Mill' },
        { label: 'D', text: 'Meadow Corner' },
        { label: 'E', text: 'South Lawn' },
        { label: 'F', text: 'West Orchard' },
      ],
    },
    'os-match-18': {
      optionSetId: 'os-match-18',
      title: 'Volunteer Responsibilities',
      items: [
        { label: 'A', text: 'Maintain trail signage' },
        { label: 'B', text: 'Record bird sightings' },
        { label: 'C', text: 'Lead weekend school tours' },
        { label: 'D', text: 'Test river water quality' },
        { label: 'E', text: 'Manage tool shed inventory' },
      ],
    },
    'os-flow-23': {
      optionSetId: 'os-flow-23',
      title: 'Analysis Actions',
      items: [
        { label: 'A', text: 'Remove incomplete survey responses' },
        { label: 'B', text: 'Cross-check coastal weather logs' },
        { label: 'C', text: 'Group interviews by age bracket' },
        { label: 'D', text: 'Draft visual comparison charts' },
        { label: 'E', text: 'Verify citations with tutor' },
        { label: 'F', text: 'Archive raw audio recordings' },
      ],
    },
    'os-sum-26': {
      optionSetId: 'os-sum-26',
      title: 'Key Concepts',
      items: [
        { label: 'A', text: 'seasonal migration' },
        { label: 'B', text: 'sample bias' },
        { label: 'C', text: 'coastal erosion' },
        { label: 'D', text: 'statistical significance' },
        { label: 'E', text: 'public funding' },
        { label: 'F', text: 'peer feedback' },
      ],
    },
  };

  const taskGroups: Record<string, ListeningV2TaskGroup> = {
    // ── PART 1 (Q1-10) ──
    'g1-form': {
      taskGroupId: 'g1-form',
      partId: 'part-1',
      taskType: 'form-completion',
      instructions: 'Complete the form below. Write ONE WORD AND/OR A NUMBER for each answer.',
      wordLimitRule: 'one-word-and-or-number',
      formTitle: 'Oakwood Sports Centre — Membership Application',
      exampleRow: { label: 'Membership type', value: 'Annual' },
      rows: [
        { rowId: 'r1', label: 'Applicant surname', template: '{{i1}}' },
        { rowId: 'r2', label: 'Street address', template: '{{i2}} Elm Road' },
        { rowId: 'r3', label: 'Preferred start month', template: '{{i3}}' },
        { rowId: 'r4', label: 'Annual fee', template: '{{i4}} (includes locker)' },
      ],
      interactionIds: ['i1', 'i2', 'i3', 'i4'],
    },
    'g1-table': {
      taskGroupId: 'g1-table',
      partId: 'part-1',
      taskType: 'table-completion',
      instructions: 'Complete the table below. Write ONE WORD AND/OR A NUMBER for each answer.',
      wordLimitRule: 'one-word-and-or-number',
      tableTitle: 'Evening Fitness Classes',
      rows: [
        [
          { cellId: 'c00', role: 'header', rowSpan: 1, colSpan: 1, template: 'Day' },
          { cellId: 'c01', role: 'header', rowSpan: 1, colSpan: 1, template: 'Activity' },
          { cellId: 'c02', role: 'header', rowSpan: 1, colSpan: 1, template: 'Studio / Notes' },
        ],
        [
          { cellId: 'c10', role: 'body', rowSpan: 1, colSpan: 1, template: 'Monday' },
          { cellId: 'c11', role: 'body', rowSpan: 1, colSpan: 1, template: '{{i5}}' },
          { cellId: 'c12', role: 'body', rowSpan: 1, colSpan: 1, template: 'Room 4 — bring towel' },
        ],
        [
          { cellId: 'c20', role: 'body', rowSpan: 1, colSpan: 1, template: 'Wednesday' },
          { cellId: 'c21', role: 'body', rowSpan: 1, colSpan: 1, template: 'Cycling' },
          { cellId: 'c22', role: 'body', rowSpan: 1, colSpan: 1, template: 'Max {{i6}} participants, floor {{i7}}' },
        ],
      ],
      interactionIds: ['i5', 'i6', 'i7'],
    },
    'g1-short': {
      taskGroupId: 'g1-short',
      partId: 'part-1',
      taskType: 'short-answer',
      instructions: 'Answer the questions below. Write NO MORE THAN TWO WORDS for each answer.',
      wordLimitRule: 'two-words-only',
      mode: 'multi-slot',
      items: [
        { interactionId: 'i8', prompt: 'Where can new members park for free?', slotCount: 1 },
        { interactionId: 'i9-10', prompt: 'List TWO items required for the first induction session.', slotCount: 2 },
      ],
      interactionIds: ['i8', 'i9-10'],
    },

    // ── PART 2 (Q11-20) ──
    'g2-mc': {
      taskGroupId: 'g2-mc',
      partId: 'part-2',
      taskType: 'multiple-choice',
      instructions: 'Choose the correct letter, A, B or C.',
      items: [
        { interactionId: 'i11', prompt: 'What recent change has been made at Riverside Park?', optionSetId: 'os-mc-11' },
        { interactionId: 'i12', prompt: 'Who currently maintains the wildflower meadow?', optionSetId: 'os-mc-12' },
      ],
      interactionIds: ['i11', 'i12'],
    },
    'g2-ms': {
      taskGroupId: 'g2-ms',
      partId: 'part-2',
      taskType: 'multiple-select',
      instructions: 'Choose TWO letters, A-E.',
      prompt: 'Which TWO facilities will open next spring?',
      interactionId: 'i13-14',
      optionSetId: 'os-ms-13',
      selectionLimit: 2,
      interactionIds: ['i13-14'],
    },
    'g2-visual': {
      taskGroupId: 'g2-visual',
      partId: 'part-2',
      taskType: 'visual-labelling',
      instructions: 'Label the map below. Choose the correct letter, A-F.',
      visualKind: 'map',
      presentation: 'hotspot-drag',
      imageUrl: 'https://cdn.example.com/listening-v2/riverside-park-map.png',
      imageAlt: 'Map of Riverside Park showing paths, river, and six lettered locations A to F',
      allowReuse: false,
      optionSetId: 'os-map-15',
      items: [
        { interactionId: 'i15', label: 'Visitor Centre', hotspot: { x: 24, y: 38 } },
        { interactionId: 'i16', label: 'Bird Hide', hotspot: { x: 68, y: 22 } },
        { interactionId: 'i17', label: 'Picnic Shelter', hotspot: { x: 52, y: 74 } },
      ],
      interactionIds: ['i15', 'i16', 'i17'],
    },
    'g2-matching': {
      taskGroupId: 'g2-matching',
      partId: 'part-2',
      taskType: 'matching',
      instructions: 'What responsibility does each volunteer team have? Choose THREE answers from the box.',
      layout: 'drag-bank',
      allowReuse: false,
      optionSetId: 'os-match-18',
      optionBankTitle: 'Responsibilities',
      items: [
        { interactionId: 'i18', prompt: 'Green Team' },
        { interactionId: 'i19', prompt: 'River Watch' },
        { interactionId: 'i20', prompt: 'Heritage Guides' },
      ],
      interactionIds: ['i18', 'i19', 'i20'],
    },

    // ── PART 3 (Q21-30) ──
    'g3-flow-text': {
      taskGroupId: 'g3-flow-text',
      partId: 'part-3',
      taskType: 'flowchart-completion-text',
      instructions: 'Complete the flow-chart below. Write NO MORE THAN TWO WORDS for each answer.',
      wordLimitRule: 'two-words-only',
      flowchartTitle: 'Fieldwork Preparation Stages',
      steps: [
        { stepId: 's1', isContextOnly: true, template: 'Select coastal town and confirm ethics approval' },
        { stepId: 's2', isContextOnly: false, template: 'Collect baseline readings using {{i21}}' },
        { stepId: 's3', isContextOnly: false, template: 'Upload daily observations to the {{i22}}' },
      ],
      interactionIds: ['i21', 'i22'],
    },
    'g3-flow-list': {
      taskGroupId: 'g3-flow-list',
      partId: 'part-3',
      taskType: 'flowchart-completion-list',
      instructions: 'Complete the flow-chart below. Choose THREE answers from the box and write the correct letter, A-F.',
      flowchartTitle: 'Data Analysis Workflow',
      optionSetId: 'os-flow-23',
      allowReuse: false,
      steps: [
        { stepId: 'fl1', isContextOnly: false, template: 'First, {{i23}} before running statistics.' },
        { stepId: 'fl2', isContextOnly: false, template: 'Next, {{i24}} to spot seasonal anomalies.' },
        { stepId: 'fl3', isContextOnly: false, template: 'Finally, {{i25}} for the seminar presentation.' },
      ],
      interactionIds: ['i23', 'i24', 'i25'],
    },
    'g3-sum-list': {
      taskGroupId: 'g3-sum-list',
      partId: 'part-3',
      taskType: 'summary-completion-list',
      instructions: 'Complete the summary using the list of words, A-F, below.',
      summaryTitle: 'Tutor Discussion on Coastal Survey',
      optionSetId: 'os-sum-26',
      allowReuse: false,
      paragraphs: [
        'Both students initially worried that {{i26}} would distort their findings. After reviewing the shoreline data, they concluded that {{i27}} was the dominant factor and revised their draft following {{i28}}.',
      ],
      interactionIds: ['i26', 'i27', 'i28'],
    },
    'g3-sent': {
      taskGroupId: 'g3-sent',
      partId: 'part-3',
      taskType: 'sentence-completion',
      instructions: 'Complete the sentences below. Write ONE WORD AND/OR A NUMBER for each answer.',
      wordLimitRule: 'one-word-and-or-number',
      items: [
        { interactionId: 'i29', template: 'The final dissertation draft must be submitted by {{i29}}.' },
        { interactionId: 'i30', template: 'Each student will present for {{i30}} minutes during the viva.' },
      ],
      interactionIds: ['i29', 'i30'],
    },

    // ── PART 4 (Q31-40) ──
    'g4-note': {
      taskGroupId: 'g4-note',
      partId: 'part-4',
      taskType: 'note-completion',
      instructions: 'Complete the notes below. Write ONE WORD ONLY for each answer.',
      wordLimitRule: 'one-word-only',
      notesTitle: 'Urban Microclimates',
      blocks: [
        { blockId: 'b1', kind: 'heading', indent: 0, template: 'Causes of Heat Islands' },
        { blockId: 'b2', kind: 'bullet', indent: 1, template: 'Dark {{i31}} absorbs solar radiation during peak afternoon hours.' },
        { blockId: 'b3', kind: 'bullet', indent: 1, template: 'Tall towers restrict natural {{i32}} along narrow corridors.' },
        { blockId: 'b4', kind: 'subheading', indent: 0, template: 'Mitigation Strategies' },
        { blockId: 'b5', kind: 'bullet', indent: 1, template: 'Planting street {{i33}} lowers pavement surface temperatures.' },
        { blockId: 'b6', kind: 'bullet', indent: 1, template: 'Reflective {{i34}} coatings reduce building cooling loads.' },
        { blockId: 'b7', kind: 'bullet', indent: 2, template: 'Permeable {{i35}} retains rainwater for evaporative cooling.' },
        { blockId: 'b8', kind: 'bullet', indent: 1, template: 'City planners now map heat zones with {{i36}} sensors.' },
      ],
      interactionIds: ['i31', 'i32', 'i33', 'i34', 'i35', 'i36'],
    },
    'g4-sum-text': {
      taskGroupId: 'g4-sum-text',
      partId: 'part-4',
      taskType: 'summary-completion-text',
      instructions: 'Complete the summary below. Write NO MORE THAN TWO WORDS AND/OR A NUMBER for each answer.',
      wordLimitRule: 'two-words-and-or-number',
      summaryTitle: 'Cool Roof Trial Results',
      paragraphs: [
        'In a pilot across {{i37}} commercial rooftops, white membranes lowered peak indoor temperatures by {{i38}} degrees. Maintenance teams inspected the {{i39}} twice a year and recommended expanding the scheme to public {{i40}}.',
      ],
      interactionIds: ['i37', 'i38', 'i39', 'i40'],
    },
  };

  const interactions: Record<string, ListeningV2Interaction> = {
    i1: { interactionId: 'i1', taskGroupId: 'g1-form', partId: 'part-1', scoringRule: { acceptedAnswers: ['Harrison'] } },
    i2: { interactionId: 'i2', taskGroupId: 'g1-form', partId: 'part-1', scoringRule: { acceptedAnswers: ['48'] } },
    i3: { interactionId: 'i3', taskGroupId: 'g1-form', partId: 'part-1', scoringRule: { acceptedAnswers: ['October', 'Oct'] } },
    i4: { interactionId: 'i4', taskGroupId: 'g1-form', partId: 'part-1', scoringRule: { acceptedAnswers: ['1,500', '1500'] } },
    i5: { interactionId: 'i5', taskGroupId: 'g1-table', partId: 'part-1', scoringRule: { acceptedAnswers: ['Swimming'] } },
    i6: { interactionId: 'i6', taskGroupId: 'g1-table', partId: 'part-1', scoringRule: { acceptedAnswers: ['18'] } },
    i7: { interactionId: 'i7', taskGroupId: 'g1-table', partId: 'part-1', scoringRule: { acceptedAnswers: ['2', 'second'] } },
    i8: { interactionId: 'i8', taskGroupId: 'g1-short', partId: 'part-1', scoringRule: { acceptedAnswers: ['(the) library', 'south yard'] } },
    'i9-10': {
      interactionId: 'i9-10',
      taskGroupId: 'g1-short',
      partId: 'part-1',
      scoringRule: {
        acceptedAnswers: [],
        acceptedAnswerGroups: [
          ['photo ID', 'passport'],
          ['water bottle', 'bottle'],
        ],
      },
    },

    i11: { interactionId: 'i11', taskGroupId: 'g2-mc', partId: 'part-2', optionSetId: 'os-mc-11', scoringRule: { acceptedAnswers: ['B'] } },
    i12: { interactionId: 'i12', taskGroupId: 'g2-mc', partId: 'part-2', optionSetId: 'os-mc-12', scoringRule: { acceptedAnswers: ['C'] } },
    'i13-14': { interactionId: 'i13-14', taskGroupId: 'g2-ms', partId: 'part-2', optionSetId: 'os-ms-13', scoringRule: { acceptedAnswers: ['B', 'D'] } },
    i15: { interactionId: 'i15', taskGroupId: 'g2-visual', partId: 'part-2', optionSetId: 'os-map-15', scoringRule: { acceptedAnswers: ['A'] } },
    i16: { interactionId: 'i16', taskGroupId: 'g2-visual', partId: 'part-2', optionSetId: 'os-map-15', scoringRule: { acceptedAnswers: ['D'] } },
    i17: { interactionId: 'i17', taskGroupId: 'g2-visual', partId: 'part-2', optionSetId: 'os-map-15', scoringRule: { acceptedAnswers: ['E'] } },
    i18: { interactionId: 'i18', taskGroupId: 'g2-matching', partId: 'part-2', optionSetId: 'os-match-18', scoringRule: { acceptedAnswers: ['A'] } },
    i19: { interactionId: 'i19', taskGroupId: 'g2-matching', partId: 'part-2', optionSetId: 'os-match-18', scoringRule: { acceptedAnswers: ['D'] } },
    i20: { interactionId: 'i20', taskGroupId: 'g2-matching', partId: 'part-2', optionSetId: 'os-match-18', scoringRule: { acceptedAnswers: ['C'] } },

    i21: { interactionId: 'i21', taskGroupId: 'g3-flow-text', partId: 'part-3', scoringRule: { acceptedAnswers: ['digital sensors'] } },
    i22: { interactionId: 'i22', taskGroupId: 'g3-flow-text', partId: 'part-3', scoringRule: { acceptedAnswers: ['shared database'] } },
    i23: { interactionId: 'i23', taskGroupId: 'g3-flow-list', partId: 'part-3', optionSetId: 'os-flow-23', scoringRule: { acceptedAnswers: ['A'] } },
    i24: { interactionId: 'i24', taskGroupId: 'g3-flow-list', partId: 'part-3', optionSetId: 'os-flow-23', scoringRule: { acceptedAnswers: ['B'] } },
    i25: { interactionId: 'i25', taskGroupId: 'g3-flow-list', partId: 'part-3', optionSetId: 'os-flow-23', scoringRule: { acceptedAnswers: ['D'] } },
    i26: { interactionId: 'i26', taskGroupId: 'g3-sum-list', partId: 'part-3', optionSetId: 'os-sum-26', scoringRule: { acceptedAnswers: ['B'] } },
    i27: { interactionId: 'i27', taskGroupId: 'g3-sum-list', partId: 'part-3', optionSetId: 'os-sum-26', scoringRule: { acceptedAnswers: ['C'] } },
    i28: { interactionId: 'i28', taskGroupId: 'g3-sum-list', partId: 'part-3', optionSetId: 'os-sum-26', scoringRule: { acceptedAnswers: ['F'] } },
    i29: { interactionId: 'i29', taskGroupId: 'g3-sent', partId: 'part-3', scoringRule: { acceptedAnswers: ['Friday'] } },
    i30: { interactionId: 'i30', taskGroupId: 'g3-sent', partId: 'part-3', scoringRule: { acceptedAnswers: ['15'] } },

    i31: { interactionId: 'i31', taskGroupId: 'g4-note', partId: 'part-4', scoringRule: { acceptedAnswers: ['asphalt'] } },
    i32: { interactionId: 'i32', taskGroupId: 'g4-note', partId: 'part-4', scoringRule: { acceptedAnswers: ['airflow'] } },
    i33: { interactionId: 'i33', taskGroupId: 'g4-note', partId: 'part-4', scoringRule: { acceptedAnswers: ['trees'] } },
    i34: { interactionId: 'i34', taskGroupId: 'g4-note', partId: 'part-4', scoringRule: { acceptedAnswers: ['roof'] } },
    i35: { interactionId: 'i35', taskGroupId: 'g4-note', partId: 'part-4', scoringRule: { acceptedAnswers: ['concrete'] } },
    i36: { interactionId: 'i36', taskGroupId: 'g4-note', partId: 'part-4', scoringRule: { acceptedAnswers: ['thermal'] } },
    i37: { interactionId: 'i37', taskGroupId: 'g4-sum-text', partId: 'part-4', scoringRule: { acceptedAnswers: ['1,200', '1200'] } },
    i38: { interactionId: 'i38', taskGroupId: 'g4-sum-text', partId: 'part-4', scoringRule: { acceptedAnswers: ['3.5'] } },
    i39: { interactionId: 'i39', taskGroupId: 'g4-sum-text', partId: 'part-4', scoringRule: { acceptedAnswers: ['drainage'] } },
    i40: { interactionId: 'i40', taskGroupId: 'g4-sum-text', partId: 'part-4', scoringRule: { acceptedAnswers: ['(the) hospitals', 'schools'] } },
  };

  return {
    documentId: 'lisv2-canonical-40q',
    schemaVersion: LISTENING_V2_SCHEMA_VERSION,
    engine: LISTENING_V2_ENGINE,
    title: 'IELTS Listening Practice Test 1 (Canonical 13-Type Suite)',
    description: 'Full 40-question IELTS Listening test exercising all 13 canonical LisV2 task types.',
    difficulty: 'Intermediate',
    tags: ['ielts', 'listening-v2', 'canonical'],
    targetBand: '7.0',
    durationMinutes: 32,
    parts: [
      {
        partId: 'part-1',
        partNumber: 1,
        title: 'Part 1: Sports Centre Membership',
        audio: {
          audioUrl: 'https://cdn.example.com/listening-v2/part-1.mp3',
          assetId: 'asset-part-1',
          durationSeconds: 360,
          waitTimeBefore: 0,
        },
        transcript: [
          { segmentId: 't1', startSeconds: 0, speaker: 'Receptionist', text: 'Good morning, Oakwood Sports Centre.' },
        ],
        taskGroupIds: ['g1-form', 'g1-table', 'g1-short'],
      },
      {
        partId: 'part-2',
        partNumber: 2,
        title: 'Part 2: Riverside Park Tour',
        audio: {
          audioUrl: 'https://cdn.example.com/listening-v2/part-2.mp3',
          assetId: 'asset-part-2',
          durationSeconds: 420,
          waitTimeBefore: 10,
        },
        taskGroupIds: ['g2-mc', 'g2-ms', 'g2-visual', 'g2-matching'],
      },
      {
        partId: 'part-3',
        partNumber: 3,
        title: 'Part 3: Coastal Survey Seminar',
        audio: {
          audioUrl: 'https://cdn.example.com/listening-v2/part-3.mp3',
          assetId: 'asset-part-3',
          durationSeconds: 480,
          waitTimeBefore: 10,
        },
        taskGroupIds: ['g3-flow-text', 'g3-flow-list', 'g3-sum-list', 'g3-sent'],
      },
      {
        partId: 'part-4',
        partNumber: 4,
        title: 'Part 4: Urban Microclimates',
        audio: {
          audioUrl: 'https://cdn.example.com/listening-v2/part-4.mp3',
          assetId: 'asset-part-4',
          durationSeconds: 540,
          waitTimeBefore: 15,
        },
        taskGroupIds: ['g4-note', 'g4-sum-text'],
      },
    ],
    taskGroups,
    interactions,
    optionSets,
  };
}
