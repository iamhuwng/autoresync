import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { WorkerEnv } from '../types';
import { StatusTracker } from './status-tracker';
import { executeStep1_RTDB, readBookMetadataInventory } from './data-backup';
import { BOOK_METADATA_CANONICAL_ROOTS } from '../restore/book-source-restore';

vi.mock('../auth/google-oauth', () => ({
  TokenCache: class {
    async getToken() {
      return 'google-token';
    }
  },
}));

vi.mock('./backup-lock', () => ({
  acquireLock: vi.fn(async () => ({ acquired: true })),
  releaseLock: vi.fn(async () => undefined),
}));

class FakeR2Client {
  readonly objects = new Map<string, string>();

  async putObject(key: string, body: Uint8Array | string): Promise<void> {
    const text = typeof body === 'string'
      ? body
      : new TextDecoder().decode(body);
    this.objects.set(key, text);
  }

  async getObject(key: string): Promise<Uint8Array | null> {
    const text = this.objects.get(key);
    return text ? new TextEncoder().encode(text) : null;
  }

  async getObjectAsJson<T>(key: string): Promise<T | null> {
    const text = this.objects.get(key);
    return text ? JSON.parse(text) as T : null;
  }
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

describe('data backup RTDB step', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('backs up media_assets with checksum metadata and excludes system_flags', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const path = url.pathname.replace(/^\//, '').replace(/\.json$/, '');

      if (path === '' && url.searchParams.get('shallow') === 'true') {
        return json({
          users: true,
          media_asset_upload_sessions: true,
          media_assets: true,
          media_asset_events: true,
          media_asset_metrics: true,
          media_asset_sweeps: true,
          tests: true,
          system_flags: true,
        });
      }

      if (path === 'users') {
        return json({
          'teacher-1': { role: 'teacher' },
        });
      }

      if (path === 'media_assets') {
        return json({
          'asset-1': {
            assetId: 'asset-1',
            ownerId: 'teacher-1',
            uploadSessionId: 'session-1',
            state: 'committed',
            tempKey: 'temp/listening/teacher-1/session-1/asset-1-audio.mp3',
            contentType: 'audio/mpeg',
            sizeBytes: 12_345,
            checksum: 'sha256:asset-1',
            checksumAlgorithm: 'sha256',
            createdAt: 1_700_000_000_000,
            updatedAt: 1_700_000_010_000,
            references: {
              drafts: {
                'draft-1': true,
              },
            },
          },
        });
      }

      if (path === 'media_asset_upload_sessions') {
        return json({
          'teacher-1': {
            'session-1': {
              ownerId: 'teacher-1',
              uploadSessionId: 'session-1',
              status: 'active',
              lastHeartbeatAt: 1_700_000_060_000,
            },
          },
        });
      }

      if (path === 'media_asset_events') {
        return json({
          'event-1': {
            eventId: 'event-1',
            ownerId: 'teacher-1',
            assetId: 'asset-1',
            reasonCode: 'reference_write_failed',
          },
        });
      }

      if (path === 'media_asset_metrics') {
        return json({
          'metric-1': {
            metricEventId: 'metric-1',
            assetId: 'asset-1',
            stopAction: 'disable new registry writes',
          },
        });
      }

      if (path === 'media_asset_sweeps') {
        return json({
          'sweep-1': {
            sweepId: 'sweep-1',
            status: 'planned',
          },
        });
      }

      if (path === 'listening_authoring') {
        return json({
          drafts: {
            'draft-1': {
              draftId: 'draft-1',
              ownerId: 'teacher-1',
              conflictToken: 3,
            },
          },
          revision_drafts: {
            'revision-1': {
              draftId: 'revision-1',
              ownerId: 'teacher-1',
              createdFromVersionId: 'version-1',
            },
          },
          versions: {
            'version-1': {
              versionId: 'version-1',
              ownerId: 'teacher-1',
              versionNumber: 1,
              documentHash: 'hash-1',
            },
          },
          operations: {
            'operation-1': {
              operationId: 'operation-1',
              ownerId: 'teacher-1',
              idempotencyKeyHash: 'hash-idempotency',
              expiresAt: 1_700_000_000_000 + 30 * 24 * 60 * 60 * 1000,
            },
          },
        });
      }

      if (path === 'listening_v2') {
        return json({
          material_metadata: {
            'lisv2-test-1': {
              testId: 'lisv2-test-1',
              ownerId: 'teacher-1',
            },
          },
        });
      }

      if (path === 'book_activity') {
        return json({
          materials: {
            'activity-1': {
              activityId: 'activity-1',
              ownerId: 'teacher-1',
            },
          },
          versions: {
            'activity-1': {
              'version-1': {
                versionId: 'version-1',
              },
            },
          },
        });
      }

      if (path === 'tests') {
        return json({
          'legacy-test-1': {
            id: 'legacy-test-1',
            ownerId: 'teacher-1',
            authoringVersioning: {
              frozen: true,
              versionId: 'version-1',
              versionNumber: 1,
              decisionRef: 'PRD-0055-PACKET-1J-B1-B2-APPROVAL-2026-06-20',
            },
          },
        });
      }

      if (path === 'student_agenda') {
        return json({
          'student-1': {
            schemaVersion: 1,
            studentId: 'student-1',
            version: 2,
          },
        });
      }

      if (path === 'teacher_student_done') {
        return json({
          'teacher-1': {
            'student-1': 1_700_000_000_000,
          },
        });
      }

      if (path === 'teacher_student_notes') return json(null);
      if (path === 'teacher_schedules') return json(null);
      if (path === 'class_attendance') return json(null);

      throw new Error(`Unexpected fetch ${url.toString()}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const r2 = new FakeR2Client();
    const tracker = new StatusTracker('backup');
    tracker.setR2Client(r2 as never);

    await executeStep1_RTDB({
      FIREBASE_DB_URL: 'https://db.example.test',
      GOOGLE_SA_KEY: '{}',
    } as WorkerEnv, r2 as never, 'manual', tracker);

    const savedData = await r2.getObjectAsJson<Record<string, unknown>>(`steps/${tracker.state.id}/rtdb.json`);
    const savedMeta = await r2.getObjectAsJson<{
      entityCounts: {
        rtdb: Record<string, number>;
      };
    }>(`steps/${tracker.state.id}/meta.json`);

    expect(savedData).toEqual({
      users: {
        'teacher-1': { role: 'teacher' },
      },
      media_asset_upload_sessions: {
        'teacher-1': {
          'session-1': expect.objectContaining({
            lastHeartbeatAt: 1_700_000_060_000,
          }),
        },
      },
      media_assets: {
        'asset-1': expect.objectContaining({
          checksum: 'sha256:asset-1',
          checksumAlgorithm: 'sha256',
        }),
      },
      media_asset_events: {
        'event-1': expect.objectContaining({
          reasonCode: 'reference_write_failed',
        }),
      },
      media_asset_metrics: {
        'metric-1': expect.objectContaining({
          stopAction: 'disable new registry writes',
        }),
      },
      media_asset_sweeps: {
        'sweep-1': expect.objectContaining({
          status: 'planned',
        }),
      },
      listening_authoring: {
        drafts: {
          'draft-1': expect.objectContaining({
            conflictToken: 3,
          }),
        },
        revision_drafts: {
          'revision-1': expect.objectContaining({
            createdFromVersionId: 'version-1',
          }),
        },
        versions: {
          'version-1': expect.objectContaining({
            documentHash: 'hash-1',
          }),
        },
        operations: {
          'operation-1': expect.objectContaining({
            expiresAt: 1_700_000_000_000 + 30 * 24 * 60 * 60 * 1000,
          }),
        },
      },
      listening_v2: {
        material_metadata: {
          'lisv2-test-1': expect.objectContaining({
            ownerId: 'teacher-1',
          }),
        },
      },
      book_activity: {
        materials: {
          'activity-1': expect.objectContaining({
            ownerId: 'teacher-1',
          }),
        },
        versions: {
          'activity-1': {
            'version-1': expect.objectContaining({
              versionId: 'version-1',
            }),
          },
        },
      },
      tests: {
        'legacy-test-1': expect.objectContaining({
          authoringVersioning: expect.objectContaining({
            frozen: true,
            versionId: 'version-1',
            versionNumber: 1,
          }),
        }),
      },
      student_agenda: {
        'student-1': expect.objectContaining({
          schemaVersion: 1,
          studentId: 'student-1',
          version: 2,
        }),
      },
      teacher_student_notes: {},
      teacher_schedules: {},
      class_attendance: {},
      teacher_student_done: {
        'teacher-1': {
          'student-1': 1_700_000_000_000,
        },
      },
    });
    expect(savedData).not.toHaveProperty('system_flags');
    expect(savedMeta?.entityCounts.rtdb).toMatchObject({
      users: 1,
      media_asset_upload_sessions: 1,
      media_assets: 1,
      media_asset_events: 1,
      media_asset_metrics: 1,
      media_asset_sweeps: 1,
      listening_authoring: 4,
      book_activity: 2,
      tests: 1,
      student_agenda: 1,
      teacher_student_done: 1,
    });
  });

  it('includes book_activity in RTDB backup coverage', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const path = url.pathname.replace(/^\//, '').replace(/\.json$/, '');

      if (path === '' && url.searchParams.get('shallow') === 'true') {
        return json({
          users: true,
        });
      }

      if (path === 'users') {
        return json({
          'teacher-1': { role: 'teacher' },
        });
      }

      if (path === 'listening_authoring') {
        return json({});
      }

      if (path === 'listening_v2') {
        return json({
          material_metadata: {
            'lisv2-test-1': {
              testId: 'lisv2-test-1',
              ownerId: 'teacher-1',
            },
          },
        });
      }

      if (path === 'book_activity') {
        return json({
          materials: {
            'activity-1': {
              activityId: 'activity-1',
              ownerId: 'teacher-1',
            },
          },
          versions: {
            'activity-1': {
              'version-1': {
                versionId: 'version-1',
              },
            },
          },
        });
      }

      if (path === 'student_agenda') {
        return json({
          'student-1': {
            schemaVersion: 1,
            studentId: 'student-1',
            version: 1,
            events: {
              'evt-1': { id: 'evt-1', title: 'IELTS Reading Block' },
            },
          },
        });
      }

      if (path === 'teacher_student_done') {
        return json({
          'teacher-1': {
            'student-1': 1_700_000_000_000,
          },
        });
      }

      if (path === 'teacher_student_notes') return json(null);
      if (path === 'teacher_schedules') return json(null);
      if (path === 'class_attendance') return json(null);

      throw new Error(`Unexpected fetch ${url.toString()}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const r2 = new FakeR2Client();
    const tracker = new StatusTracker('backup');
    tracker.setR2Client(r2 as never);

    await executeStep1_RTDB({
      FIREBASE_DB_URL: 'https://db.example.test',
      GOOGLE_SA_KEY: '{}',
    } as WorkerEnv, r2 as never, 'manual', tracker);

    const savedData = await r2.getObjectAsJson<Record<string, unknown>>(`steps/${tracker.state.id}/rtdb.json`);
    const savedMeta = await r2.getObjectAsJson<{
      entityCounts: {
        rtdb: Record<string, number>;
      };
    }>(`steps/${tracker.state.id}/meta.json`);

    expect(savedData).toHaveProperty('book_activity.materials.activity-1.ownerId', 'teacher-1');
    expect(savedData).toHaveProperty('student_agenda.student-1.events.evt-1.title', 'IELTS Reading Block');
    expect(savedData).toHaveProperty('teacher_student_done.teacher-1.student-1', 1_700_000_000_000);
    expect(savedMeta?.entityCounts.rtdb).toMatchObject({
      book_activity: 2,
      student_agenda: 1,
      teacher_student_done: 1,
    });
  });

  it('includes student_agenda in Step 1 RTDB backup discovery even when absent from shallow root listing', async () => {
    const requestedNodes: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const path = url.pathname.replace(/^\//, '').replace(/\.json$/, '');

      if (path === '' && url.searchParams.get('shallow') === 'true') {
        return json({ users: true });
      }

      requestedNodes.push(path);
      if (path === 'student_agenda') {
        return json({
          'student-42': {
            schemaVersion: 1,
            studentId: 'student-42',
            version: 3,
            occurrences: { 'occ-1': { status: 'planned' } },
          },
        });
      }
      return json({});
    });
    vi.stubGlobal('fetch', fetchMock);

    const r2 = new FakeR2Client();
    const tracker = new StatusTracker('backup');
    tracker.setR2Client(r2 as never);

    await executeStep1_RTDB({
      FIREBASE_DB_URL: 'https://db.example.test',
      GOOGLE_SA_KEY: '{}',
    } as WorkerEnv, r2 as never, 'manual', tracker);

    const savedData = await r2.getObjectAsJson<Record<string, unknown>>(`steps/${tracker.state.id}/rtdb.json`);
    const savedMeta = await r2.getObjectAsJson<{
      entityCounts: { rtdb: Record<string, number> };
    }>(`steps/${tracker.state.id}/meta.json`);

    expect(requestedNodes).toContain('student_agenda');
    expect(savedData).toHaveProperty('student_agenda.student-42.version', 3);
    expect(savedMeta?.entityCounts.rtdb.student_agenda).toBe(1);
  });

  it('captures each final Book metadata root exactly once without a broad scan', async () => {
    const requestedPaths: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const path = url.pathname.replace(/^\//, '').replace(/\.json$/, '');
      requestedPaths.push(path);
      if (!BOOK_METADATA_CANONICAL_ROOTS.includes(path as typeof BOOK_METADATA_CANONICAL_ROOTS[number])) {
        throw new Error(`Unexpected non-canonical Book path ${path}`);
      }
      if (path === 'book_delivery/current' || path === 'material_catalog/books') {
        return json({ 'book-1': { bookId: 'book-1', ownerId: 'teacher-1', revision: 1 } });
      }
      return json({});
    });

    const result = await readBookMetadataInventory(
      {
        FIREBASE_PROJECT_ID: 'project-120',
        FIREBASE_DB_URL: 'https://db.example.test',
      } as WorkerEnv,
      'BK-120',
      '2026-08-11T00:00:00.000Z',
      async () => 'google-token',
      fetchMock,
    );

    expect(result.inventory.roots.map((root) => root.path)).toEqual([...BOOK_METADATA_CANONICAL_ROOTS]);
    expect(requestedPaths).toEqual([...BOOK_METADATA_CANONICAL_ROOTS]);
    expect(new Set(requestedPaths).size).toBe(requestedPaths.length);
    expect(requestedPaths.some((path) => path.includes('*') || path.includes('$') || path === '')).toBe(false);
    expect(result.inventory.pdfBodyReads).toBe(0);
    expect(result.inventory.pdfBodyWrites).toBe(0);
  });

