import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const READING_V2_ENGINE = 'reading-v2';
const READING_V2_SCHEMA_VERSION = 1;
const GOVERNANCE_STATES = new Set(['draft', 'published', 'archived', 'retired', 'removed']);
const OPTION_SET_SHAPES = new Set(['single-choice', 'multi-select', 'matching']);
const VALID_RESPONSE_SHAPES = new Set(['free-text', 'single-choice', 'multi-select', 'binary-judgement', 'matching', 'structured-entry']);
const VALID_STIMULUS_CONTENT_KINDS = new Set(['passage-content', 'table-content', 'flowchart-content', 'diagram-content', 'media-content']);

const FORBIDDEN_STUDENT_TOKENS = [
  'acceptableAnswers', 'scoringRule', 'answerKeys', 'answerKeyText',
  'authorDiagnostics', 'autoImportDiagnostics', 'autoImportGroupQuality',
  'importSourceArtifact', 'rawTextOriginal', 'sourceRawText', 'rawSource',
  'sourceLedger', 'topologyMarker', 'questionTranscript', 'geminiOutput',
  'groqOutput', 'providerOutput', 'importEvidence', 'importEvidenceRefs',
  'parsedAnswerValues', 'rawAnswerText', 'teacherAnswerKey',
  'hiddenProvenance', 'teacherOnlyReview', 'splitSourceCells',
];

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const toArray = (value) => (Array.isArray(value) ? value : isRecord(value) ? Object.values(value) : []);

const validateProjectionContent = (content, errors) => {
  if (!isRecord(content)) {
    errors.push('missing content object');
    return;
  }
  const sections = toArray(content.sections);
  const stimuli = toArray(content.stimuli);
  const taskGroups = toArray(content.taskGroups);
  const optionSets = toArray(content.optionSets);

  if (sections.length === 0) errors.push('content.sections is empty');
  if (stimuli.length === 0) errors.push('content.stimuli is empty');
  if (taskGroups.length === 0) errors.push('content.taskGroups is empty');

  const stimulusIds = new Set(stimuli.map((s) => s?.stimulusId).filter(Boolean));
  const taskGroupIds = new Set(taskGroups.map((g) => g?.taskGroupId).filter(Boolean));
  const optionSetIds = new Set(optionSets.map((o) => o?.optionSetId).filter(Boolean));

  for (const stimulus of stimuli) {
    if (!isRecord(stimulus) || typeof stimulus.stimulusId !== 'string' || !stimulus.stimulusId) {
      errors.push('stimulus is missing stimulusId');
    }
    if (!isRecord(stimulus?.content) || !VALID_STIMULUS_CONTENT_KINDS.has(stimulus.content.kind)) {
      errors.push('stimulus has invalid content.kind');
    }
  }

  for (const section of sections) {
    if (!isRecord(section) || typeof section.sectionId !== 'string' || !section.sectionId) {
      errors.push('section is missing sectionId');
    }
    const sectionStimIds = toArray(section?.stimulusIds);
    const sectionGroupIds = toArray(section?.taskGroupIds);
    if (sectionStimIds.length === 0) errors.push('section has empty stimulusIds');
    if (sectionGroupIds.length === 0) errors.push('section has empty taskGroupIds');
    for (const stimId of sectionStimIds) {
      if (!stimulusIds.has(stimId)) errors.push('section references missing stimulus');
    }
    for (const tgId of sectionGroupIds) {
      if (!taskGroupIds.has(tgId)) errors.push('section references missing taskGroup');
    }
  }

  for (const group of taskGroups) {
    if (!isRecord(group) || typeof group.taskGroupId !== 'string' || !group.taskGroupId) {
      errors.push('taskGroup is missing taskGroupId');
    }
    const interactions = toArray(group?.interactions);
    if (interactions.length === 0) errors.push('taskGroup has no interactions');
    for (const interaction of interactions) {
      if (typeof interaction?.interactionId !== 'string' || !interaction.interactionId) {
        errors.push('taskGroup has interaction without interactionId');
      }
      if (typeof interaction?.displayNumber !== 'number' || !Number.isFinite(interaction.displayNumber)) {
        errors.push('interaction has invalid displayNumber');
      }
      const shape = interaction?.responseShape;
      if (!isRecord(shape) || !VALID_RESPONSE_SHAPES.has(shape.kind)) {
        errors.push('interaction has missing or invalid responseShape');
      } else if (OPTION_SET_SHAPES.has(shape.kind) && !optionSetIds.has(shape.optionSetId)) {
        errors.push('interaction references missing optionSet');
      }
    }
  }
};

