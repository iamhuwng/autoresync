import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const dir = path.dirname(fileURLToPath(import.meta.url));
const rulesFilePath = path.resolve(dir, '../../database.rules.json');

interface RulesNode {
  '.read'?: string | boolean;
  '.write'?: string | boolean;
  '.validate'?: string | boolean;
  [child: string]: unknown;
}

interface AuthContext {
  uid: string;
}

interface MockSnapshot {
  exists: () => boolean;
  val: () => unknown;
  child: (key: string) => MockSnapshot;
}

function makeSnapshot(value: unknown): MockSnapshot {
  return {
    exists: () => value !== null && value !== undefined,
    val: () => (value === undefined ? null : value),
    child: (key: string) => {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        return makeSnapshot((value as Record<string, unknown>)[key]);
      }
      return makeSnapshot(null);
    },
  };
}

function getValueAtPath(root: Record<string, unknown>, segments: string[]): unknown {
  let cursor: unknown = root;
  for (const segment of segments) {
    if (!cursor || typeof cursor !== 'object' || Array.isArray(cursor)) return null;
    cursor = (cursor as Record<string, unknown>)[segment];
  }
  return cursor === undefined ? null : cursor;
}

function evalExpression(
  expr: string | boolean | undefined,
  ctx: {
    auth: AuthContext | null;
    rootData: Record<string, unknown>;
    existingValue: unknown;
    newValue: unknown;
    wildcards: Record<string, string>;
  },
): boolean {
  if (expr === undefined) return false;
  if (typeof expr === 'boolean') return expr;
  const trimmed = expr.trim();
  if (trimmed === 'false') return false;
  if (trimmed === 'true') return true;

  const argNames = ['auth', 'root', 'data', 'newData', ...Object.keys(ctx.wildcards)];
  const argValues = [
    ctx.auth,
    makeSnapshot(ctx.rootData),
    makeSnapshot(ctx.existingValue),
    makeSnapshot(ctx.newValue),
    ...Object.values(ctx.wildcards),
  ];

  const fn = new Function(...argNames, `return Boolean(${trimmed});`);
  try {
    return Boolean(fn(...argValues));
  } catch {
    return false;
  }
}

function collectRuleChain(
  rulesRoot: RulesNode,
  pathSegments: string[],
): Array<{ node: RulesNode; wildcards: Record<string, string>; depth: number }> {
  const chain: Array<{ node: RulesNode; wildcards: Record<string, string>; depth: number }> = [
    { node: rulesRoot, wildcards: {}, depth: 0 },
  ];
  let cursor: RulesNode | undefined = rulesRoot;
  let wildcards: Record<string, string> = {};

  for (let i = 0; i < pathSegments.length; i += 1) {
    if (!cursor) break;
    const segment = pathSegments[i];
    if (cursor[segment] && typeof cursor[segment] === 'object') {
      cursor = cursor[segment] as RulesNode;
      chain.push({ node: cursor, wildcards: { ...wildcards }, depth: i + 1 });
      continue;
    }
    const wildcardKey = Object.keys(cursor).find((k) => k.startsWith('$'));
    if (wildcardKey && cursor[wildcardKey] && typeof cursor[wildcardKey] === 'object') {
      wildcards = { ...wildcards, [wildcardKey]: segment };
      cursor = cursor[wildcardKey] as RulesNode;
      chain.push({ node: cursor, wildcards: { ...wildcards }, depth: i + 1 });
      continue;
    }
    break;
  }
  return chain;
}

function evaluateRtdbRead(
  rulesRoot: RulesNode,
  rootData: Record<string, unknown>,
  pathStr: string,
  auth: AuthContext | null,
): boolean {
  const segments = pathStr.split('/').filter(Boolean);
  const chain = collectRuleChain(rulesRoot, segments);
  for (const entry of chain) {
    const existing = getValueAtPath(rootData, segments.slice(0, entry.depth));
    if (
      evalExpression(entry.node['.read'], {
        auth,
        rootData,
        existingValue: existing,
        newValue: existing,
        wildcards: entry.wildcards,
      })
    ) {
      return true;
    }
  }
  return false;
}

function evaluateRtdbWrite(
  rulesRoot: RulesNode,
  rootData: Record<string, unknown>,
  pathStr: string,
  newValue: unknown,
  auth: AuthContext | null,
): boolean {
  const segments = pathStr.split('/').filter(Boolean);
  const chain = collectRuleChain(rulesRoot, segments);

  for (const entry of chain) {
    const existingAtDepth = getValueAtPath(rootData, segments.slice(0, entry.depth));
    const newAtDepth = entry.depth === segments.length
      ? newValue
      : (newValue !== null && newValue !== undefined ? { [segments[entry.depth]]: newValue } : existingAtDepth);
    if (
      evalExpression(entry.node['.write'], {
        auth,
        rootData,
        existingValue: existingAtDepth,
        newValue: newAtDepth,
        wildcards: entry.wildcards,
      })
    ) {
      return true;
    }
  }
  return false;
}

