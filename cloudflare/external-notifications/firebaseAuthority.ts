import { parseTimestampMs } from '../../src/services/externalNotifications/policy';
import type { FirebaseRest } from './firebaseRest';
import { assertSafeId } from './serviceErrors';
import type {
    GroupEntityKind,
    HomeworkAuthorityRecord,
    HomeworkAuthorityTarget,
    StudentEnrolledTeacherInfo,
} from './storeTypes';

function asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function isActiveClassStatus(status: unknown): boolean {
    return status === undefined || status === null || status === 'active';
}

function field(value: unknown, key: string): unknown {
    return asRecord(value)?.[key];
}

function safeId(value: unknown): string | undefined {
    const raw = text(value);
    if (!raw) return undefined;
    try {
        return assertSafeId(raw, 'id');
    } catch {
        return undefined;
    }
}

function uniqueSafeIds(values: readonly unknown[]): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of values) {
        const id = safeId(item);
        if (id && !seen.has(id)) {
            seen.add(id);
            out.push(id);
        }
    }
    return out;
}

function firestoreTarget(rawTarget: unknown): HomeworkAuthorityTarget | undefined {
    const fields = asRecord(field(field(rawTarget, 'mapValue'), 'fields'));
    if (!fields) return undefined;
    const type = text(field(fields.type, 'stringValue'));
    if (type === 'class') {
        const classId = safeId(field(fields.classId, 'stringValue'));
        return classId ? { type: 'class', classId } : undefined;
    }
    if (type === 'students' || type === 'group') {
        const arrayValues = field(field(fields.studentIds, 'arrayValue'), 'values');
        if (!Array.isArray(arrayValues)) return undefined;
        const studentIds = uniqueSafeIds(arrayValues.map(item => field(item, 'stringValue')));
        if (type === 'group') {
            const groupId = safeId(field(fields.groupId, 'stringValue'));
            return { type: 'group', ...(groupId ? { groupId } : {}), studentIds };
        }
        return { type: 'students', studentIds };
    }
    return undefined;
}

function rtdbTarget(doc: Record<string, unknown>): HomeworkAuthorityTarget | undefined {
    const nested = asRecord(doc.target);
    const type = text(nested?.type);
    if (type === 'class') {
        const classId = safeId(nested?.classId);
        return classId ? { type: 'class', classId } : undefined;
    }
    if ((type === 'students' || type === 'group') && Array.isArray(nested?.studentIds)) {
        const studentIds = uniqueSafeIds(nested.studentIds);
        if (type === 'group') {
            const groupId = safeId(nested?.groupId);
            return { type: 'group', ...(groupId ? { groupId } : {}), studentIds };
        }
        return { type: 'students', studentIds };
    }
    const legacyClassId = safeId(doc.classId);
    if (legacyClassId) return { type: 'class', classId: legacyClassId };
    if (Array.isArray(doc.studentIds)) return { type: 'students', studentIds: uniqueSafeIds(doc.studentIds) };
    return undefined;
}

function timestamp(value: unknown): number | undefined {
    const raw = field(value, 'timestampValue') ?? field(value, 'integerValue') ?? field(value, 'stringValue') ?? value;
    const millis = typeof raw === 'string' && /^\d+$/u.test(raw) ? Number(raw) : raw;
    return parseTimestampMs(typeof millis === 'string' || typeof millis === 'number' ? millis : undefined) ?? undefined;
}

function firestoreHomework(doc: Record<string, unknown>): HomeworkAuthorityRecord {
    const schedule = asRecord(field(field(doc.scheduling, 'mapValue'), 'fields'));
    const target = firestoreTarget(doc.target);
    const assignmentKind = text(field(doc.assignmentKind, 'stringValue'));
    const materialType = text(field(doc.materialType, 'stringValue'));
    const isBookHomework = assignmentKind === 'book_homework_compatibility' || materialType === 'book';
    const dueAt =
        timestamp(schedule?.dueDate) ??
        timestamp(schedule?.finalDueAt) ??
        timestamp(doc.dueDate) ??
        timestamp(doc.finalDueAt);
    return {
        ownerTeacherId: text(field(doc.createdBy, 'stringValue')) ?? text(field(doc.teacherId, 'stringValue')),
        assignedAt: timestamp(doc.assignedAt) ?? timestamp(doc.createdAt),
        scheduledAvailableFrom: timestamp(schedule?.availableFrom) ?? timestamp(doc.availableFrom),
        dueAt: dueAt ?? null,
        ...(target ? { target } : {}),
        ...(isBookHomework ? { isBookHomework: true } : {}),
    };
}

