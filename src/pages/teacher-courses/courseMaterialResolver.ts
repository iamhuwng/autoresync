import { get, ref } from 'firebase/database';
import { database } from '../../services/firebase';
import { getTestFromFirebase } from '../../services/testStorage';
import { getMaterialUsageCount } from '../../services/materialLinkManager';
import type { CourseMaterial } from '../../types/course.types';
import type { RouteName, RouteParams } from '../../constants/routes';

type RawRecord = Record<string, any>;
export interface ResolvedCourseMaterialDetail {
  id: string;
  family:
    | 'thcs-thpt'
    | 'writing'
    | 'reading-v2'
    | 'listening-v2-part'
    | 'listening-v2-full-test'
    | 'classic-ielts-general';
  title: string;
  type?: string;
  skill?: string;
  engine?: string;
  gradeLevel?: string;
  examType?: string;
  duration?: number;
  durationMinutes?: number;
  questionCount?: number;
  sectionCount?: number;
  passageCount?: number;
  partCount?: number;
  taskCount?: number;
  description?: string;
  difficulty?: string;
  targetBand?: string;
  estimatedScore?: string;
  tags?: string[];
  attempts?: number;
  averageScore?: number;
  completion?: number;
  isComplete?: boolean;
  isPublic?: boolean;
  supportsLiveSession: boolean;
  createdAt?: number;
  createdBy?: string;
  ownerId?: string;
  usageCount: number;
  materialKind?: CourseMaterial['materialKind'];
  snapshotVersionId?: string;
}

const text = (...values: unknown[]): string | undefined => {
  const value = values.find((item) => typeof item === 'string' && item.trim());
  return typeof value === 'string' ? value.trim() : undefined;
};
const numberValue = (...values: unknown[]): number | undefined => {
  const value = values.find((item) => typeof item === 'number' && Number.isFinite(item));
  return typeof value === 'number' ? value : undefined;
};

type Hints = Pick<CourseMaterial, 'materialKind' | 'titleSnapshot' | 'snapshotVersionId'>;
const lengthOf = (value: unknown) => (Array.isArray(value) ? value.length : undefined);
function countQuestions(raw: RawRecord) {
  if (Array.isArray(raw.sections) && raw.sections.some((section) => Array.isArray(section?.questions))) {
    return raw.sections.reduce((sum, section) => sum + (lengthOf(section?.questions) ?? 0), 0);
  }
  return lengthOf(raw.questions);
}
function listeningKind(raw: RawRecord, hints: Hints) {
  return [hints.materialKind, raw.materialKind].find(
    (kind) => kind === 'listening-v2-part' || kind === 'listening-v2-full-test',
  );
}
function isListeningRecord(raw: RawRecord, hints: Hints) {
  return Boolean(
    listeningKind(raw, hints) || raw.engine === 'listening-v2' || raw.deliveryEngine === 'listening-v2',
  );
}
export function normalizeCourseMaterialRecord(
  materialId: string,
  rawTest: RawRecord | null,
  listeningMeta: RawRecord | null,
  usageCount: number,
  hints: Hints = {},
): ResolvedCourseMaterialDetail {
  const raw = rawTest || {};
  const metadata = (raw.metadata && typeof raw.metadata === 'object' ? raw.metadata : {}) as RawRecord;
  const meta = listeningMeta || {};
  const testType = text(raw.testType, raw.type);
  const skillValue = text(raw.skill, raw.skillType, metadata.subject) || '';
  const isThcs = testType === 'THCS-THPT';
  const isWriting = testType === 'IELTS' && skillValue.toLowerCase() === 'writing';
  const isReading = raw.deliveryEngine === 'reading-v2';

  const isListening = isListeningRecord(raw, hints) || isListeningRecord(meta, hints) || !!listeningMeta;
  const part = (listeningKind(meta, hints) ?? listeningKind(raw, hints)) === 'listening-v2-part';
  const family: ResolvedCourseMaterialDetail['family'] = isListening
    ? part
      ? 'listening-v2-part'
      : 'listening-v2-full-test'
    : isReading
      ? 'reading-v2'
      : isThcs
        ? 'thcs-thpt'
        : isWriting
          ? 'writing'
          : 'classic-ielts-general';
  const doc = meta.document || {};
  const duration = numberValue(
    doc.durationMinutes,
    meta.durationMinutes,
    meta.duration,
    metadata.duration,
    metadata.durationMinutes,
    raw.duration,
    raw.durationMinutes,
  );
  const tags = meta.tags ?? metadata.tags;
  const isPublic =
    typeof meta.visibility === 'string' ? meta.visibility === 'public' : (meta.isPublic ?? raw.isPublic);
  const title = isListening
    ? text(meta.title, hints.titleSnapshot, raw.title, doc.title)
    : isThcs || isWriting
      ? text(metadata.title, raw.title)
      : text(raw.title, metadata.title, hints.titleSnapshot);
  const detail: ResolvedCourseMaterialDetail = {
    id: materialId,
    family,
    title:
      title ||
      (isThcs ? 'Untitled THCS Test' : isWriting ? 'Untitled Writing Test' : 'Untitled Material'),
    type: isThcs ? 'THCS-THPT' : isWriting || isReading || isListening ? 'IELTS' : testType,
    skill: isThcs
      ? text(metadata.subject, raw.skill) || 'Mixed'
      : isReading
        ? 'Reading'
        : isListening
          ? 'Listening'
          : text(skillValue),
    engine: isReading
      ? 'Reading V2'
      : isListening
        ? family === 'listening-v2-part'
          ? 'Listening Part'
          : 'Listening V2'
        : undefined,
    gradeLevel:
      text(metadata.gradeLevel, raw.gradeLevel) ?? numberValue(metadata.gradeLevel)?.toString(),
    examType: text(metadata.examType, raw.examType),
    duration,
    durationMinutes: duration,
    questionCount: numberValue(
      doc.questionCount,
      doc.interactions ? Object.keys(doc.interactions).length : undefined,
      meta.totalQuestions,
      meta.questionCount,
      raw.questionCount,
      metadata.questionCount,
      raw.totalQuestions,
      countQuestions(raw),
    ),
    sectionCount: isThcs ? lengthOf(raw.sections) : undefined,
    passageCount: numberValue(raw.passageCount, lengthOf(raw.passages), metadata.passageCount),
    partCount: numberValue(
      lengthOf(doc.parts),
      meta.partCount,
      lengthOf(meta.parts),
      raw.partCount,
      lengthOf(raw.parts),
      part ? 1 : undefined,
    ),
    taskCount: isWriting
      ? Array.isArray(raw.tasks)
        ? raw.tasks.length
        : metadata.format === 'full-test'
          ? 2
          : 1
      : undefined,
    description: text(meta.description, metadata.description, raw.description),
    difficulty: text(meta.difficulty, raw.difficulty),
    targetBand: text(metadata.targetBand),
    estimatedScore: text(metadata.estimatedScore),
    tags: Array.isArray(tags)
      ? tags.filter((tag): tag is string => typeof tag === 'string' && !!tag.trim())
      : undefined,
    attempts: numberValue(raw.statistics?.attempts),
    averageScore: numberValue(raw.statistics?.averageScore),
    completion: numberValue(raw.completion),
    isComplete: typeof raw.isComplete === 'boolean' ? raw.isComplete : undefined,
    isPublic: typeof isPublic === 'boolean' ? isPublic : undefined,
    supportsLiveSession: family !== 'listening-v2-part',
    createdAt: numberValue(raw.createdAt, meta.createdAt),
    createdBy: text(raw.createdBy, meta.createdBy),
    ownerId: text(meta.ownerId, raw.ownerId),
    usageCount: Number.isFinite(usageCount) ? usageCount : 0,
    materialKind: isListening ? (family as CourseMaterial['materialKind']) : hints.materialKind,
    snapshotVersionId: text(hints.snapshotVersionId, meta.latestVersionId),
  };
  return detail;
}

