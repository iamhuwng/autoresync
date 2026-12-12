import type { Ref } from 'react';
import type { EnhancedTestResultRecord } from '@/types/results.types';
import { AcademicRecordMonthRows, AcademicRecordPaper, AcademicRecordSplit, AcademicRecordTrend } from './AcademicRecordPaper';
import {
  buildMonthGroupedHistoryItems,
  IELTS_SKILL_META,
  summarizeAcademicTrend,
  type buildAcademicProgramTrends,
  type IeltsSkillFilter,
} from './academicRecordSelectors';

export interface AcademicRecordIeltsLensProps {
  readonly results: readonly EnhancedTestResultRecord[];
  readonly attempts: readonly EnhancedTestResultRecord[];
  readonly trends: ReturnType<typeof buildAcademicProgramTrends>;
  readonly selectedSkill: IeltsSkillFilter;
  readonly onSelectSkill: (skill: IeltsSkillFilter) => void;
  readonly onOpenResult: (resultId: string) => void;
  readonly sheetRef: Ref<HTMLDivElement>;
  readonly selectedId: string | null;
}

export function AcademicRecordIeltsLens({
  results, attempts, trends, selectedSkill, onSelectSkill, onOpenResult, sheetRef, selectedId,
}: AcademicRecordIeltsLensProps) {
  const groups = buildMonthGroupedHistoryItems({ results, bookRows: [], track: 'ielts', skill: selectedSkill });
  const title = IELTS_SKILL_META.find((item) => item.skill === selectedSkill)?.label;
  return (
    <AcademicRecordSplit label="IELTS skill filters" filters={
      <>
      <p className="student-rec__anchor-label">Report card · IELTS bands</p>
      <div className="student-rec__programs student-rec__filter-strip" role="group" aria-label="Filter by IELTS skill">
        <AcademicRecordTrend label="All skills" trend={summarizeAcademicTrend(attempts, 'ielts')} pressed={selectedSkill === 'all'} onClick={() => onSelectSkill('all')} />
        {IELTS_SKILL_META.map(({ skill, label }) => {
          const trend = trends.find((item) => item.key === skill);
          return trend && (
            <AcademicRecordTrend key={skill} label={label} trend={trend} pressed={selectedSkill === skill}
              onClick={() => onSelectSkill(selectedSkill === skill ? 'all' : skill)} testId={`ielts-skill-tile-${skill}`} />
          );
        })}
      </div>
      </>
    }>
      <AcademicRecordPaper title={title ? `${title} results` : 'IELTS results'} count={groups.reduce((sum, group) => sum + group.entries.length, 0)} sheetRef={sheetRef}>
        <AcademicRecordMonthRows groups={groups} prefix="ielts" selectedId={selectedId}
          onOpen={(entry) => { if (entry.kind === 'assessment') onOpenResult(entry.resultId); }}
          emptyTitle="No IELTS results yet" emptyMessage="IELTS assessments in the selected skill and period will appear here." />
      </AcademicRecordPaper>
    </AcademicRecordSplit>
  );
}