function rtdbHomework(doc: Record<string, unknown>): HomeworkAuthorityRecord {
    const target = rtdbTarget(doc);
    const dueAt =
        timestamp(field(doc.scheduling, 'dueDate')) ??
        timestamp(field(doc.scheduling, 'finalDueAt')) ??
        timestamp(doc.dueDate) ??
        timestamp(doc.finalDueAt);
    return {
        ownerTeacherId: text(doc.createdBy) ?? text(doc.teacherId),
        assignedAt: timestamp(doc.assignedAt) ?? timestamp(doc.createdAt),
        scheduledAvailableFrom: timestamp(field(doc.scheduling, 'availableFrom')) ?? timestamp(doc.availableFrom),
        dueAt: dueAt ?? null,
        ...(target ? { target } : {}),
    };
}

export function createAuthorityReaders(rest: FirebaseRest) {
    async function readHomework(rawHomeworkId: string) {
        const id = assertSafeId(rawHomeworkId, 'homeworkId');
        const doc = await rest.readDocument('homework_assignments', id, [
            'teacherId', 'createdBy', 'assignedAt', 'createdAt', 'availableFrom', 'dueDate', 'finalDueAt', 'scheduling', 'target',
            'assignmentKind', 'materialType',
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
                if (doc) {
                    if (!isActiveClassStatus(doc.status)) return null;
                    return text(doc.createdBy) ?? text(doc.teacherId) ?? null;
                }
            } else {
                const doc = await rest.readDocument('student_groups', id, ['teacherId', 'createdBy']);
                if (doc) return text(field(doc.teacherId, 'stringValue')) ?? text(field(doc.createdBy, 'stringValue')) ?? null;
            }
            return null;
        },
        async readClassStudentIds(rawId: string) {
            const id = assertSafeId(rawId, 'classId');
            const [status, roster] = await Promise.all([
                rest.rtdbGet<unknown>(`classes/${id}/status`),
                rest.rtdbGet<Record<string, unknown>>(`classes/${id}/students`),
            ]);
            if (!isActiveClassStatus(status)) return [];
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
        async readTeacherStudentIds(rawTeacherId: string) {
            const teacherId = assertSafeId(rawTeacherId, 'teacherId');
            const classes = await rest.rtdbQueryByChild<Record<string, unknown>>('classes', 'createdBy', teacherId);
            const studentIds = new Set<string>();
            for (const classRecord of Object.values(classes ?? {})) {
                const cls = asRecord(classRecord);
                if (!cls || !isActiveClassStatus(cls.status)) continue;
                const owner = text(cls.createdBy) ?? text(cls.teacherId);
                if (owner !== teacherId) continue;
                const roster = asRecord(cls.students);
                for (const [key, entry] of Object.entries(roster ?? {})) {
                    const student = asRecord(entry);
                    if (!student || (student.status !== undefined && student.status !== 'active')) continue;
                    const id = safeId(text(student.uid) ?? key);
                    if (id) studentIds.add(id);
                }
            }
            return [...studentIds];
        },
        async readStudentTeachers(rawStudentId: string): Promise<readonly StudentEnrolledTeacherInfo[]> {
            const studentId = assertSafeId(rawStudentId, 'studentId');
            const memberships = await rest.rtdbGet<Record<string, unknown>>(`student_classes/${studentId}`);
            if (!memberships) return [];
            const activeClassIds = Object.entries(memberships).flatMap(([classId, raw]) => {
                const entry = asRecord(raw);
                if (entry && entry.status !== undefined && entry.status !== 'active') return [];
                const validId = safeId(classId);
                return validId ? [validId] : [];
            });
            const byTeacher = new Map<string, Set<string>>();
            await Promise.all(activeClassIds.map(async (classId) => {
                const cls = await rest.rtdbGet<Record<string, unknown>>(`classes/${classId}`);
                if (!cls || !isActiveClassStatus(cls.status)) return;
                const owner = safeId(cls.createdBy) ?? safeId(cls.teacherId);
                if (!owner) return;
                const roster = asRecord(cls.students);
                const studentEntry = roster
                    ? Object.entries(roster).find(([key, val]) => {
                        const rec = asRecord(val);
                        if (!rec || (rec.status !== undefined && rec.status !== 'active')) return false;
                        return (text(rec.uid) ?? key) === studentId;
                    })
                    : undefined;
                if (!studentEntry) return;
                const className = text(cls.name) ?? text(cls.title) ?? classId;
                const existing = byTeacher.get(owner) ?? new Set<string>();
                existing.add(className);
                byTeacher.set(owner, existing);
            }));
            const teacherEntries = await Promise.all(
                Array.from(byTeacher.entries()).map(async ([teacherId, names]): Promise<StudentEnrolledTeacherInfo> => {
                    const user = await rest.rtdbGet<Record<string, unknown>>(`users/${teacherId}`);
                    const teacherDisplayName = text(user?.displayName) ?? text(user?.name);
                    return {
                        teacherId,
                        ...(teacherDisplayName ? { teacherDisplayName } : {}),
                        classNames: Array.from(names).sort(),
                    };
                }),
            );
            return teacherEntries.sort((a, b) => a.teacherId.localeCompare(b.teacherId));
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
