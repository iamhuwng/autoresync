// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  REDACTED_DOM_TEXT,
  REDACTED_EMAIL,
  REDACTED_NAME,
  REDACTED_SECRET,
  REDACTED_TOKEN,
  extractSafeElementDescriptor,
  isForbiddenTelemetryKey,
  parameterizeRoutePath,
  redactBreadcrumbTarget,
  redactTelemetryObject,
  redactTelemetryString,
  scrubRawDomText,
} from './telemetryRedaction';

describe('telemetryRedaction', () => {
  it('scrubs emails, Bearer tokens, JWTs, secret params, and query strings from strings', () => {
    const fakeJwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyLTEifQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
    const input = [
      'Auth failed for student.nguyen@school.edu.vn',
      `Header Authorization: Bearer ${fakeJwt}`,
      `Direct token ${fakeJwt}`,
      'Redirect https://kahut1.web.app/student-test/ABC123?token=secret123&email=foo@bar.com#section',
      'Inline api_key=sk-live-99999 password=myPass123',
      'Relative /teacher/courses/c-99?tab=students#top',
      'Standalone ?foo=bar&baz=qux',
    ].join(' | ');

    const scrubbed = redactTelemetryString(input);

    expect(scrubbed).not.toContain('student.nguyen@school.edu.vn');
    expect(scrubbed).not.toContain(fakeJwt);
    expect(scrubbed).not.toContain('secret123');
    expect(scrubbed).not.toContain('foo@bar.com');
    expect(scrubbed).not.toContain('sk-live-99999');
    expect(scrubbed).not.toContain('myPass123');
    expect(scrubbed).not.toContain('?foo=bar');
    expect(scrubbed).not.toContain('?tab=students');
    expect(scrubbed).not.toContain('#section');
    expect(scrubbed).toContain(REDACTED_EMAIL);
    expect(scrubbed).toContain(REDACTED_TOKEN);
    expect(scrubbed).toContain(`Bearer ${REDACTED_SECRET}`);
    expect(scrubbed).toContain('https://kahut1.web.app/student-test/ABC123');
    expect(scrubbed).toContain('/teacher/courses/c-99');
  });

  it('scrubs known student/user names case-insensitively and enforces maxLength', () => {
    const message = 'Submission failed for Nguyen Van An while saving draft for nguyen van an';
    const scrubbed = redactTelemetryString(message, {
      knownNames: ['Nguyen Van An'],
      maxLength: 50,
    });

    expect(scrubbed).not.toMatch(/nguyen van an/i);
    expect(scrubbed).toContain(REDACTED_NAME);
    expect(scrubbed.length).toBeLessThanOrEqual(50);
  });

  it('parameterizes dynamic route IDs into templates and strips query strings and hashes', () => {
    expect(parameterizeRoutePath('/teacher-test/SESS99?tab=live#top')).toBe('/teacher-test/:id');
    expect(parameterizeRoutePath('/student-test/ABC123?email=kid@test.com')).toBe('/student-test/:id');
    expect(parameterizeRoutePath('/courses/course-42?ref=home')).toBe('/courses/:id');
    expect(parameterizeRoutePath('/teacher/courses/course_88')).toBe('/teacher/courses/:id');
    expect(parameterizeRoutePath('/student/courses/catalog?filter=ielts')).toBe('/student/courses/catalog');
    expect(parameterizeRoutePath('/teacher/reading-v2/materials/m-77/revise')).toBe('/teacher/reading-v2/materials/:id/revise');
    expect(parameterizeRoutePath('/teacher/reading-v2/create')).toBe('/teacher/reading-v2/create');
    expect(parameterizeRoutePath('/teacher/homework/hw-77')).toBe('/teacher/homework/:id');
    expect(parameterizeRoutePath('/lobby?tab=books')).toBe('/lobby');
    expect(parameterizeRoutePath('https://kahut1.web.app/result/res_12345?foo=bar#score')).toBe('/result/:id');
    expect(parameterizeRoutePath('/custom/550e8400-e29b-41d4-a716-446655440000')).toBe('/custom/:id');
  });

  it('strips all forbidden PII, diagnostic, query, and answer/essay payload keys recursively', () => {
    const payload = {
      eventId: 'evt-1',
      status: 'failed',
      answers: { q1: 'My secret answer' },
      essay: 'In this IELTS essay, I argue that...',
      prompt: 'Write 250 words about climate change',
      responseText: 'Student response body',
      userName: 'Tran Thi Binh',
      playerName: 'Tran Thi Binh',
      studentName: 'Tran Thi Binh',
      email: 'binh@student.edu',
      diagnosticUrl: 'https://worker.example/api/diagnostic/123',
      searchParams: { token: 'abc' },
      nested: {
        keepCount: 3,
        note: 'Failed for binh@student.edu with ?secret=1',
        studentName: 'Tran Thi Binh',
        answers: ['A', 'B'],
        omitted: undefined,
      },
    };

    const scrubbed = redactTelemetryObject(payload, { knownNames: ['Tran Thi Binh'] });

    expect(scrubbed).toEqual({
      eventId: 'evt-1',
      status: 'failed',
      nested: {
        keepCount: 3,
        note: `Failed for ${REDACTED_EMAIL} with `,
      },
    });

    for (const forbidden of [
      'answers',
      'essay',
      'prompt',
      'responseText',
      'userName',
      'playerName',
      'studentName',
      'email',
      'diagnosticUrl',
      'searchParams',
    ]) {
      expect(isForbiddenTelemetryKey(forbidden)).toBe(true);
      expect(forbidden in scrubbed).toBe(false);
    }
  });

  it('scrubs raw DOM text and emits only role + data-testid descriptors for elements', () => {
    expect(scrubRawDomText('Submit essay for Nguyen Van A (a@b.com)')).toBe(REDACTED_DOM_TEXT);

    document.body.innerHTML = `
      <button data-testid="submit-attempt-btn">Submit Nguyen Van A's Essay</button>
      <a role="menuitem" href="/student/courses/c-1?token=abc">student@test.com</a>
      <form data-testid="login-form" name="Secret Form Name"></form>
      <button id="plain-btn">Raw Sensitive Label</button>
    `;

    const submitBtn = document.querySelector('[data-testid="submit-attempt-btn"]')!;
    const navLink = document.querySelector('a')!;
    const form = document.querySelector('form')!;
    const plainBtn = document.getElementById('plain-btn')!;

    expect(extractSafeElementDescriptor(submitBtn)).toBe('button[data-testid="submit-attempt-btn"]');
    expect(extractSafeElementDescriptor(navLink)).toBe('menuitem');
    expect(extractSafeElementDescriptor(form)).toBe('form[data-testid="login-form"]');
    expect(extractSafeElementDescriptor(plainBtn)).toBe('button');

    expect(redactBreadcrumbTarget('navigation', '/teacher-test/ROOM42?secret=1')).toBe('/teacher-test/:id');
    expect(redactBreadcrumbTarget('click', 'Click button for student@test.com')).toBe('element');
    expect(redactBreadcrumbTarget('click', 'Raw text with spaces')).toBe('element');
    expect(redactBreadcrumbTarget('submit', 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJhIjoxfQ.sig1234')).toBe('form');
    expect(redactBreadcrumbTarget('click', 'button[data-testid="save-btn"]')).toBe('button[data-testid="save-btn"]');
  });
});
