import { describe, expect, it } from 'vitest';
import { tryAutoHealListeningV2RawJson } from './listeningV2ImportAutoHeal';
import { buildEscalatingRepairRequest, buildListeningV2PartBriefing, classifyListeningV2PartFailure } from './listeningV2ImportRecovery';
import type { ListeningV2ImportPartCheckpoint } from './listeningV2ImportSession';

const base = (extra: Partial<ListeningV2ImportPartCheckpoint> = {}): ListeningV2ImportPartCheckpoint => ({
  partNumber: 1, sourceText: 'Questions 1-2: read the notes and complete the answers.', status: 'failed', attempts: 1, ...extra,
});

describe('Listening V2 adaptive recovery', () => {
  it('heals only unambiguous structural omissions before strict parsing', () => {
    const raw = JSON.stringify({ schema: 'lisv2-import-v1', parts: [{ partNumber: 1, groups: [{ taskType: 'note-completion', instructions: 'x', notesTitle: 'x', blocks: [{ kind: 'TITLE', text: '{{1}}', indent: '9' }] }] }] });
    const healed = tryAutoHealListeningV2RawJson(raw);
    expect(healed?.repairs.length).toBeGreaterThan(0);
    expect(JSON.parse(healed!.healedJson).parts[0].groups[0].blocks[0]).toMatchObject({ kind: 'bullet', indent: 2, template: '{{1}}' });
  });

  it('does not coerce null note fields', () => {
    const raw = JSON.stringify({ schema: 'lisv2-import-v1', parts: [{ partNumber: 1, groups: [{ taskType: 'note-completion', blocks: [{ kind: ['bullet'], indent: null }] }] }] });
    expect(tryAutoHealListeningV2RawJson(raw)).toBeNull();
  });

  it('builds a bounded clean-slate request without previous output', () => {
    const result = buildEscalatingRepairRequest({ partNumber: 1, issues: [], errorCode: 'invalid_note_block', errorMessage: 'bad', strategy: 'clean-slate-rebuild', previousRawOutput: 'secret prose' });
    expect(result.previousOutput).toBeUndefined();
    expect(result.repairErrors.every((line) => line.length <= 280)).toBe(true);
  });

  it('briefs a second failure as an alternate rebuild with one retry left', () => {
    const checkpoint = base({ retriesUsed: 1, lastStrategy: 'targeted-repair', errorCode: 'invalid_note_block' });
    const briefing = buildListeningV2PartBriefing(checkpoint, { readyCount: 2, totalParts: 4 });
    expect(classifyListeningV2PartFailure(checkpoint)).toBe('layout_schema');
    expect(briefing.nextStrategy).toBe('clean-slate-rebuild');
    expect(briefing.retriesRemaining).toBe(1);
    expect(briefing.triedSummary).toContain('will not send those Parts again');
  });
});
