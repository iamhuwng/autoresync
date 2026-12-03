import { equalTo, get, orderByChild, query, ref } from 'firebase/database';
import { Timestamp } from 'firebase/firestore';
import { database } from './firebase';
import { createListeningAuthoringWorkflow } from '../features/assessment/listening/authoring/listeningAuthoringWorkflow';
import type { ListeningAuthoringDocumentV1 } from '../features/assessment/listening/types/listeningAuthoring.types';
import type { ServiceResponse } from '../types/draft.types';

const LISTENING_DRAFTS_PATH = 'listening_authoring/drafts';

interface StoredListeningDraftRecord {
  readonly draftId?: string;
  readonly ownerId?: string;
  readonly state?: string;
  readonly conflictToken?: number;
  readonly createdAt?: number;
  readonly updatedAt?: number;
  readonly publishedVersionId?: string;
  readonly latestPublishedVersionId?: string;
  readonly document?: ListeningAuthoringDocumentV1;
}

export interface TeacherListeningDraftSummary {
  readonly id: string;
  readonly draftKind: 'listening';
  readonly testType: 'IELTS';
  readonly skill: 'Listening';
  readonly status: 'editing';
  readonly conflictToken: number;
  readonly questionCount: number;
  readonly answeredCount: number;
  readonly sectionCount: number;
  readonly audioReadyCount: number;
  readonly externalAudioCount: number;
  readonly isPublic: boolean;
  readonly displayMode: 'text' | 'image';
  readonly metadata: {
    readonly title: string;
    readonly description: string;
    readonly duration: number;
  };
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly cursorUpdatedAt: Timestamp;
}

const hasQuestionAnswer = (question: unknown): boolean => {
  if (!question || typeof question !== 'object') return false;
  const record = question as Record<string, unknown>;
  const { answer } = record;
  if (typeof answer === 'string' && answer.trim().length > 0) return true;
  if (typeof answer === 'number') return true;
  if (Array.isArray(answer) && answer.some((entry) => String(entry ?? '').trim().length > 0)) return true;
  if (answer && typeof answer === 'object' && !Array.isArray(answer)) {
    if (Object.values(answer as Record<string, unknown>).some((entry) => String(entry ?? '').trim().length > 0)) {
      return true;
    }
  }
  if (Array.isArray(record.acceptableAnswers)) {
    return record.acceptableAnswers.some((entry) => String(entry ?? '').trim().length > 0);
  }
  return false;
};

const hasSectionAudio = (section: unknown): boolean => {
  if (!section || typeof section !== 'object') return false;
  const record = section as Record<string, unknown>;
  const externalAudio = record.externalAudio as { assetId?: unknown } | undefined;
  return Boolean(
    (typeof externalAudio?.assetId === 'string' && externalAudio.assetId.trim().length > 0)
    || (typeof record.audioUrl === 'string' && record.audioUrl.trim().length > 0)
    || (typeof record.streamUrl === 'string' && record.streamUrl.trim().length > 0)
    || (typeof record.assetId === 'string' && record.assetId.trim().length > 0),
  );
};

const hasExternalAudio = (section: unknown): boolean => {
  if (!section || typeof section !== 'object') return false;
  const externalAudio = (section as Record<string, unknown>).externalAudio as { assetId?: unknown } | undefined;
  return typeof externalAudio?.assetId === 'string' && externalAudio.assetId.trim().length > 0;
};

const isActiveUnpublishedListeningDraft = (
  record: StoredListeningDraftRecord | null,
  userId: string,
): record is StoredListeningDraftRecord & { readonly document: ListeningAuthoringDocumentV1 } => Boolean(
  record
  && typeof record === 'object'
  && record.ownerId === userId
  && (record.state === 'active' || record.state === 'draft')
  && !record.publishedVersionId
  && !record.latestPublishedVersionId
  && record.document,
);

const toSummary = (
  key: string,
  raw: StoredListeningDraftRecord & { readonly document: ListeningAuthoringDocumentV1 },
): TeacherListeningDraftSummary => {
  const doc = raw.document;
  const questions = Array.isArray(doc.questions) ? doc.questions : [];
  const audioSections = Array.isArray(doc.audioSections) ? doc.audioSections : [];
  const updatedMs = Number(raw.updatedAt || raw.createdAt || 0);
  const createdMs = Number(raw.createdAt || updatedMs || 0);
  const safeUpdatedMs = Number.isFinite(updatedMs) && updatedMs > 0 ? updatedMs : 0;
  const safeCreatedMs = Number.isFinite(createdMs) && createdMs > 0 ? createdMs : safeUpdatedMs;

  return {
    id: raw.draftId || key,
    draftKind: 'listening',
    testType: 'IELTS',
    skill: 'Listening',
    status: 'editing',
    conflictToken: typeof raw.conflictToken === 'number' && Number.isInteger(raw.conflictToken) && raw.conflictToken > 0
      ? raw.conflictToken
      : 1,
    questionCount: questions.length,
    answeredCount: questions.filter(hasQuestionAnswer).length,
    sectionCount: audioSections.length,
    audioReadyCount: audioSections.filter(hasSectionAudio).length,
    externalAudioCount: audioSections.filter(hasExternalAudio).length,
    isPublic: Boolean(doc.isPublic),
    displayMode: doc.displayMode === 'image' ? 'image' : 'text',
    metadata: {
      title: doc.title?.trim() || 'Untitled Listening Draft',
      description: doc.metadata?.description || '',
      duration: Number(doc.duration) > 0 ? Number(doc.duration) : 40,
    },
    createdAt: new Date(safeCreatedMs),
    updatedAt: new Date(safeUpdatedMs),
    cursorUpdatedAt: Timestamp.fromMillis(safeUpdatedMs),
  };
};

export async function listTeacherListeningDrafts(
  userId: string,
): Promise<ServiceResponse<TeacherListeningDraftSummary[]>> {
  if (!userId) {
    return { success: true, data: [] };
  }

  try {
    const snapshot = await get(
      query(ref(database, LISTENING_DRAFTS_PATH), orderByChild('ownerId'), equalTo(userId)),
    );
    if (!snapshot.exists()) {
      return { success: true, data: [] };
    }

    const rawMap = snapshot.val() as Record<string, StoredListeningDraftRecord | null> | null;
    if (!rawMap || typeof rawMap !== 'object') {
      return { success: true, data: [] };
    }

    const summaries: TeacherListeningDraftSummary[] = [];
    for (const [key, record] of Object.entries(rawMap)) {
      if (isActiveUnpublishedListeningDraft(record, userId)) {
        summaries.push(toSummary(key, record));
      }
    }

    summaries.sort((left, right) => (
      right.updatedAt.getTime() - left.updatedAt.getTime()
      || (left.id < right.id ? 1 : left.id > right.id ? -1 : 0)
    ));

    return { success: true, data: summaries };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to fetch Listening drafts',
    };
  }
}

export async function discardTeacherListeningDraft(
  draftId: string,
  expectedConflictToken: number,
): Promise<ServiceResponse<void>> {
  try {
    const idempotencyKey = `lobby-discard-${draftId}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const result = await createListeningAuthoringWorkflow().discardDraft({
      draftId,
      expectedConflictToken,
      idempotencyKey,
      reasonCode: 'teacher_lobby_discard_draft',
    });

    if (result.status === 'discarded') {
      return { success: true };
    }

    if (result.status === 'conflict') {
      return {
        success: false,
        error: 'This Listening draft was updated elsewhere. Refresh Drafts and try again.',
      };
    }

    return {
      success: false,
      error: `Could not discard Listening draft (${result.status}).`,
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to discard Listening draft',
    };
  }
}
