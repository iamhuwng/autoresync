import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const dir = path.dirname(fileURLToPath(import.meta.url));
const bundlePath = path.resolve(dir, '../../cloudflare/notification-release/notification-command-active.mjs');

describe('notification-command-active.mjs Rule 9 class-status & term-expiry audit', () => {
  const source = readFileSync(bundlePath, 'utf8');
  const lines = source.split('\n');

  const findWindow = (anchorRegex: RegExp, before = 2, after = 12): string => {
    const idx = lines.findIndex((line) => anchorRegex.test(line));
    expect(idx, `Expected bundle anchor matching ${anchorRegex}`).toBeGreaterThanOrEqual(0);
    return lines.slice(Math.max(0, idx - before), Math.min(lines.length, idx + after)).join('\n');
  };

  it('keeps exactly 6 result-family class-status sites using term-aware active || (completed && hasTerm)', () => {
    const termAwareLines = lines
      .map((line, idx) => ({ line: idx + 1, text: line.trim() }))
      .filter(({ text }) =>
        /(?:status|classStatus) === "active" \|\| \((?:status|classStatus) === "completed" && hasTerm\)/.test(text)
      );

    expect(termAwareLines).toHaveLength(6);

    // 1. homework-notification.ts (~line 2646)
    const homeworkNotifWindow = findWindow(/db\.read\(`\$\{path2\}\/status`\)/);
    expect(homeworkNotifWindow).toContain('db.read(`${path2}/term`, true)');
    expect(homeworkNotifWindow).toContain('status === "active" || (status === "completed" && hasTerm)');

    // 2. ordinary-rtdb-notifications.ts course_material / shared solo (~line 2957)
    const ordinaryResultWindow = findWindow(/db\.read\(`\$\{classBase\}\/courseId`\)/);
    expect(ordinaryResultWindow).toContain('db.read(`${classBase}/term`)');
    expect(ordinaryResultWindow).toContain('classStatus === "active" || (classStatus === "completed" && hasTerm)');

    // 3. homework-result-authority.ts (~line 3563)
    const homeworkAuthorityWindow = findWindow(/database\.read\(`classes\/\$\{classTargetId\}\/status`\)/);
    expect(homeworkAuthorityWindow).toContain('database.read(`classes/${classTargetId}/term`)');
    expect(homeworkAuthorityWindow).toContain('classStatus === "active" || (classStatus === "completed" && hasTerm)');

    // 4. writing-product.ts classAccess (~line 3680)
    const writingProductWindow = findWindow(/store\.rtdb\(`classes\/\$\{classId\}\/status`\)/);
    expect(writingProductWindow).toContain('store.rtdb(`classes/${classId}/term`)');
    expect(writingProductWindow).toContain('status === "active" || (status === "completed" && hasTerm)');

    // 5. notification-firestore-bridge.ts (~line 4439) & 6. qualified.js (~line 9315)
    const encodedClassStatusIdxs = lines
      .map((line, idx) => (/read\(`classes\/\$\{encodeURIComponent\(classId\)\}\/status`\)/.test(line) ? idx : -1))
      .filter((idx) => idx >= 0);
    expect(encodedClassStatusIdxs).toHaveLength(2);
    for (const idx of encodedClassStatusIdxs) {
      const windowText = lines.slice(idx, idx + 8).join('\n');
      expect(windowText).toContain('read(`classes/${encodeURIComponent(classId)}/term`)');
      expect(windowText).toContain('status === "active" || (status === "completed" && hasTerm)');
    }
  });

  it('keeps the 3 membership/class-action sites active-only and enforces endAtMs term-expiry on performClassAction', () => {
    // 1. ordinary-rtdb-notifications join-pending (~line 3033)
    const joinPendingWindow = findWindow(/if \(action === "join-pending"\)/, 0, 5);
    expect(joinPendingWindow).toContain('classStatus !== "active"');
    expect(joinPendingWindow).not.toContain('completed');

    // 2. ordinary-rtdb-notifications direct-add / approve (~line 3073)
    const directAddApproveWindow = findWindow(/if \(action === "direct-add" \|\| action === "approve"\)/, 0, 5);
    expect(directAddApproveWindow).toContain('classStatus !== "active"');
    expect(directAddApproveWindow).not.toContain('completed');

    // 3. performClassAction (~line 7077) — active-only + endAtMs term-expiry guard
    const classActionWindow = findWindow(/var performClassAction =/, 0, 16);
    expect(classActionWindow).toContain('classData.status !== "active"');
    expect(classActionWindow).toContain('endAtMs');
    expect(classActionWindow).toContain('termExpired');
    expect(classActionWindow).not.toContain('"completed"');
  });

  it('has zero unexpected remaining raw class-status === active checks outside the audited 6+3 buckets', () => {
    const remainingActiveOnlyClassChecks = lines
      .map((line, idx) => ({ line: idx + 1, text: line.trim() }))
      .filter(({ text }) =>
        /(?:classStatus|classData\.status) !== "active"/.test(text)
      );
    // Exactly the 3 membership/class-action lines (join-pending, direct-add/approve, performClassAction)
    expect(remainingActiveOnlyClassChecks).toHaveLength(3);
  });
});
