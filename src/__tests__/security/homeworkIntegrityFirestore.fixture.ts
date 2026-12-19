/**
 * Rev 5 Stage 3 candidate, applied in memory to the checkout's actual Stage 0 rules.
 * No CLI, deployment target or remote service consumes this overlay. At cutover run
 * the same contract tests against the checked-in rules and retire the overlay.
 */
function replaceOnce(source: string, anchor: string, replacement: string) {
    if (source.split(anchor).length !== 2) throw Error('Review changed Firestore anchor: ' + anchor);
    return source.replace(anchor, () => replacement);
}

function replaceBetween(source: string, from: string, until: string, replacement: string) {
    const start = source.indexOf(from);
    const end = source.indexOf(until, start + from.length);
    if (start < 0 || end < 0 || start !== source.lastIndexOf(from) || end !== source.lastIndexOf(until)) {
        throw Error('Review changed Firestore block: ' + from);
    }
    return source.slice(0, start) + replacement + source.slice(end);
}

const attemptRules = `    function ownsAssignment(homeworkId) {
      return get(/databases/$(database)/documents/homework_assignments/$(homeworkId)).data.createdBy == request.auth.uid;
    }
    function canReadAttempt(data) {
      return data.studentId == request.auth.uid || data.teacherId == request.auth.uid;
    }
    function teacherImport(data) {
      return data.teacherId == request.auth.uid && ownsAssignment(data.homeworkId)
        && !isListeningHomeworkSubmission(data)
        && data.status == 'submitted'
        && data.administrativeImport.source == 'external-admin-import'
        && data.administrativeImport.importedByTeacherId == request.auth.uid
        && data.submittedAt is int && data.resultId is string
        && !data.keys().hasAny(['notificationIntent', 'notificationDelivery', 'integritySummary',
          'accommodated', 'accommodationScope']);
    }
    match /homework_submissions/{submissionId} {
      allow get: if request.auth != null && (resource == null || canReadAttempt(resource.data));
      allow list: if request.auth != null && canReadAttempt(resource.data);
      allow create: if request.auth != null && request.resource.data.id == submissionId
        && teacherImport(request.resource.data);
      allow update: if request.auth != null && resource.data.teacherId == request.auth.uid
        && ownsAssignment(resource.data.homeworkId)
        && ((resource.data.status in ['submitted', 'graded'] && request.resource.data.status == 'graded'
            && request.resource.data.diff(resource.data).affectedKeys().hasOnly([
              'status', 'bandScore', 'score', 'maxScore', 'percentage']))
          || (resource.data.status == 'in_progress' && !resource.data.keys().hasAny(['administrativeImport'])
            && request.resource.data.diff(resource.data).affectedKeys().hasOnly([
              'studentName', 'status', 'resultId', 'submittedAt', 'timeSpent', 'isLate', 'administrativeImport'])
            && teacherImport(request.resource.data)));
      allow delete: if request.auth != null && resource.data.teacherId == request.auth.uid
        && ownsAssignment(resource.data.homeworkId);
    }

    match /homework_integrity_reports/{attemptId} {
      allow get: if request.auth != null && (resource == null || resource.data.teacherId == request.auth.uid);
      allow list: if request.auth != null && resource.data.teacherId == request.auth.uid;
      allow write: if false;
    }
    match /homework_integrity_timelines/{attemptId} {
      allow get: if request.auth != null && (resource == null || resource.data.teacherId == request.auth.uid);
      allow list: if request.auth != null && resource.data.teacherId == request.auth.uid;
      allow write: if false;
    }
    match /homework_assignment_student_stats/{docId} {
      allow read, write: if false;
    }
    match /homework_start_idempotency/{docId} {
      allow read, write: if false;
    }

    // A self-writable Firestore profile cannot certify a teacher role. These candidate
    // fixtures use a signed role claim for settings without an assignment owner.
    function isSettingOwner(data, docId) {
      return request.auth.token.get('role', '') == 'teacher' && data.teacherId == request.auth.uid
        && docId == data.teacherId + '_' + data.studentId;
    }
    function isOverrideOwner(data, docId) {
      return data.teacherId == request.auth.uid && docId == data.homeworkId + '_' + data.studentId
        && ownsAssignment(data.homeworkId);
    }
    match /teacher_student_accommodations/{docId} {
      allow get: if request.auth != null && (resource == null || isSettingOwner(resource.data, docId));
      allow list: if request.auth != null && request.auth.token.get('role', '') == 'teacher'
        && resource.data.teacherId == request.auth.uid;
      allow create: if request.auth != null && isSettingOwner(request.resource.data, docId);
      allow update: if request.auth != null && isSettingOwner(resource.data, docId)
        && isSettingOwner(request.resource.data, docId);
      allow delete: if request.auth != null && isSettingOwner(resource.data, docId);
    }
    match /homework_integrity_overrides/{docId} {
      allow get: if request.auth != null && (resource == null || isOverrideOwner(resource.data, docId));
      allow list: if request.auth != null && resource.data.teacherId == request.auth.uid
        && ownsAssignment(resource.data.homeworkId);
      allow create: if request.auth != null && isOverrideOwner(request.resource.data, docId);
      allow update: if request.auth != null && isOverrideOwner(resource.data, docId)
        && isOverrideOwner(request.resource.data, docId)
        && !request.resource.data.diff(resource.data).affectedKeys().hasAny(['homeworkId', 'studentId']);
      allow delete: if request.auth != null && isOverrideOwner(resource.data, docId);
    }

`;