  it('selectively backs up only reports/config and reports/result_visibility without fetching full reports or telemetry nodes', async () => {
    const requestedPaths: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const path = url.pathname.replace(/^\//, '').replace(/\.json$/, '');

      if (path === '' && url.searchParams.get('shallow') === 'true') {
        return json({
          users: true,
          reports: true,
        });
      }

      requestedPaths.push(path);
      if (path === 'reports' || path === 'reports/errors' || path === 'reports/events' || path === 'reports/synthetic_status') {
        throw new Error(`Forbidden reports fetch: ${path}`);
      }
      if (path === 'reports/config') {
        return json({
          mode: 'errors-only',
          categories: { errors: true, events: false },
        });
      }
      if (path === 'reports/result_visibility') {
        return json({
          'evt-1': { resultId: 'res-1', reason: 'hidden_by_policy' },
        });
      }
      if (path === 'users') {
        return json({ 'teacher-1': { role: 'teacher' } });
      }
      return json({});
    });
    vi.stubGlobal('fetch', fetchMock);

    const r2 = new FakeR2Client();
    const tracker = new StatusTracker('backup');
    tracker.setR2Client(r2 as never);

    await executeStep1_RTDB({
      FIREBASE_DB_URL: 'https://db.example.test',
      GOOGLE_SA_KEY: '{}',
    } as WorkerEnv, r2 as never, 'manual', tracker);

    const savedData = await r2.getObjectAsJson<Record<string, unknown>>(`steps/${tracker.state.id}/rtdb.json`);
    const savedMeta = await r2.getObjectAsJson<{
      entityCounts: { rtdb: Record<string, number> };
    }>(`steps/${tracker.state.id}/meta.json`);

    expect(requestedPaths).toContain('reports/config');
    expect(requestedPaths).toContain('reports/result_visibility');
    expect(requestedPaths).not.toContain('reports');
    expect(requestedPaths).not.toContain('reports/errors');
    expect(requestedPaths).not.toContain('reports/events');
    expect(requestedPaths).not.toContain('reports/synthetic_status');

    expect(savedData?.reports).toEqual({
      config: {
        mode: 'errors-only',
        categories: { errors: true, events: false },
      },
      result_visibility: {
        'evt-1': { resultId: 'res-1', reason: 'hidden_by_policy' },
      },
    });
    expect(savedMeta?.entityCounts.rtdb.reports).toBe(2);
  });

  it('omits absent selective reports children so null entries are not written to backup', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const path = url.pathname.replace(/^\//, '').replace(/\.json$/, '');

      if (path === '' && url.searchParams.get('shallow') === 'true') {
        return json({ reports: true });
      }
      if (path === 'reports') {
        throw new Error('Must never fetch full /reports.json');
      }
      if (path === 'reports/config') {
        return json({ mode: 'off' });
      }
      if (path === 'reports/result_visibility') {
        return json(null);
      }
      return json({});
    });
    vi.stubGlobal('fetch', fetchMock);

    const r2 = new FakeR2Client();
    const tracker = new StatusTracker('backup');
    tracker.setR2Client(r2 as never);

    await executeStep1_RTDB({
      FIREBASE_DB_URL: 'https://db.example.test',
      GOOGLE_SA_KEY: '{}',
    } as WorkerEnv, r2 as never, 'manual', tracker);

    const savedData = await r2.getObjectAsJson<Record<string, unknown>>(`steps/${tracker.state.id}/rtdb.json`);
    const savedMeta = await r2.getObjectAsJson<{
      entityCounts: { rtdb: Record<string, number> };
    }>(`steps/${tracker.state.id}/meta.json`);

    expect(savedData?.reports).toEqual({
      config: { mode: 'off' },
    });
    expect(savedMeta?.entityCounts.rtdb.reports).toBe(1);
  });

  it('includes class_attendance and teacher_schedules/lesson_notes in Step 1 RTDB backup even when absent from shallow root listing', async () => {
    const requestedNodes: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const path = url.pathname.replace(/^\//, '').replace(/\.json$/, '');

      if (path === '' && url.searchParams.get('shallow') === 'true') {
        return json({ users: true });
      }

      requestedNodes.push(path);
      if (path === 'class_attendance') {
        return json({
          CLS101: {
            'occ-1': {
              occurrenceId: 'occ-1',
              classId: 'CLS101',
              rollCallTaken: true,
              records: { 'student-1': { status: 'present', updatedAtMs: 1_700_000_000_000, updatedBy: 'teacher-1' } },
            },
          },
        });
      }
      if (path === 'teacher_schedules') {
        return json({
          events: { 'teacher-1': { 'evt-1': { id: 'evt-1' } } },
          lesson_notes: {
            CLS101: {
              'occ-1': {
                occurrenceId: 'occ-1',
                classId: 'CLS101',
                text: 'Review unit 3',
                updatedAtMs: 1_700_000_000_000,
                updatedBy: 'teacher-1',
              },
            },
          },
        });
      }
      if (path === 'teacher_student_notes') {
        return json({
          'teacher-1': {
            CLS101: {
              'student-1': {
                text: 'Strong speaking fluency, drill task 2 structure.',
                updatedAtMs: 1_700_000_000_000,
                updatedBy: 'teacher-1',
              },
            },
          },
        });
      }
      return json({});
    });
    vi.stubGlobal('fetch', fetchMock);

    const r2 = new FakeR2Client();
    const tracker = new StatusTracker('backup');
    tracker.setR2Client(r2 as never);

    await executeStep1_RTDB({
      FIREBASE_DB_URL: 'https://db.example.test',
      GOOGLE_SA_KEY: '{}',
    } as WorkerEnv, r2 as never, 'manual', tracker);

    const savedData = await r2.getObjectAsJson<Record<string, unknown>>(`steps/${tracker.state.id}/rtdb.json`);
    const savedMeta = await r2.getObjectAsJson<{
      entityCounts: { rtdb: Record<string, number> };
    }>(`steps/${tracker.state.id}/meta.json`);

    expect(requestedNodes).toContain('class_attendance');
    expect(requestedNodes).toContain('teacher_schedules');
    expect(requestedNodes).toContain('teacher_student_notes');
    expect(savedData).toHaveProperty('class_attendance.CLS101.occ-1.rollCallTaken', true);
    expect(savedData).toHaveProperty('teacher_schedules.lesson_notes.CLS101.occ-1.text', 'Review unit 3');
    expect(savedData).toHaveProperty(
      'teacher_student_notes.teacher-1.CLS101.student-1.text',
      'Strong speaking fluency, drill task 2 structure.',
    );
    expect(savedMeta?.entityCounts.rtdb.class_attendance).toBe(1);
    expect(savedMeta?.entityCounts.rtdb.teacher_schedules).toBe(2);
    expect(savedMeta?.entityCounts.rtdb.teacher_student_notes).toBe(1);
  });
});
