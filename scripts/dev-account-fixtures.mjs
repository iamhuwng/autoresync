const freezeAccount = (account) => Object.freeze(account);

export const PILOT_STUDENT_ACCOUNTS = Object.freeze([
  freezeAccount({
    uid: 'Jm2ZaloEarlyStudent0000000001',
    email: 'sky4@hocthem.net',
    password: 'student-zalo-early',
    role: 'student',
    displayName: 'Student Zalo Early',
    pilotScenario: 'zalo-linked-early-submitter',
    pilotDestinationType: 'zalo',
  }),
  freezeAccount({
    uid: 'Jm2ZaloPendingStudent00000002',
    email: 'sky5@hocthem.net',
    password: 'student-zalo-pending',
    role: 'student',
    displayName: 'Student Zalo Pending',
    pilotScenario: 'zalo-linked-unsubmitted',
    pilotDestinationType: 'zalo',
  }),
  freezeAccount({
    uid: 'Jm2EmailOnlyStudent000000003',
    email: 'sky6@hocthem.net',
    password: 'student-email-only',
    role: 'student',
    displayName: 'Student Email Only',
    pilotScenario: 'email-only-controlled-inbox',
    pilotDestinationType: 'email',
  }),
]);

export const SPARE_DEV_ACCOUNTS = Object.freeze([
  freezeAccount({ uid: 'glMHCrzMnyS6AqFcb9I0nlOqQ6X2', email: 'teacher@test.com', password: 'teacher', role: 'teacher', displayName: 'Teacher Test' }),
  freezeAccount({ uid: 'x3hDfjYVN7cJtSbwq0ChIjl1Bk62', email: 'student@test.com', password: 'student', role: 'student', displayName: 'Student Test', pilotScenario: 'legacy-quick-login-smoke', pilotDestinationType: 'blocked-test-fixture' }),
  ...PILOT_STUDENT_ACCOUNTS,
]);

export const LOCAL_DEV_ACCOUNTS = Object.freeze([
  freezeAccount({ email: 'teacher@test.com', password: 'teacher', role: 'teacher', displayName: 'Teacher' }),
  freezeAccount({ email: 'teacher2@test.com', password: 'password123', role: 'teacher', displayName: 'Teacher Two' }),
  freezeAccount({ email: 'student@test.com', password: 'student', role: 'student', displayName: 'Student' }),
  ...PILOT_STUDENT_ACCOUNTS,
]);
