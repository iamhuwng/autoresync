import type { ReadingV2Document, ReadingV2TaskGroup } from '../../../types/readingV2.types';
import { READING_V2_TASK_TAXONOMY, type ReadingV2CanonicalTaskType } from '../../../types/readingV2Taxonomy';
import { readReadingV2InstructionFacts } from '../../../services/reading-v2/readingV2InstructionTemplates.service';
import type { ReadingV2DerivedNumber } from '../../../services/reading-v2/readingV2Numbering.service';
import {
  getReadingV2SourceBankTargets,
  resolveReadingV2SourceBankRequirement,
  type ReadingV2AuthoringContext,
  type ReadingV2AuthoringSourceRecord,
} from '../../../services/reading-v2/readingV2AuthoringQuality.service';
import type { ReadingV2ReviewIssue } from '../../../services/reading-v2/readingV2ReviewIssueMapping.service';
import { getReadingV2BuildTaskTypeLabel, type ReadingV2BuildPassageSlot } from './readingV2StudioTaskMeta';

export type ReadingV2SourceResolutionKind =
  | 'add'
  | 'link'
  | 'interpret'
  | 'exclude'
  | 'restore-instruction'
  | 'confirm-passage-text'
  | 'question-range';

export interface ReadingV2SourceResolutionActionsProps {
  readonly issue: ReadingV2ReviewIssue;
  readonly document: ReadingV2Document;
  readonly authoringContext?: ReadingV2AuthoringContext;
  readonly sourceEvidence: readonly ReadingV2AuthoringSourceRecord[];
  readonly orderedTaskGroups: readonly ReadingV2TaskGroup[];
  readonly authoringNumbers: readonly ReadingV2DerivedNumber[];
  readonly passageSlots: readonly ReadingV2BuildPassageSlot[];
  readonly canEditPassageCollection: boolean;
  readonly saving: boolean;
  readonly onResolve: (issue: ReadingV2ReviewIssue, kind: ReadingV2SourceResolutionKind, selection: string | readonly string[]) => void;
}

const isBankIssueType = (type: string): boolean =>
  type === 'source-bank-missing' || type === 'source-bank-mismatch' || type === 'source-bank-association-invalid';

export function hasReadingV2SourceResolution(
  issue: ReadingV2ReviewIssue,
  authoringContext?: ReadingV2AuthoringContext,
): boolean {
  if (!authoringContext || issue.type === 'source-content-unbound') return false;
  if (issue.type === 'source-unavailable') return true;
  if (issue.action === 'exclude' && Boolean(issue.target.sourceRequirementId)) return true;
  if (isBankIssueType(issue.type)) return true;
  if ((issue.type === 'source-passage-incomplete' || issue.type === 'source-instruction-mismatch') && Boolean(issue.target.sourceRequirementId)) return true;
  if (issue.action === 'interpret' && Boolean(issue.target.taskGroupId)) return true;
  if (issue.action === 'edit' || (!issue.target.sourceRequirementId && issue.action === 'add')) return false;
  return Boolean(issue.target.sourceRequirementId && authoringContext.requirements.some((r) => r.requirementId === issue.target.sourceRequirementId));
}

