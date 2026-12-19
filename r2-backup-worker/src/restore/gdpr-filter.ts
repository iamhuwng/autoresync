/**
 * GDPR Filter (PRD §4.13.7 + Homework Assessment Integrity v2)
 *
 * Filters deleted_users/ data and student-linked Firestore collections during restore:
 * - RTDB deleted_users entities with status === 'completed' are excluded from restore.
 * - Any document belonging to a GDPR-deleted student (union of live + backup deleted_users)
 *   is stripped before Firestore restore writes.
 * - Ephemeral homework_start_idempotency docs and expired homework_integrity_timelines docs
 *   are never resurrected during restore.
 */

export const STUDENT_LINKED_FIRESTORE_COLLECTIONS: ReadonlySet<string> = new Set([
    'homework_submissions',
    'writing_submissions',
    'homework_integrity_reports',
    'homework_integrity_timelines',
    'homework_integrity_overrides',
    'teacher_student_accommodations',
    'homework_start_idempotency',
    'homework_assignment_student_stats',
    'homework_notification_proofs',
    'homework_reset_notification_intents',
]);

/**
 * Filter out GDPR-completed deleted user entities from restore data.
 */
export function filterGdprEntities(
    deletedUsersData: Record<string, unknown>
): { filtered: Record<string, unknown>; excludedCount: number } {
    const filtered: Record<string, unknown> = {};
    let excludedCount = 0;

    for (const [key, value] of Object.entries(deletedUsersData)) {
        const entity = value as Record<string, unknown>;
        if (entity?.status === 'completed') {
            excludedCount++;
        } else {
            filtered[key] = value;
        }
    }

    return { filtered, excludedCount };
}

/**
 * Computes the union of completed GDPR-deleted UIDs across both live RTDB and backup data
 * so a restore from an older backup can NEVER resurrect an account deleted after the backup.
 */
export function collectCompletedDeletedUserIds(
    liveDeletedUsers: Record<string, unknown> | null | undefined,
    backupDeletedUsers: Record<string, unknown> | null | undefined,
): Set<string> {
    const ids = new Set<string>();
    for (const source of [liveDeletedUsers, backupDeletedUsers]) {
        if (!source || typeof source !== 'object' || Array.isArray(source)) continue;
        for (const [key, value] of Object.entries(source)) {
            if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
            const entry = value as Record<string, unknown>;
            if (entry.status === 'completed') {
                const uid = typeof entry.userId === 'string' && entry.userId.trim() ? entry.userId.trim() : key;
                if (uid) ids.add(uid);
            }
        }
    }
    return ids;
}

function readFirestoreStringField(fields: Record<string, unknown>, fieldName: string): string | null {
    const raw = fields[fieldName];
    if (typeof raw === 'string') return raw;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        const rec = raw as Record<string, unknown>;
        if (typeof rec.stringValue === 'string') return rec.stringValue;
        if (typeof rec.timestampValue === 'string') return rec.timestampValue;
    }
    return null;
}

function isExpiredTimeline(fields: Record<string, unknown>, nowMs: number): boolean {
    const raw = fields.expireAt;
    if (typeof raw === 'number' && Number.isFinite(raw)) {
        return raw <= nowMs;
    }
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        const rec = raw as Record<string, unknown>;
        if (typeof rec.integerValue === 'string') {
            const parsed = Number(rec.integerValue);
            return Number.isFinite(parsed) && parsed <= nowMs;
        }
        if (typeof rec.timestampValue === 'string') {
            const parsed = Date.parse(rec.timestampValue);
            return Number.isFinite(parsed) && parsed <= nowMs;
        }
        if (typeof rec.stringValue === 'string') {
            const parsed = Date.parse(rec.stringValue);
            return Number.isFinite(parsed) && parsed <= nowMs;
        }
    }
    if (typeof raw === 'string') {
        const parsed = Date.parse(raw);
        return Number.isFinite(parsed) && parsed <= nowMs;
    }
    return false;
}

function matchesDeletedStudentSuffix(docId: string, deletedUserIds: ReadonlySet<string>): boolean {
    for (const uid of deletedUserIds) {
        if (docId === uid || docId.endsWith(`_${uid}`)) {
            return true;
        }
    }
    return false;
}

/**
 * Filters a Firestore backup collection before restore writes:
 * - Always skips ephemeral `homework_start_idempotency`.
 * - Skips expired `homework_integrity_timelines` (`expireAt <= nowMs`).
 * - Excludes any document linked to a GDPR-deleted student across all 10 student-linked collections.
 */
export function filterFirestoreCollectionForRestore(
    collectionId: string,
    docsData: Record<string, unknown>,
    deletedUserIds: ReadonlySet<string>,
    nowMs = Date.now(),
): { filtered: Record<string, unknown>; skippedCount: number } {
    if (collectionId === 'homework_start_idempotency') {
        return { filtered: {}, skippedCount: Object.keys(docsData).length };
    }

    const isStudentLinked = STUDENT_LINKED_FIRESTORE_COLLECTIONS.has(collectionId);
    const filtered: Record<string, unknown> = {};
    let skippedCount = 0;

    for (const [docId, rawDoc] of Object.entries(docsData)) {
        const fields = rawDoc && typeof rawDoc === 'object' && !Array.isArray(rawDoc)
            ? (rawDoc as Record<string, unknown>)
            : {};

        if (collectionId === 'homework_integrity_timelines' && isExpiredTimeline(fields, nowMs)) {
            skippedCount += 1;
            continue;
        }

        if (isStudentLinked && deletedUserIds.size > 0) {
            const studentId = readFirestoreStringField(fields, 'studentId');
            if ((studentId && deletedUserIds.has(studentId)) || matchesDeletedStudentSuffix(docId, deletedUserIds)) {
                skippedCount += 1;
                continue;
            }
        }

        filtered[docId] = rawDoc;
    }

    return { filtered, skippedCount };
}
