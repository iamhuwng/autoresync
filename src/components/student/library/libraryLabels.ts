import type { MaterialCatalogMaterialKind } from '../../../types/materialCatalog.types';
import type { StudentPracticePublicBookQueryInput } from '../../../constants/routeQuerySchemas';
import type {
  StudentMaterialSearchFacets,
  StudentMaterialSearchItem,
  StudentMaterialSearchSort,
} from '../../../services/studentMaterialSearch.service';

export interface MaterialFamilyQuickFilter {
  readonly id: string;
  readonly label: string;
  readonly materialKinds: readonly MaterialCatalogMaterialKind[];
}

export const MATERIAL_FAMILY_QUICK_FILTERS: readonly MaterialFamilyQuickFilter[] = [
  { id: 'all', label: 'All', materialKinds: [] },
  { id: 'reading', label: 'Reading', materialKinds: ['full-test'] },
  {
    id: 'listening',
    label: 'Listening',
    materialKinds: ['listening-v2-full-test', 'listening-v2-part', 'listening-part'],
  },
  { id: 'writing', label: 'Writing', materialKinds: ['writing-prompt'] },
  { id: 'thcs', label: 'THCS Tests', materialKinds: ['thcs-thpt-test'] },
  { id: 'books', label: 'Books', materialKinds: ['book'] },
  {
    id: 'practice',
    label: 'Grammar & Vocab',
    materialKinds: ['grammar-worksheet', 'vocabulary-set', 'interactive-activity'],
  },
];

export const SORT_OPTIONS: ReadonlyArray<{
  readonly value: StudentMaterialSearchSort;
  readonly label: string;
}> = [
  { value: 'best_match', label: 'Best match' },
  { value: 'recently_practiced', label: 'Recently practiced' },
  { value: 'title_asc', label: 'Title A–Z' },
  { value: 'shortest_first', label: 'Shortest first' },
];

export function formatMaterialKindLabel(kind: MaterialCatalogMaterialKind): string {
  switch (kind) {
    case 'full-test':
      return 'Reading Test';
    case 'listening-v2-full-test':
      return 'Listening Test';
    case 'listening-v2-part':
    case 'listening-part':
      return 'Listening Part';
    case 'writing-prompt':
      return 'Writing';
    case 'thcs-thpt-test':
      return 'THCS Test';
    case 'book':
      return 'Book';
    case 'vocabulary-set':
      return 'Vocabulary';
    case 'grammar-worksheet':
      return 'Grammar';
    case 'interactive-activity':
      return 'Activity';
    case 'reading-passage':
      return 'Passage';
    default:
      return 'Practice';
  }
}

export function formatSkillLabel(skillId?: string): string {
  switch ((skillId ?? '').toLowerCase()) {
    case 'reading':
      return 'Reading';
    case 'listening':
      return 'Listening';
    case 'writing':
      return 'Writing';
    case 'speaking':
      return 'Speaking';
    case 'grammar':
      return 'Grammar';
    case 'vocabulary':
      return 'Vocabulary';
    default:
      return skillId ? skillId.charAt(0).toUpperCase() + skillId.slice(1) : '';
  }
}

export function formatExamTypeLabel(examType?: string): string {
  switch ((examType ?? '').toLowerCase()) {
    case 'ielts':
      return 'IELTS';
    case 'thcs':
      return 'THCS';
    case 'general':
      return 'General';
    default:
      return examType ? examType.toUpperCase() : '';
  }
}

export function getFamilyToneClass(item: StudentMaterialSearchItem): string {
  if (item.materialKind === 'book') return 'student-lib-tone--apricot';
  if (item.skillId === 'writing' || item.materialKind === 'writing-prompt') return 'student-lib-tone--rose';
  if (item.examType === 'thcs' || item.materialKind === 'thcs-thpt-test') return 'student-lib-tone--honey';
  if (item.skillId === 'listening') return 'student-lib-tone--lavender';
  return 'student-lib-tone--sage';
}

export function formatHistoryCue(item: StudentMaterialSearchItem): string | null {
  const history = item.studentHistory;
  if (!history || history.attemptCount <= 0) return null;
  if (typeof history.bestScore === 'number' && history.bestScore > 0) {
    return `Best ${Math.round(history.bestScore)}%`;
  }
  if (history.lastPracticed) {
    const formatted = new Date(history.lastPracticed).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    });
    return `Practiced ${formatted}`;
  }
  return `${history.attemptCount} ${history.attemptCount === 1 ? 'attempt' : 'attempts'}`;
}

export function formatDurationOrQuestions(item: StudentMaterialSearchItem): string {
  const parts: string[] = [];
  if (item.materialKind === 'book') {
    if (typeof item.physicalPageCount === 'number' && item.physicalPageCount > 0) {
      parts.push(`${item.physicalPageCount} pages`);
    }
    return parts.join(' · ') || 'Study book';
  }
  if (typeof item.questionCount === 'number' && item.questionCount > 0) {
    parts.push(`${item.questionCount} ${item.questionCount === 1 ? 'question' : 'questions'}`);
  }
  if (typeof item.durationMinutes === 'number' && item.durationMinutes > 0) {
    parts.push(`${item.durationMinutes} min`);
  }
  return parts.join(' · ');
}

export interface ActiveFilterChip {
  readonly key: string;
  readonly group: keyof StudentMaterialSearchFacets;
  readonly value: string | number;
  readonly label: string;
}

export function buildActiveFilterChips(facets: StudentMaterialSearchFacets): ActiveFilterChip[] {
  const chips: ActiveFilterChip[] = [];

  for (const examType of facets.examTypes ?? []) {
    chips.push({
      key: `exam:${examType}`,
      group: 'examTypes',
      value: examType,
      label: formatExamTypeLabel(examType),
    });
  }

  for (const skill of facets.skillIds ?? []) {
    chips.push({
      key: `skill:${skill}`,
      group: 'skillIds',
      value: skill,
      label: formatSkillLabel(skill),
    });
  }

  for (const kind of facets.materialKinds ?? []) {
    chips.push({
      key: `kind:${kind}`,
      group: 'materialKinds',
      value: kind,
      label: formatMaterialKindLabel(kind),
    });
  }

  for (const grade of facets.gradeLevels ?? []) {
    chips.push({
      key: `grade:${grade}`,
      group: 'gradeLevels',
      value: grade,
      label: `Grade ${grade}`,
    });
  }

  return chips;
}

export function countActiveFacetSelections(facets: StudentMaterialSearchFacets): number {
  return (
    (facets.examTypes?.length ?? 0)
    + (facets.skillIds?.length ?? 0)
    + (facets.materialKinds?.length ?? 0)
    + (facets.gradeLevels?.length ?? 0)
  );
}

export interface PublicBookLaunchTarget {
  readonly materialId: string;
  readonly query: StudentPracticePublicBookQueryInput;
}

export function buildPublicBookLaunchTarget(bookId: string): PublicBookLaunchTarget {
  return {
    materialId: bookId,
    query: {
      bookSurface: 'public',
      bookId,
    },
  };
}
