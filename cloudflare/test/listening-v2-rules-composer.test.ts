import { describe, expect, it } from 'vitest';
import databaseRules from '../../database.rules.json';
import {
  composeListeningV2Rules,
  hasBalancedParentheses,
  LISTENING_V2_RULES_COMPOSER_VERSION,
} from '../src/upload-worker/listening-rules/listening-v2-rules-composer';

function collectRuleStrings(node: unknown, path = '', out: Array<[string, string]> = []): Array<[string, string]> {
  if (typeof node === 'string') {
    out.push([path, node]);
    return out;
  }
  if (!node || typeof node !== 'object' || Array.isArray(node)) return out;
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    collectRuleStrings(value, path ? `${path}/${key}` : key, out);
  }
  return out;
}

describe('Listening V2 deterministic RTDB rules composer', () => {
  it('composes idempotently and matches database.rules.json byte-for-byte', () => {
    const composed = composeListeningV2Rules(databaseRules);
    const recomposed = composeListeningV2Rules(composed);

    expect(LISTENING_V2_RULES_COMPOSER_VERSION).toBe('lisv2-m5b-v1');
    expect(recomposed).toEqual(composed);
    expect(composed).toEqual(databaseRules);
  });

  it('produces balanced parentheses, zero numChildren, and zero legacy _part_ clauses', () => {
    const composed = composeListeningV2Rules(databaseRules);
    const allStrings = collectRuleStrings(composed.rules);

    for (const [location, expr] of allStrings) {
      expect(hasBalancedParentheses(expr), `Unbalanced parentheses at ${location}`).toBe(true);
      expect(expr.includes('_part_'), `Legacy _part_ sniff found at ${location}`).toBe(false);
    }

    const lisv2Strings = collectRuleStrings(composed.rules.listening_v2, 'listening_v2');
    for (const [location, expr] of lisv2Strings) {
      expect(expr.includes('numChildren'), `numChildren forbidden at ${location}`).toBe(false);
    }
  });

  it('enforces M5B invariants: validated Course placements, lcs m4_submit/m5_start/m5_submit, active lock, attempt pins, lp ops, carry-forward, and immutable kind', () => {
    const rules = databaseRules.rules as Record<string, any>;
    const rootValidate = String(rules['.validate']);

    expect(rootValidate).toContain("auth.token.lp.op === 'publish'");
    expect(rootValidate).toContain("auth.token.lp.op === 'archive'");
    expect(rootValidate).toContain("auth.token.lp.op === 'restore'");
    expect(rootValidate).toContain("auth.token.lp.op === 'upgrade_ref'");
    expect(rootValidate).toContain("auth.token.lp.op === 'clone'");
    expect(rootValidate).toContain("auth.token.lcs.op === 'm4_submit'");
    expect(rootValidate).toContain("auth.token.lcs.op === 'm5_start'");
    expect(rootValidate).toContain("auth.token.lcs.op === 'm5_submit'");
    expect(rootValidate).toContain("data.child('listening_v2/drafts').child(auth.token.lp.id).child('revision').val() === auth.token.lp.rev");

    const courseMatValidate = String(rules.course_materials.$materialId['.validate']);
    expect(courseMatValidate).toContain("newData.child('placementPinRuleVersion').val() === 2");
    expect(courseMatValidate).toContain("newData.child('publicAudioEligible').isBoolean()");
    expect(courseMatValidate).toContain("data.child('placementPinRuleVersion').val() >= 2");
    expect(String(rules.listening_v2.versions.$versionId.partRefs.$refIndex['.validate'])).toContain("partRefSummary/4/partMaterialId");
    expect(String(rules.listening_v2.material_metadata.$testId['.validate'])).toContain("everPublicVersionIds");
    expect(String(rules.listening_v2.course_draft_claims.$placementId.$studentId.$draftSubmissionId['.write'])).toContain("!data.exists()");
    expect(String(rules.listening_v2.course_draft_claims.$placementId.$studentId.$draftSubmissionId['.write'])).toContain("auth.token.lcs.op === 'm5_start'");
    expect(String(rules.listening_v2.course_active_attempts.$placementId.$studentId['.write'])).toContain("auth.token.lcs.op === 'm5_start'");
    expect(String(rules.listening_v2.course_active_attempts.$placementId.$studentId['.write'])).toContain("auth.token.lcs.op === 'm5_submit'");
    expect(String(rules.listening_v2.course_attempt_pins.$placementId.$studentId.$attemptId['.validate'])).toContain("newData.child('status').val() === 'completed'");
    expect(String(rules.test_results.$resultId['.write'])).toContain("auth.token.lcs.op === 'm4_submit'");
    expect(String(rules.test_results.$resultId['.write'])).toContain("auth.token.lcs.op === 'm5_submit'");
    expect(String(rules.test_results_by_course.$courseId.$studentId.$resultId['.write'])).toContain("auth.token.lcs.op === 'm5_submit'");
    expect(String(rules.teacher_result_keys.$teacherId.$resultId['.write'])).toContain("auth.token.lcs.op === 'm5_submit'");
    expect(rules.material_catalog.material_archive_indexes.by_owner.$ownerId['listening-v2-part']).toBeDefined();
  });
});