async function optionalRecord(path: string): Promise<RawRecord | null> {
  try {
    const snapshot = await get(ref(database, path));
    const value = snapshot.exists() ? snapshot.val() : null;
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}
export async function loadResolvedCourseMaterialDetail(
  materialId: string,
  hints: Hints = {},
): Promise<{ success: boolean; data?: ResolvedCourseMaterialDetail; error?: string }> {
  if (!materialId.trim() || /[.#$\[\]\/]/.test(materialId))
    return { success: false, error: 'Invalid material ID' };
  let raw: RawRecord | null = null;
  try {
    const result = await getTestFromFirebase(materialId);
    if (result.success && result.data) raw = result.data;
  } catch {
    /* A Listening part may only have metadata. */
  }
  let meta: RawRecord | null = null;
  if (
    !raw ||
    isListeningRecord(raw, hints) ||
    !(raw.type || raw.testType || raw.deliveryEngine) ||
    raw.skill?.toLowerCase?.() === 'listening'
  ) {
    meta = await optionalRecord('listening_v2/material_metadata/' + materialId);
  }
  if (!raw && !meta) return { success: false, error: 'Material unavailable or access denied.' };
  const versionId = text(hints.snapshotVersionId, meta?.latestVersionId);
  if (versionId && (meta || isListeningRecord(raw || {}, hints)) && !/[.#$\[\]\/]/.test(versionId)) {
    const version = await optionalRecord('listening_v2/versions/' + versionId);
    if (version && (!version.testId || version.testId === materialId))
      meta = { ...meta, document: version.document ?? version };
  }
  let usageCount = 0;
  try {
    usageCount = await getMaterialUsageCount(materialId);
  } catch {
    /* Usage is advisory. */
  }
  return {
    success: true,
    data: normalizeCourseMaterialRecord(materialId, raw, meta, usageCount, hints),
  };
}
export function canEditCourseMaterial(
  detail: ResolvedCourseMaterialDetail,
  userId?: string | null,
  role?: string | null,
): boolean {
  return (
    role === 'super_admin' ||
    Boolean(userId && (userId === detail.ownerId || userId === detail.createdBy))
  );
}

export function resolveCourseMaterialEditTarget(detail: ResolvedCourseMaterialDetail): {
  route: RouteName;
  params?: RouteParams;
  state?: Record<string, unknown>;
} {
  if (detail.family === 'listening-v2-part')
    return { route: 'TEACHER_LISTENING_V2_REVISE', params: { testId: detail.id } };
  return { route: 'TEACHER_MATERIALS', state: { editMaterialId: detail.id, editSource: 'material-profile' } };
}
