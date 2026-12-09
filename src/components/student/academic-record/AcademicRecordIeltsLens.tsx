import React, { useMemo, useState } from 'react';
import type { EnhancedTestResultRecord } from '@/types/results.types';
import { StudentSectionState } from '../ui';
import { AcademicRecordResultRow } from './AcademicRecordResultRow';
import {
  buildIeltsSkillSummaries,
  buildResultSubtitle,
  formatNativeResultScore,
  getIeltsSkill,
  getResultSigil,
  IELTS_SKILL_META,
  type IeltsSkillFilter,
} from './academicRecordSelectors';

export interface AcademicRecordIeltsLensProps {
  readonly results: readonly EnhancedTestResultRecord[];
  readonly selectedSkill: IeltsSkillFilter;
  readonly onSelectSkill: (skill: IeltsSkillFilter) => void;
  readonly onOpenResult: (resultId: string) => void;
}

const INITIAL_PAGE_SIZE = 10;

export const AcademicRecordIeltsLens: React.FC<AcademicRecordIeltsLensProps> = ({
  results,
  selectedSkill,
  onSelectSkill,
  onOpenResult,
}) => {
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_PAGE_SIZE);

  const skillTiles = useMemo(() => buildIeltsSkillSummaries(results), [results]);

  const filteredResults = useMemo(() => {
    if (selectedSkill === 'all') return results;
    return results.filter((result) => getIeltsSkill(result) === selectedSkill);
  }, [results, selectedSkill]);

  const visibleResults = filteredResults.slice(0, visibleLimit);
  const activeSkillLabel = selectedSkill === 'all'
    ? 'IELTS results'
    : `${IELTS_SKILL_META.find((item) => item.skill === selectedSkill)?.label ?? 'IELTS'} results`;

  const handleToggleSkill = (skill: IeltsSkillFilter) => {
    setVisibleLimit(INITIAL_PAGE_SIZE);
    onSelectSkill(selectedSkill === skill ? 'all' : skill);
  };

  return (
    <section aria-labelledby="rec-ielts-heading">
      <div className="student-rec__skill-tiles" role="group" aria-label="IELTS skill filters">
        {skillTiles.map((tile) => {
          const isSelected = selectedSkill === tile.skill;
          const metaParts = [
            `${tile.assessmentCount} ${tile.assessmentCount === 1 ? 'assessment' : 'assessments'}`,
            tile.bestBand !== null ? `Best ${tile.bestBand.toFixed(1)}` : null,
            tile.pendingCount > 0 ? `${tile.pendingCount} pending` : null,
          ].filter(Boolean);

          return (
            <button
              key={tile.skill}
              type="button"
              className="student-rec__skill-tile"
              aria-pressed={isSelected}
              onClick={() => handleToggleSkill(tile.skill)}
              data-testid={`ielts-skill-tile-${tile.skill}`}
            >
              <span className="student-rec__skill-name">
                <span className="student-rec__skill-symbol" aria-hidden="true">
                  {tile.symbol}
                </span>
                {tile.label}
              </span>
              <span className="student-rec__skill-band">
                {tile.avgBand !== null ? tile.avgBand.toFixed(1) : '—'}
                <small>Avg band</small>
              </span>
              <span className="student-rec__skill-meta">{metaParts.join(' · ')}</span>
            </button>
          );
        })}
      </div>

      <div className="student-rec__ielts-head">
        <h2 id="rec-ielts-heading">{activeSkillLabel}</h2>
        <span className="student-rec__ielts-count">
          {filteredResults.length} {filteredResults.length === 1 ? 'assessment' : 'assessments'}
        </span>
        <button
          type="button"
          className="student-rec__filter-chip"
          aria-pressed={selectedSkill === 'all'}
          onClick={() => {
            setVisibleLimit(INITIAL_PAGE_SIZE);
            onSelectSkill('all');
          }}
        >
          All skills
        </button>
      </div>

      {visibleResults.length === 0 ? (
        <StudentSectionState
          kind="empty"
          title="No IELTS results yet"
          message={
            selectedSkill === 'all'
              ? 'Completed IELTS Reading, Listening, Writing, and Speaking assessments will appear here.'
              : 'No assessments recorded for this skill in the selected period.'
          }
        />
      ) : (
        <>
          <div className="student-rec__list">
            {visibleResults.map((result) => {
              const { sigil, tone } = getResultSigil(result);
              return (
                <AcademicRecordResultRow
                  key={result.resultId}
                  title={result.testTitle || 'IELTS Assessment'}
                  subtitle={buildResultSubtitle(result)}
                  sigil={sigil}
                  sigilTone={tone}
                  score={formatNativeResultScore(result)}
                  onClick={() => onOpenResult(result.resultId)}
                  testId={`ielts-row-${result.resultId}`}
                />
              );
            })}
          </div>
          {filteredResults.length > visibleLimit && (
            <div style={{ marginTop: 8 }}>
              <button
                type="button"
                className="student-rec__quiet-link"
                onClick={() => setVisibleLimit((prev) => prev + INITIAL_PAGE_SIZE)}
              >
                Show more results ›
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
};