const validateProjectionEntry = (entry, expectedKind, sanitize, requireAssignmentManifest = false) => {
  const errors = [];
  if (!isRecord(entry)) return ['entry is not an object'];
  if (entry.deliveryEngine !== READING_V2_ENGINE) errors.push('invalid deliveryEngine');
  if (entry.plane !== 'projection') errors.push('invalid plane');
  if (entry.schemaVersion !== READING_V2_SCHEMA_VERSION) errors.push('invalid schemaVersion');
  if (typeof entry.projectionId !== 'string' || !entry.projectionId.trim()) errors.push('missing projectionId');
  if (typeof entry.sourceSnapshotVersionId !== 'string' || !entry.sourceSnapshotVersionId.trim()) {
    errors.push('missing sourceSnapshotVersionId');
  }
  if (entry.projectionKind !== expectedKind) {
    errors.push(`invalid projectionKind: expected ${expectedKind}`);
  }
  if (requireAssignmentManifest && !isRecord(entry.assignmentManifest)) {
    errors.push('missing assignmentManifest');
  }
  if (sanitize) {
    const serialized = JSON.stringify(entry);
    const leaked = FORBIDDEN_STUDENT_TOKENS.find((token) => serialized.includes(token));
    if (leaked) errors.push(`leaks forbidden student/session field: ${leaked}`);
  }
  validateProjectionContent(entry.content, errors);
  return errors;
};

const validateCompositionEntry = (entry) => {
  const errors = [];
  if (!isRecord(entry)) return ['entry is not an object'];
  if (entry.deliveryEngine !== READING_V2_ENGINE) errors.push('invalid deliveryEngine');
  if (entry.plane !== 'packaging') errors.push('invalid plane');
  if (entry.schemaVersion !== READING_V2_SCHEMA_VERSION) errors.push('invalid schemaVersion');
  if (typeof entry.compositionId !== 'string' || !entry.compositionId) errors.push('missing compositionId');
  if (typeof entry.testMaterialId !== 'string' || !entry.testMaterialId) errors.push('missing testMaterialId');
  if (typeof entry.ownerId !== 'string' || !entry.ownerId) errors.push('missing ownerId');
  const refs = toArray(entry.passageRefs);
  if (refs.length === 0) errors.push('passageRefs is empty');
  for (const ref of refs) {
    if (!isRecord(ref) || !ref.passageMaterialId || !ref.snapshotVersionId || typeof ref.order !== 'number') {
      errors.push('invalid passageRef entry');
    }
  }
  return errors;
};

const validateMetadataEntry = (entry) => {
  const errors = [];
  if (!isRecord(entry)) return ['entry is not an object'];
  if (entry.deliveryEngine !== READING_V2_ENGINE) errors.push('invalid deliveryEngine');
  if (typeof entry.materialId !== 'string' || !entry.materialId) errors.push('missing materialId');
  if (typeof entry.ownerId !== 'string' || !entry.ownerId) errors.push('missing ownerId');
  if (!GOVERNANCE_STATES.has(entry.state)) errors.push('invalid state');
  if (entry.state === 'published' && (typeof entry.publishedSnapshotVersionId !== 'string' || !entry.publishedSnapshotVersionId)) {
    errors.push('published metadata missing publishedSnapshotVersionId');
  }
  return errors;
};

