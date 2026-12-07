import { parseTimestampMs } from '../../src/services/externalNotifications/policy';
import type { FirebaseRest } from './firebaseRest';
import { assertSafeId } from './serviceErrors';
import type { GroupEntityKind, HomeworkAuthorityRecord, StoredGroupConnection } from './storeTypes';

function asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function field(value: unknown, key: string): unknown {
    return asRecord(value)?.[key];
}

function timestamp(value: unknown): number | undefined {
    const raw = field(value, 'timestampValue') ?? field(value, 'integerValue') ?? field(value, 'stringValue') ?? value;
    const millis = typeof raw === 'string' && /^\d+$/u.test(raw) ? Number(raw) : raw;
    return parseTimestampMs(typeof millis === 'string' || typeof millis === 'number' ? millis : undefined) ?? undefined;
}

function firestoreHomework(doc: Record<string, unknown>): HomeworkAuthorityRecord {
    const schedule = asRecord(field(field(doc.scheduling, 'mapValue'), 'fields'));
    return {
        ownerTeacherId: text(field(doc.createdBy, 'stringValue')) ?? text(field(doc.teacherId, 'stringValue')),
        assignedAt: timestamp(doc.assignedAt) ?? timestamp(doc.createdAt),
        scheduledAvailableFrom: timestamp(schedule?.availableFrom) ?? timestamp(doc.availableFrom),
    };
}

function rtdbHomework(doc: Record<string, unknown>): HomeworkAuthorityRecord {
    return {
        ownerTeacherId: text(doc.createdBy) ?? text(doc.teacherId),
        assignedAt: timestamp(doc.assignedAt) ?? timestamp(doc.createdAt),
        scheduledAvailableFrom: timestamp(field(doc.scheduling, 'availableFrom')) ?? timestamp(doc.availableFrom),
    };
}

export function createAuthorityReaders(
    rest: FirebaseRest,
    getGroupConnection: (kind: GroupEntityKind, entityId: string) => Promise<StoredGroupConnection | null>,
) {
    async function readHomework(rawHomeworkId: string) {
        const id = assertSafeId(rawHomeworkId, 'homeworkId');
        const doc = await rest.readDocument('homework_assignments', id, [
            'teacherId', 'createdBy', 'assignedAt', 'createdAt', 'availableFrom', 'scheduling',
        ]);
        if (doc) return firestoreHomework(doc);

        const oldHomework = await rest.rtdbGet<Record<string, unknown>>(`homework/${id}`)
            ?? await rest.rtdbGet<Record<string, unknown>>(`thcs_homework/${id}`);
        return oldHomework ? rtdbHomework(oldHomework) : null;
    }

    return {
        readHomework,
        async readHomeworkOwner(homeworkId: string) {
            return (await readHomework(homeworkId))?.ownerTeacherId ?? null;
        },
        async readEntityOwner(kind: GroupEntityKind, rawId: string) {
            const id = assertSafeId(rawId, 'entityId');
            if (kind === 'class') {
                const doc = await rest.rtdbGet<Record<string, unknown>>(`classes/${id}`);
                if (doc) return text(doc.createdBy) ?? text(doc.teacherId) ?? null;
            } else {
                const doc = await rest.readDocument('student_groups', id, ['teacherId', 'createdBy']);
                if (doc) return text(field(doc.teacherId, 'stringValue')) ?? text(field(doc.createdBy, 'stringValue')) ?? null;
            }
            return (await getGroupConnection(kind, id))?.ownerTeacherId ?? null;
        },
        async readClassStudentIds(rawId: string) {
            const id = assertSafeId(rawId, 'classId');
            const roster = await rest.rtdbGet<Record<string, unknown>>(`classes/${id}/students`);
            return [...new Set(Object.entries(roster ?? {}).flatMap(([key, record]) => {
                const student = asRecord(record);
                if (!student || (student.status !== undefined && student.status !== 'active')) return [];
                return [assertSafeId(text(student.uid) ?? key, 'studentId')];
            }))];
        },
        async readSavedGroupStudentIds(rawId: string) {
            const id = assertSafeId(rawId, 'groupId');
            const doc = await rest.readDocument('student_groups', id, ['studentIds']);
            if (!doc) return null;
            const values = field(field(doc.studentIds, 'arrayValue'), 'values');
            return Array.isArray(values) ? values.map(value => assertSafeId(field(value, 'stringValue'), 'studentId')) : [];
        },
        async readStudentUserInfo(rawStudentId: string) {
            const id = assertSafeId(rawStudentId, 'studentId');
            const [user, verifiedEmailRecord] = await Promise.all([
                rest.rtdbGet<Record<string, unknown>>(`users/${id}`),
                rest.rtdbGet<unknown>(`external_notifications/verified_emails/${id}`),
            ]);
            const displayName = text(user?.displayName) ?? text(user?.name);
            let verifiedEmail = text(verifiedEmailRecord) ?? text(field(verifiedEmailRecord, 'email'));
            if (!verifiedEmail) {
                const authUser = await rest.lookupAuthUser(id);
                if (authUser?.emailVerified === true) verifiedEmail = text(authUser.email);
            }
            return displayName || verifiedEmail ? { displayName, verifiedEmail } : null;
        },
    };
}