describe('database.rules.json — student_agenda security boundaries (Rule 12, Rule 15 & P1 #6)', () => {
  const rawJson = readFileSync(rulesFilePath, 'utf8');
  const parsed = JSON.parse(rawJson) as { rules: RulesNode };
  const rulesRoot = parsed.rules;

  const baseDb: Record<string, unknown> = {
    users: {
      'student-a': { role: 'student', status: 'active' },
      'student-b': { role: 'student', status: 'active' },
      'teacher-1': { role: 'teacher', status: 'active' },
      'admin-1': { role: 'super_admin', status: 'active' },
      'student-deleting': { role: 'student', status: 'active', deletionRequested: true },
    },
    deleted_users: {
      'student-deleting': { status: 'pending' },
    },
    student_agenda: {
      'student-a': {
        schemaVersion: 1,
        studentId: 'student-a',
        version: 1,
        _meta: { mirrorRevisionToken: 'rev_1_1000', version: 1, updatedAtMs: 1000 },
        events: { 'evt-1': { eventId: 'evt-1', title: 'Reading Block' } },
        occurrences: { 'evt-1__2026-12-10': { occurrenceId: 'evt-1__2026-12-10', status: 'planned' } },
      },
    },
  };

  it('is valid JSON and enforces strict Worker-only .write: "false" across student_agenda and $studentId', () => {
    expect(rulesRoot['.write']).toBe(false);
    const agendaRules = rulesRoot.student_agenda as RulesNode;
    expect(agendaRules).toBeDefined();
    expect(agendaRules['.read']).toBe('false');
    expect(agendaRules['.write']).toBe('false');

    const studentScope = agendaRules['$studentId'] as RulesNode;
    expect(studentScope).toBeDefined();
    expect(studentScope['.read']).toBe('auth != null && auth.uid === $studentId');
    expect(studentScope['.write']).toBe('false');
    // No child rule under student_agenda/$studentId may open client writes
    const childKeys = Object.keys(studentScope).filter((k) => !k.startsWith('.'));
    expect(childKeys).toEqual([]);
  });

  it('allows owner read, denies other students/teachers/unauth/root-scan, and documents root super_admin read inheritance', () => {
    // Owner can read their own agenda root and children
    expect(evaluateRtdbRead(rulesRoot, baseDb, 'student_agenda/student-a', { uid: 'student-a' })).toBe(true);
    expect(evaluateRtdbRead(rulesRoot, baseDb, 'student_agenda/student-a/events', { uid: 'student-a' })).toBe(true);

    // Other student, teacher, unauthenticated denied
    expect(evaluateRtdbRead(rulesRoot, baseDb, 'student_agenda/student-a', { uid: 'student-b' })).toBe(false);
    expect(evaluateRtdbRead(rulesRoot, baseDb, 'student_agenda/student-a/events', { uid: 'student-b' })).toBe(false);
    expect(evaluateRtdbRead(rulesRoot, baseDb, 'student_agenda/student-a', { uid: 'teacher-1' })).toBe(false);
    expect(evaluateRtdbRead(rulesRoot, baseDb, 'student_agenda/student-a', null)).toBe(false);
    expect(evaluateRtdbRead(rulesRoot, baseDb, 'student_agenda', { uid: 'student-a' })).toBe(false);
    expect(evaluateRtdbRead(rulesRoot, baseDb, 'student_agenda', null)).toBe(false);

    // Documented repo-wide root rule (database.rules.json:3): super_admin inherits read globally from root `.read`,
    // while ALL client `.write` operations remain strictly denied even for super_admin.
    expect(rulesRoot['.read']).toBe("root.child('users').child(auth.uid).child('role').val() === 'super_admin'");
    expect(evaluateRtdbRead(rulesRoot, baseDb, 'student_agenda/student-a', { uid: 'admin-1' })).toBe(true);
  });

  it('denies ALL browser client writes (create, update, delete) at root and child paths for EVERY role including super_admin (Rule 15)', () => {
    const actors: Array<AuthContext | null> = [
      { uid: 'student-a' },
      { uid: 'student-b' },
      { uid: 'teacher-1' },
      { uid: 'admin-1' },
      null,
    ];

    const writeTargets = [
      { path: 'student_agenda', payload: { 'student-a': { version: 99 } } },
      { path: 'student_agenda/student-a', payload: { version: 99, events: {} } },
      { path: 'student_agenda/student-a', payload: null },
      { path: 'student_agenda/student-deleting', payload: null },
      { path: 'student_agenda/student-a/events/evt-evil', payload: { title: 'Injected' } },
      { path: 'student_agenda/student-a/events/evt-1', payload: null },
      { path: 'student_agenda/student-a/occurrences/occ-1/status', payload: 'done' },
      { path: 'student_agenda/student-a/reminderPreferences/enabled', payload: true },
      { path: 'student_agenda/student-a/_meta/mirrorRevisionToken', payload: 'forged' },
    ];

    for (const actor of actors) {
      for (const target of writeTargets) {
        expect(
          evaluateRtdbWrite(rulesRoot, baseDb, target.path, target.payload, actor),
          `Expected write DENY for ${actor?.uid ?? 'unauth'} on ${target.path}`,
        ).toBe(false);
      }
    }
  });
});
