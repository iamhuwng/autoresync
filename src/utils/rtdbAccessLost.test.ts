import { describe, expect, it } from 'vitest';
import { isPermissionDeniedError } from './rtdbAccessLost';

describe('isPermissionDeniedError', () => {
  it.each([
    ['RTDB message uppercase', new Error('PERMISSION_DENIED: Permission denied')],
    ['RTDB message lowercase', new Error('permission_denied at /test_results/r1')],
    ['Firestore hyphenated code', { code: 'permission-denied', message: 'Missing or insufficient permissions.' }],
    ['RTDB code uppercase', { code: 'PERMISSION_DENIED' }],
    ['HTTP numeric status 401', { status: 401, message: 'Unauthorized' }],
    ['HTTP numeric status 403', { status: 403, message: 'Forbidden' }],
    ['HTTP numeric statusCode 401', { statusCode: 401 }],
    ['HTTP numeric statusCode 403', { statusCode: 403 }],
    ['HTTP numeric code 403', { code: 403 }],
    ['HTTP string status 401', { status: '401' }],
    ['HTTP nested response.status 403', { response: { status: 403 } }],
    ['raw string PERMISSION_DENIED', 'PERMISSION_DENIED'],
    ['raw string permission-denied', 'permission-denied'],
  ])('detects access-revoked error: %s', (_label, input) => {
    expect(isPermissionDeniedError(input)).toBe(true);
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['empty string', ''],
    ['transient network error', new Error('Failed to fetch')],
    ['HTTP 500 server error', { status: 500, message: 'Internal Server Error' }],
    ['HTTP 503 unavailable', { statusCode: 503, code: 'unavailable' }],
    ['timeout error', { code: 'deadline-exceeded', message: 'Timed out' }],
  ])('does not misclassify non-permission error: %s', (_label, input) => {
    expect(isPermissionDeniedError(input)).toBe(false);
  });
});