export function ReadingV2SourceResolutionActions({
  issue,
  document,
  authoringContext,
  sourceEvidence,
  orderedTaskGroups,
  authoringNumbers,
  passageSlots,
  canEditPassageCollection,
  saving,
  onResolve,
}: ReadingV2SourceResolutionActionsProps) {
  if (!authoringContext || !hasReadingV2SourceResolution(issue, authoringContext)) return null;

  if (issue.type === 'source-unavailable') {
    return <p className="rv2-review-card-msg">The supplied source could not be loaded. Save your edits, then reopen this draft to load it again.</p>;
  }

  if (issue.action === 'exclude' && issue.target.sourceRequirementId) {
    const authored = issue.target.interactionId
      ? document.interactions[issue.target.interactionId]?.scoringRule.acceptableAnswers?.join(' / ') || 'Missing'
      : null;
    return (
      <div className="rv2-review-actions">
        {authored !== null ? <span className="rv2-review-card-msg">Authored answer: {authored}</span> : null}
        <button type="button" className="rv2-soft-btn is-xs is-primary" disabled={saving} onClick={() => onResolve(issue, 'exclude', '')}>
          {issue.target.interactionId ? 'Use authored answer' : 'This row is outside this test'}
        </button>
      </div>
    );
  }

  const requirement = authoringContext.requirements.find((item) => item.requirementId === issue.target.sourceRequirementId);
  const group = issue.target.taskGroupId ? document.taskGroups[issue.target.taskGroupId] : undefined;
  const source = requirement ? sourceEvidence.find((item) => item.sourceId === requirement.sourceId) : undefined;

  if (issue.type === 'source-passage-incomplete' && requirement) {
    return (
      <div className="rv2-review-actions">
        <button type="button" className="rv2-soft-btn is-xs is-primary" disabled={saving} onClick={() => onResolve(issue, 'confirm-passage-text', '')}>
          Keep current passage text
        </button>
      </div>
    );
  }

  const isBankIssue = isBankIssueType(issue.type);
  const expectedBankReq = requirement?.kind === 'bank' && source ? resolveReadingV2SourceBankRequirement(requirement, source) : requirement;
  const occupiedBankIds = new Set(
    authoringContext.requirements
      .filter((item) => item.kind === 'bank' && item.requirementId !== requirement?.requirementId)
      .map((item) => item.target?.taskGroupId)
      .filter((id): id is string => Boolean(id)),
  );
  const bankTargets = expectedBankReq?.kind === 'bank'
    ? getReadingV2SourceBankTargets(document, expectedBankReq).filter(
        ({ group: c }) => !occupiedBankIds.has(c.taskGroupId) || c.taskGroupId === issue.target.taskGroupId,
      )
    : [];

  const bankGroupLabel = (candidate: ReadingV2TaskGroup): string => {
    if (candidate.groupTitle?.trim()) return candidate.groupTitle.trim();
    const nums = candidate.interactionIds
      .map((id) => authoringNumbers.find((e) => e.interactionId === id)?.displayNumber)
      .filter((n): n is number => typeof n === 'number');
    if (!nums.length) return getReadingV2BuildTaskTypeLabel(candidate.officialTaskType);
    return nums[0] === nums[nums.length - 1] ? `Question ${nums[0]}` : `Questions ${nums[0]}-${nums[nums.length - 1]}`;
  };

  const exactBankTargets = bankTargets.filter(({ matchesSource }) => matchesSource);
  const bankAssociationNode = bankTargets.length > 0 ? (
    <div className="rv2-review-actions" aria-label="Answer bank association">
      {exactBankTargets.length === 1 ? (
        <button type="button" className="rv2-soft-btn is-xs is-primary" disabled={saving} onClick={() => onResolve(issue, 'link', exactBankTargets[0]!.group.taskGroupId)}>
          Link to {bankGroupLabel(exactBankTargets[0]!.group)}
        </button>
      ) : (
        <form className="rv2-review-actions" onSubmit={(e) => { e.preventDefault(); const sel = new FormData(e.currentTarget).get('bankTarget'); if (typeof sel === 'string' && sel) onResolve(issue, 'link', sel); }}>
          <select name="bankTarget" required defaultValue="" aria-label="Compatible question group">
            <option value="" disabled>Choose question group…</option>
            {bankTargets.map(({ group: c }) => <option key={c.taskGroupId} value={c.taskGroupId}>{bankGroupLabel(c)}</option>)}
          </select>
          <button type="submit" className="rv2-soft-btn is-xs is-outlined" disabled={saving}>Change association</button>
        </form>
      )}
    </div>
  ) : null;

  if (issue.type === 'source-bank-mismatch' && requirement && group) {
    const expected = expectedBankReq ?? requirement;
    const optionSets = group.optionSetRefs.map((id) => document.optionSets[id]).filter((e): e is NonNullable<typeof e> => Boolean(e));
    const totalOpts = optionSets.reduce((sum, os) => sum + os.options.length, 0);
    const expectedItems = expected.bankItems ?? [];
    let offset = 0;
    const rows = optionSets.map((os, index) => {
      const sourceChoices = expectedItems.length === totalOpts ? expectedItems.slice(offset, offset + os.options.length) : expectedItems;
      offset += os.options.length;
      const qLabel = authoringNumbers.find((e) => e.interactionId === group.interactionIds[index])?.label ?? `Question ${index + 1}`;
      return { qLabel, sourceChoices, currentChoices: os.options };
    });
    const canConfirm = Boolean(source && optionSets.length && optionSets.every((os) => {
      const labels = new Set(os.options.map((o) => o.label.trim().toLowerCase()));
      return os.options.length > 0 && labels.size === os.options.length && os.options.every((o) => o.label.trim() && o.text.trim());
    }));
    return (
      <div className="rv2-review-section">
        {bankAssociationNode}
        <table className="rv2-keys-table">
          <caption>Compare source and current answer choices</caption>
          <thead><tr><th scope="col">Question</th><th scope="col">Source choices</th><th scope="col">Current choices</th></tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.qLabel}>
                <th scope="row">{row.qLabel}</th>
                <td>{row.sourceChoices.length ? row.sourceChoices.map((c) => `${c.label}: ${c.text}`).join(' | ') : 'No source choices found'}</td>
                <td>{row.currentChoices.length ? row.currentChoices.map((c) => `${c.label}: ${c.text || 'Empty'}`).join(' | ') : 'No current choices'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <button type="button" className="rv2-soft-btn is-xs is-primary" disabled={saving || !canConfirm} onClick={() => onResolve(issue, 'interpret', '')}>
          Approve current answer bank
        </button>
      </div>
    );
  }

  if (isBankIssue && bankAssociationNode) return bankAssociationNode;
  if (issue.type === 'source-bank-association-invalid') {
    return <p className="rv2-review-card-msg">No compatible question group is available for this answer bank. Create or restore the matching group, then relink.</p>;
  }

  if (issue.type === 'source-instruction-mismatch' && issue.target.sourceRequirementId) {
    return (
      <div className="rv2-review-section">
        {group ? (
          <p className="rv2-review-card-msg">
            Current rules: {group.answerRule.wordLimit !== undefined ? `${group.answerRule.wordLimit} word(s). ` : ''}
            {group.answerRule.responseShape.kind === 'multi-select' ? `Choose ${group.answerRule.responseShape.selectionLimit} answers. ` : ''}
            {readReadingV2InstructionFacts(group.instructionBlocks.map((b) => b.text).join('\n')).numberAllowance === 'optional' ? 'One number may accompany the words. ' : ''}
            {group.answerRule.responseShape.kind === 'binary-judgement' ? `${group.answerRule.responseShape.vocabulary}. ` : ''}
          </p>
        ) : null}
        <div className="rv2-review-actions">
          <button type="button" className="rv2-soft-btn is-xs is-outlined" disabled={saving || !group} onClick={() => onResolve(issue, 'restore-instruction', '')}>Restore supplied rules</button>
          <button type="button" className="rv2-soft-btn is-xs is-primary" disabled={saving} onClick={() => onResolve(issue, 'interpret', '')}>Use current response rules</button>
        </div>
      </div>
    );
  }

  if (issue.action === 'interpret' && group) {
    return <button type="button" className="rv2-soft-btn is-xs is-primary" disabled={saving} onClick={() => onResolve(issue, 'interpret', '')}>Use this task type</button>;
  }

  if (!requirement) return null;

  const linkTargets = requirement.kind === 'passage'
    ? passageSlots.filter((p) => Boolean(p.stimulusId)).map((p) => ({ id: p.stimulusId!, label: `Passage ${p.passageNumber}: ${p.title || 'Untitled'}` }))
    : requirement.kind === 'bank' || requirement.kind === 'instruction'
      ? orderedTaskGroups.map((g) => ({ id: g.taskGroupId, label: g.groupTitle || getReadingV2BuildTaskTypeLabel(g.officialTaskType) }))
      : authoringNumbers
          .filter((n) => !requirement.sourceSectionId || document.taskGroups[document.interactions[n.interactionId]?.taskGroupId ?? '']?.sectionId === requirement.sourceSectionId)
          .flatMap((n) => Array.from({ length: document.interactions[n.interactionId]?.reviewLabel.answerSlotCount ?? 1 }, (_v, slot) => ({ id: `${n.interactionId}#slot:${slot}`, label: `Question ${n.displayNumber + slot}` })));

  return (
    <div className="rv2-review-section">
      {linkTargets.length > 0 ? (
        <form className="rv2-review-actions" onSubmit={(e) => { e.preventDefault(); const sel = new FormData(e.currentTarget).get('target'); if (typeof sel === 'string' && sel) onResolve(issue, 'link', sel); }}>
          <select name="target" required defaultValue="" aria-label="Link existing content">
            <option value="" disabled>Link existing…</option>
            {linkTargets.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
          <button type="submit" className="rv2-soft-btn is-xs is-outlined" disabled={saving}>Link</button>
        </form>
      ) : null}
      {requirement.kind !== 'bank' && (requirement.kind !== 'passage' || canEditPassageCollection) ? (
        <form className="rv2-review-actions" onSubmit={(e) => { e.preventDefault(); const sel = new FormData(e.currentTarget).get('destination'); onResolve(issue, 'add', typeof sel === 'string' ? sel : ''); }}>
          {requirement.kind !== 'passage' ? (
            <select name="destination" required defaultValue="" aria-label="Add questions to">
              <option value="" disabled>Choose question group or type…</option>
              <optgroup label="Existing question groups">
                {orderedTaskGroups.filter((g) => !requirement.sourceSectionId || g.sectionId === requirement.sourceSectionId).map((g) => (
                  <option key={g.taskGroupId} value={`group:${g.taskGroupId}`}>{g.groupTitle || getReadingV2BuildTaskTypeLabel(g.officialTaskType)}</option>
                ))}
              </optgroup>
              <optgroup label="New question group">
                {Object.keys(READING_V2_TASK_TAXONOMY).map((taskType) => (
                  <option key={taskType} value={`new:${taskType}`}>{getReadingV2BuildTaskTypeLabel(taskType as ReadingV2CanonicalTaskType)}</option>
                ))}
              </optgroup>
            </select>
          ) : null}
          <button type="submit" className="rv2-soft-btn is-xs is-primary" disabled={saving}>
            {requirement.kind === 'passage' ? 'Add passage' : 'Add questions'}
          </button>
        </form>
      ) : null}
      {source && ['question', 'answer-slot'].includes(requirement.kind) &&
      source.lineIndex.some((line) => requirement.lineIds.includes(line.lineId) && /Questions?\s+\d+\s*[-–—]\s*\d+/i.test(line.rawText)) ? (
        <form className="rv2-review-actions" onSubmit={(e) => { e.preventDefault(); const range = new FormData(e.currentTarget).get('sourceRange'); if (typeof range === 'string') onResolve(issue, 'question-range', range); }}>
          <input name="sourceRange" required pattern="[0-9]+-[0-9]+" placeholder="1-40" aria-label="Correct source question range" disabled={saving} />
          <button type="submit" className="rv2-soft-btn is-xs is-outlined" disabled={saving}>Correct source range</button>
        </form>
      ) : null}
    </div>
  );
}
