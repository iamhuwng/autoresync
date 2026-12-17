import { get, ref, remove, set } from 'firebase/database';
import { database } from './firebase';
import { withRestoreGuard } from './restoreGuard';
import { isPermissionDeniedError } from '../utils/rtdbAccessLost';

export const TEACHER_STUDENT_NOTE_MAX_LENGTH = 1000;

export interface TeacherStudentNote {
    readonly text: string;
    readonly updatedAtMs: number;
    readonly updatedBy: string;
}

export interface SaveClassStudentNoteParams {
    readonly teacherId: string;
    readonly classId: string;
    readonly studentId: string;
    readonly text: string;
}

function normalizeNoteEntry(raw: unknown): TeacherStudentNote | null {
    if (!raw || typeof raw !== 'object') return null;
    const rec = raw as Record<string, unknown>;
    if (typeof rec.text !== 'string') return null;
    const trimmed = rec.text.trim();
    if (!trimmed) return null;
    const updatedAtMs =
        typeof rec.updatedAtMs === 'number' && Number.isFinite(rec.updatedAtMs)
            ? rec.updatedAtMs
            : 0;
    const updatedBy = typeof rec.updatedBy === 'string' ? rec.updatedBy : '';
    return {
        text: trimmed.slice(0, TEACHER_STUDENT_NOTE_MAX_LENGTH),
        updatedAtMs,
        updatedBy,
    };
}

/**
 * Fetch all strictly teacher-private notes for students in a class.
 * Stored under `teacher_student_notes/{teacherId}/{classId}/{studentId}`.
 */
export async function getClassStudentNotes(
    teacherId: string,
    classId: string,
): Promise<Record<string, TeacherStudentNote>> {
    const cleanTeacherId = teacherId.trim();
    const cleanClassId = classId.trim();
    if (!cleanTeacherId || !cleanClassId) return {};

    try {
        const notesRef = ref(database, `teacher_student_notes/${cleanTeacherId}/${cleanClassId}`);
        const snapshot = await get(notesRef);
        if (!snapshot.exists()) return {};

        const raw = snapshot.val() as Record<string, unknown> | null;
        if (!raw || typeof raw !== 'object') return {};

        const parsed: Record<string, TeacherStudentNote> = {};
        for (const [studentId, value] of Object.entries(raw)) {
            const note = normalizeNoteEntry(value);
            if (note) {
                parsed[studentId] = note;
            }
        }
        return parsed;
    } catch (error) {
        if (!isPermissionDeniedError(error)) {
            console.warn('[teacherStudentNotes] Failed to load class student notes:', error);
        }
        return {};
    }
}

const writeClassStudentNoteGuarded = withRestoreGuard<TeacherStudentNote | null>(
    'TeacherStudentNotes',
    null,
)(async (params: SaveClassStudentNoteParams): Promise<TeacherStudentNote | null> => {
    const teacherId = params.teacherId.trim();
    const classId = params.classId.trim();
    const studentId = params.studentId.trim();
    if (!teacherId || !classId || !studentId) {
        throw new Error('Missing teacherId, classId, or studentId for private student note');
    }

    const noteRef = ref(database, `teacher_student_notes/${teacherId}/${classId}/${studentId}`);
    const trimmed = params.text.trim();

    if (!trimmed) {
        await remove(noteRef);
        return null;
    }

    const clamped = trimmed.slice(0, TEACHER_STUDENT_NOTE_MAX_LENGTH);
    const payload: TeacherStudentNote = {
        text: clamped,
        updatedAtMs: Date.now(),
        updatedBy: teacherId,
    };
    await set(noteRef, payload);
    return payload;
});

/**
 * Save or clear a strictly teacher-private note for a student in a class.
 * Empty/whitespace-only text deletes the node and returns `null`.
 */
export async function saveClassStudentNote(
    params: SaveClassStudentNoteParams,
): Promise<TeacherStudentNote | null> {
    return writeClassStudentNoteGuarded(params);
}