const writingRules = `    function writingTeacher(data) {
      return data.context.get('assigningTeacherId', null) == request.auth.uid
        || data.context.get('selectedTeacherId', null) == request.auth.uid;
    }
    function canReadWriting(data) {
      // The Live exception is intentional while the parked teacher monitor shares this query.
      return data.studentId == request.auth.uid || data.context.type == 'live-session'
        || writingTeacher(data);
    }
    function writingCreate(data) {
      let ctx = data.context;
      return (ctx.type == 'solo-practice' && data.studentId == request.auth.uid
          && !ctx.keys().hasAny(['externalImport', 'homeworkId', 'homeworkSubmissionId']))
        || (ctx.type == 'live-session' && ctx.sessionCode is string
          && !ctx.keys().hasAny(['externalImport', 'homeworkId', 'homeworkSubmissionId'])
          && (data.studentId == request.auth.uid || ctx.assigningTeacherId == request.auth.uid))
        || (ctx.type == 'homework' && ctx.assigningTeacherId == request.auth.uid
          && ctx.externalImport.source == 'external-admin-import'
          && ctx.externalImport.importedByTeacherId == request.auth.uid
          && ownsAssignment(ctx.homeworkId));
    }
    match /writing_submissions/{submissionId} {
      allow get: if request.auth != null && (resource == null || canReadWriting(resource.data));
      allow list: if request.auth != null && canReadWriting(resource.data);
      allow create: if request.auth != null && request.resource.data.id == submissionId
        && writingCreate(request.resource.data);
      allow update: if request.auth != null && writingTeacher(resource.data)
        && request.resource.data.diff(resource.data).affectedKeys().hasOnly([
          'gradingDraftMeta', 'publishedGrading', 'grading', 'annotations', 'markingStatus', 'auditTrail']);
      allow delete: if false;
    }

`;

export function buildHomeworkTargetFirestoreRules(source: string): string {
    let rules = replaceBetween(source.replaceAll('\r\n', '\n'),
        '    function isSafeHomeworkStats(', '    // Default rule:',
        "    function validIntegrityMode(data) {\n      return data.get('integrityMode', 'open') in ['open', 'monitored'];\n    }\n\n");
    rules = replaceOnce(rules, '          || isStudentStatsOnlyHomeworkUpdate()', '');
    const check = "&& isValidReadingPassageHomeworkPayload(request.resource.data)";
    if (rules.split(check).length !== 3) throw Error('Expected ordinary assignment create and update gates');
    rules = rules.replaceAll(check, '&& validIntegrityMode(request.resource.data) ' + check);
    rules = replaceBetween(rules, '    // Homework submissions', '    // Optional post-commit proofs', attemptRules);
    rules = replaceBetween(rules, "        || (request.resource.data.kind == 'homework-submitted'",
        '    match /homework_manual_reminder_intents/', '        );\n    }\n\n');
    rules = replaceBetween(rules, '    match /writing_submissions/{submissionId}',
        '    match /writing_notification_intents/{eventId}', writingRules);
    const stage2aMarker = '    // ═══════════════════════════════════════════════════════════════════════════\n    // HOMEWORK ASSESSMENT INTEGRITY V2 (Stage 2a additive, non-breaking rules)';
    if (rules.includes(stage2aMarker)) {
        rules = replaceBetween(rules, stage2aMarker, '  }\n}', '');
    }
    return rules;
}