const validateBucket = (bucket, bucketPath, validator, results) => {
  if (bucket === undefined || bucket === null) return;
  if (!isRecord(bucket)) {
    results.checked += 1;
    results.failed += 1;
    results.failures.push({ path: bucketPath, errors: ['bucket is not an object'] });
    return;
  }
  for (const [key, value] of Object.entries(bucket)) {
    const errors = validator(value);
    results.checked += 1;
    if (errors.length === 0) {
      results.passed += 1;
    } else {
      results.failed += 1;
      results.failures.push({ path: `${bucketPath}/${key}`, errors });
    }
  }
};

export const verifyReadingV2SpareCorpusData = (rootData) => {
  const hasReadingV2Root = isRecord(rootData) && (
    isRecord(rootData.reading_v2)
    || 'projections' in rootData
    || 'full_test_compositions' in rootData
    || 'material_metadata' in rootData
  );
  const readingV2 = isRecord(rootData) && isRecord(rootData.reading_v2) ? rootData.reading_v2 : rootData;
  const results = { checked: 0, passed: 0, failed: 0, failures: [] };
  if (!hasReadingV2Root || !isRecord(readingV2)) {
    return { ...results, failed: 1, failures: [{ path: 'reading_v2', errors: ['missing reading_v2 root or recognized buckets'] }] };
  }

  if (readingV2.projections !== undefined && readingV2.projections !== null && !isRecord(readingV2.projections)) {
    results.checked += 1;
    results.failed += 1;
    results.failures.push({ path: 'reading_v2/projections', errors: ['projections root is not an object'] });
  }
  const projections = isRecord(readingV2.projections) ? readingV2.projections : {};
  validateBucket(projections.student_safe_tests, 'reading_v2/projections/student_safe_tests', (e) => validateProjectionEntry(e, 'student-safe', true), results);
  validateBucket(projections.session_test_payloads, 'reading_v2/projections/session_test_payloads', (e) => validateProjectionEntry(e, 'session-safe', true), results);
  validateBucket(projections.preview, 'reading_v2/projections/preview', (e) => validateProjectionEntry(e, 'preview', true), results);
  validateBucket(projections.assignment_payloads, 'reading_v2/projections/assignment_payloads', (e) => validateProjectionEntry(e, 'student-safe', true, true), results);
  validateBucket(projections.review, 'reading_v2/projections/review', (e) => validateProjectionEntry(e, 'review', false), results);
  validateBucket(readingV2.full_test_compositions, 'reading_v2/full_test_compositions', validateCompositionEntry, results);
  validateBucket(readingV2.material_metadata, 'reading_v2/material_metadata', validateMetadataEntry, results);
  if (results.checked === 0 && results.failed === 0) {
    return { ...results, failed: 1, failures: [{ path: 'reading_v2', errors: ['no Reading V2 records found to verify'] }] };
  }
  return results;
};

export const verifyReadingV2SpareCorpusFile = (filePath) => {
  const raw = readFileSync(resolve(filePath), 'utf8');
  return verifyReadingV2SpareCorpusData(JSON.parse(raw));
};

const isDirectCliExecution = () => {
  const invokedPath = process.argv[1];
  return Boolean(invokedPath && resolve(invokedPath) === resolve(fileURLToPath(import.meta.url)));
};

if (isDirectCliExecution()) {
  const targetPath = process.argv[2];
  if (!targetPath) {
    console.error('Usage: node scripts/verify-reading-v2-spare-corpus.mjs <path-to-spare-rtdb-export.json>');
    process.exit(2);
  }
  const report = verifyReadingV2SpareCorpusFile(targetPath);
  console.log(`Reading V2 Spare Corpus Verification: checked=${report.checked} passed=${report.passed} failed=${report.failed}`);
  for (const failure of report.failures) {
    console.error(`  FAIL ${failure.path}: ${failure.errors.join('; ')}`);
  }
  process.exitCode = report.failed > 0 ? 1 : 0;
}
