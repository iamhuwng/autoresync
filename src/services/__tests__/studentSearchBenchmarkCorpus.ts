/**
 * Frozen Student Search Benchmark Corpus — PRD 0064 (Phase 0 / Task 0.2, Q139)
 *
 * Representative LuyenTap catalogue fixture covering:
 * - MaterialSummary v1 projections (Reading V2, Listening V2, Writing, THCS, Books, Activities)
 * - PublicBookCatalogReadiness / MaterialBookPublicProjection entries (with & without coverUrl)
 * - Legacy public tests & ineligible/unauthorized records (private, homework-only, draft,
 *   archived, retired/removed, pending-review, rejected, broken refs, unready projections)
 *
 * Covers all 10 Search Benchmark Corpus Gate categories in
 * documentation/tasks/PRD0064/acceptance-criteria-and-verification-matrix.md (§2).
 */

import type { MaterialCatalogMaterialKind } from '../../types/materialCatalog.types';
import type {
  MaterialSummaryLifecycleState,
  MaterialSummaryVisibility,
} from '../materialCatalog/materialSummaryPort.service';

export type BenchmarkCategory =
  | 'exact_title_edition_id'
  | 'partial_and_prefix'
  | 'vietnamese_diacritic_insensitive'
  | 'abbreviations_and_aliases'
  | 'single_edit_typo'
  | 'numeric_edition_grade_protection'
  | 'combined_or_and_facets'
  | 'catalogue_depth_beyond_page1'
  | 'security_publication_boundary'
  | 'stale_response_and_error_hygiene';

export const BENCHMARK_CATEGORIES: readonly BenchmarkCategory[] = [
  'exact_title_edition_id',
  'partial_and_prefix',
  'vietnamese_diacritic_insensitive',
  'abbreviations_and_aliases',
  'single_edit_typo',
  'numeric_edition_grade_protection',
  'combined_or_and_facets',
  'catalogue_depth_beyond_page1',
  'security_publication_boundary',
  'stale_response_and_error_hygiene',
] as const;

export type CorpusSourceKind =
  | 'material_summary'
  | 'public_book_readiness'
  | 'public_book_projection_restricted'
  | 'legacy_public_test';

export interface BenchmarkCatalogueItem {
  readonly id: string;
  readonly materialId: string;
  readonly producerId?: string;
  readonly materialKind: MaterialCatalogMaterialKind;
  readonly sourceKind: CorpusSourceKind;
  readonly title: string;
  readonly description?: string;
  readonly visibility: MaterialSummaryVisibility;
  readonly lifecycleState: MaterialSummaryLifecycleState;
  readonly skillId?: 'reading' | 'listening' | 'writing' | 'speaking' | 'grammar' | 'vocabulary';
  readonly examType?: 'ielts' | 'thcs' | 'general';
  readonly gradeLevel?: number;
  readonly tags: readonly string[];
  readonly series?: string;
  readonly authors?: readonly string[];
  readonly coverUrl?: string;
  readonly bookVisibility?:
    | 'private'
    | 'public-library-pending-review'
    | 'public-library-published'
    | 'public-library-rejected';
  readonly hasStudentSafeProjection?: boolean;
  readonly studentSafeProjectionReady?: boolean;
  readonly deliveryProjectionReady?: boolean;
  readonly sourceSnapshotVersionId?: string;
  readonly hasBrokenRefs?: boolean;
  readonly homeworkOnly?: boolean;
  readonly retiredLegacy?: boolean;
  readonly questionCount?: number;
  readonly durationMinutes?: number;
  readonly physicalPageCount?: number;
  readonly updatedAt: string;
}

export interface BenchmarkFacetFilter {
  readonly skillIds?: readonly string[];
  readonly examTypes?: readonly string[];
  readonly materialKinds?: readonly MaterialCatalogMaterialKind[];
  readonly gradeLevels?: readonly number[];
}

export interface BenchmarkExpectedFacetCounts {
  readonly totalMatches: number;
  readonly bySkill?: Readonly<Record<string, number>>;
  readonly byExamType?: Readonly<Record<string, number>>;
  readonly byMaterialKind?: Readonly<Record<string, number>>;
  readonly byGradeLevel?: Readonly<Record<number, number>>;
}

export interface BenchmarkQueryCase {
  readonly id: string;
  readonly category: BenchmarkCategory;
  readonly query: string;
  readonly facets?: BenchmarkFacetFilter;
  readonly expectedIds: readonly string[];
  readonly expectedTop1Id?: string;
  readonly expectedInTop3Ids?: readonly string[];
  readonly expectedFacetCounts?: BenchmarkExpectedFacetCounts;
  readonly forbiddenIds?: readonly string[];
  readonly expectedOrderingPairs?: readonly (readonly [string, string])[];
  readonly simulationMode?: 'stale_earlier_response' | 'backend_failure' | 'access_revoked';
  readonly expectedUiState?: 'results' | 'no_results' | 'error' | 'cleared';
  readonly notes: string;
}

/**
 * Canonical student-discoverable eligibility rule matching PRD 0064 §5.2,
 * database.rules.json, publicBookCatalogReadiness.service.ts, and materialDiscoveryService.ts
 * (fail-closed on missing readiness flags, missing Reading V2 snapshot IDs, and restricted projections).
 */
export function isCorpusItemStudentDiscoverable(item: BenchmarkCatalogueItem): boolean {
  if (item.sourceKind === 'public_book_projection_restricted') return false;
  if (item.visibility !== 'public') return false;
  if (item.lifecycleState !== 'active') return false;
  if (item.homeworkOnly === true) return false;
  if (item.retiredLegacy === true) return false;
  if (item.hasBrokenRefs === true) return false;
  if (item.materialKind === 'draft') return false;
  if (item.sourceKind === 'material_summary') {
    if (item.studentSafeProjectionReady !== true) return false;
    if (item.deliveryProjectionReady !== true) return false;
    if (item.producerId === 'reading-v2-full-test') {
      if (item.hasStudentSafeProjection !== true) return false;
      if (!item.sourceSnapshotVersionId?.trim()) return false;
    }
  } else if (item.sourceKind === 'public_book_readiness') {
    if (item.materialKind !== 'book') return false;
    if (typeof item.physicalPageCount !== 'number' || item.physicalPageCount < 1) return false;
  } else {
    if (item.studentSafeProjectionReady === false) return false;
    if (item.deliveryProjectionReady === false) return false;
  }
  if (item.materialKind === 'book' && item.bookVisibility !== 'public-library-published') {
    return false;
  }
  return true;
}

const ts = (day: number): string => `2026-11-${String(day).padStart(2, '0')}T09:00:00.000Z`;

type ItemSeed = Partial<BenchmarkCatalogueItem> &
  Pick<BenchmarkCatalogueItem, 'id' | 'materialKind' | 'title' | 'tags'> & { readonly day: number };

function item(seed: ItemSeed): BenchmarkCatalogueItem {
  const { day, ...rest } = seed;
  const sourceKind: CorpusSourceKind = rest.sourceKind ?? 'material_summary';
  const isReadingV2 =
    sourceKind === 'material_summary' &&
    rest.materialKind === 'full-test' &&
    rest.skillId === 'reading';
  return {
    materialId: rest.id,
    sourceKind,
    ...(isReadingV2
      ? {
          producerId: 'reading-v2-full-test',
          hasStudentSafeProjection: true,
          sourceSnapshotVersionId: `snap-${rest.id}`,
        }
      : {}),
    visibility: 'public',
    lifecycleState: 'active',
    ...(sourceKind === 'public_book_readiness'
      ? {}
      : {
          studentSafeProjectionReady: true,
          deliveryProjectionReady: true,
        }),
    updatedAt: ts(day),
    ...rest,
  };
}

/**
 * 39 representative catalogue items:
 * - 28 eligible student-discoverable items (exceeding the 12-item page-1 window)
 * - 1 duplicate-identity projection sharing `(full-test, cam18-r2)` (LB-2 deduplication)
 * - 10 unauthorized / ineligible records (private, homework-only, draft, archived,
 *   removed, pending-review book, rejected book, broken refs, unready projection, retired V1)
 */
export const STUDENT_SEARCH_BENCHMARK_ITEMS: readonly BenchmarkCatalogueItem[] = [
  // Page 1 eligible items (#1–#12)
  item({
    id: 'cam18-r2', day: 28, materialKind: 'full-test', skillId: 'reading', examType: 'ielts',
    title: 'Cambridge IELTS 18 Reading Test 2', series: 'Cambridge IELTS', questionCount: 40, durationMinutes: 60,
    description: 'Academic reading test covering Stonehenge, Living with AI, and An Ideal City.',
    tags: ['ielts', 'cambridge', 'reading-v2', 'academic', 'ai', 'environment'],
  }),
  item({
    id: 'cam18-r3', day: 27, materialKind: 'full-test', skillId: 'reading', examType: 'ielts',
    title: 'Cambridge IELTS 18 Reading Test 3', series: 'Cambridge IELTS', questionCount: 40, durationMinutes: 60,
    description: 'Academic reading test on materials science, steam engines, and space exploration.',
    tags: ['ielts', 'cambridge', 'reading-v2', 'science'],
  }),
  item({
    id: 'cam17-r2', day: 26, materialKind: 'full-test', skillId: 'reading', examType: 'ielts',
    title: 'Cambridge IELTS 17 Reading Test 2', series: 'Cambridge IELTS', questionCount: 40, durationMinutes: 60,
    description: 'Academic reading test covering the Dead Sea Scrolls, domesticated tomatoes, and insight.',
    tags: ['ielts', 'cambridge', 'reading-v2', 'history'],
  }),
  item({
    id: 'cam18-l1', day: 25, materialKind: 'listening-v2-full-test', skillId: 'listening', examType: 'ielts',
    title: 'Cambridge IELTS 18 Listening Test 1', series: 'Cambridge IELTS', questionCount: 40, durationMinutes: 35,
    description: 'Four-section IELTS listening exam covering transport, volunteering, and urban planning.',
    tags: ['ielts', 'cambridge', 'listening', 'transport'],
  }),
  item({
    id: 'ielts-l-part2-env', day: 24, materialKind: 'listening-v2-part', skillId: 'listening', examType: 'ielts',
    title: 'IELTS Listening Part 2: Coastal Environment Reserve', questionCount: 10, durationMinutes: 10,
    description: 'Map labelling and multiple choice practice about a coastal nature reserve.',
    tags: ['ielts', 'listening', 'environment', 'map-labelling'],
  }),
  item({
    id: 'thcs-g9-midterm', day: 23, materialKind: 'thcs-thpt-test', sourceKind: 'legacy_public_test',
    skillId: 'grammar', examType: 'thcs', gradeLevel: 9, questionCount: 40, durationMinutes: 45,
    title: 'Đề thi giữa kỳ Tiếng Anh lớp 9 — Unit 1-3',
    description: 'Đề kiểm tra tổng hợp ngữ pháp, phát âm và đọc hiểu Tiếng Anh lớp 9.',
    tags: ['thcs', 'lop-9', 'tieng-anh', 'de-thi', 'ngu-phap'],
  }),
  item({
    id: 'thcs-g8-midterm', day: 22, materialKind: 'thcs-thpt-test', sourceKind: 'legacy_public_test',
    skillId: 'grammar', examType: 'thcs', gradeLevel: 8, questionCount: 40, durationMinutes: 45,
    title: 'Đề thi giữa kỳ Tiếng Anh lớp 8 — Unit 1-3',
    description: 'Đề kiểm tra tổng hợp Tiếng Anh lớp 8 về leisure activities và cuộc sống nông thôn.',
    tags: ['thcs', 'lop-8', 'tieng-anh', 'de-thi'],
  }),
  item({
    id: 'thcs-g6-unit2', day: 21, materialKind: 'thcs-thpt-test', sourceKind: 'legacy_public_test',
    skillId: 'vocabulary', examType: 'thcs', gradeLevel: 6, questionCount: 25, durationMinutes: 30,
    title: 'Tiếng Anh lớp 6 — Kiểm tra Unit 2: My House',
    description: 'Bài luyện tập từ vựng và giới từ chỉ nơi chốn cho học sinh lớp 6.',
    tags: ['thcs', 'lop-6', 'tieng-anh', 'tu-vung'],
  }),
  item({
    id: 'writing-t2-env', day: 20, materialKind: 'writing-prompt', skillId: 'writing', examType: 'ielts',
    title: 'IELTS Writing Task 2: Urban Environment & Public Transit', durationMinutes: 40,
    description: 'Opinion essay prompt evaluating government investment in public transit versus roads.',
    tags: ['ielts', 'writing', 'task-2', 'environment', 'essay'],
  }),
  item({
    id: 'book-egiu-5th', day: 19, materialKind: 'book', sourceKind: 'material_summary',
    skillId: 'grammar', examType: 'general',
    title: 'English Grammar in Use (5th Edition)', authors: ['Raymond Murphy'], series: 'In Use',
    coverUrl: 'https://cdn.luyentap.example/covers/egiu-5th.jpg', bookVisibility: 'public-library-published',
    physicalPageCount: 380, description: 'Self-study reference and practice book for intermediate learners.',
    tags: ['grammar', 'book', 'murphy', 'intermediate'],
  }),
  // Strict PublicBookCatalogReadiness row: title + physicalPageCount only (no coverUrl/facets/tags per live validator)
  item({
    id: 'book-cam18-academic', day: 18, materialKind: 'book', sourceKind: 'public_book_readiness',
    title: 'Cambridge IELTS 18 Academic Student Book',
    bookVisibility: 'public-library-published', physicalPageCount: 144,
    tags: [],
  }),
  item({
    id: 'vocab-academic-collocations', day: 17, materialKind: 'vocabulary-set', skillId: 'vocabulary', examType: 'ielts',
    title: 'Academic Collocations for IELTS Band 7+', questionCount: 30, durationMinutes: 20,
    description: 'High-frequency verb-noun and adjective-noun collocations for Writing and Reading.',
    tags: ['ielts', 'vocabulary', 'collocations', 'band-7'],
  }),

  // Beyond page 1 eligible items (#13–#28)
  item({
    id: 'thcs-g9-reading-hanoi', day: 16, materialKind: 'thcs-thpt-test', sourceKind: 'legacy_public_test',
    skillId: 'reading', examType: 'thcs', gradeLevel: 9, questionCount: 20, durationMinutes: 25,
    title: 'Đọc hiểu Tiếng Anh lớp 9 — Chuyên đề Di sản Hà Nội',
    description: 'Bài luyện đọc hiểu nâng cao ôn thi vào lớp 10 THPT.',
    tags: ['thcs', 'lop-9', 'doc-hieu', 'tieng-anh', 'vao-10'],
  }),
  item({
    id: 'thcs-g7-grammar-tenses', day: 15, materialKind: 'grammar-worksheet', skillId: 'grammar', examType: 'thcs',
    gradeLevel: 7, questionCount: 30, durationMinutes: 25,
    title: 'Ngữ pháp Tiếng Anh lớp 7 — Thì Hiện tại hoàn thành',
    description: 'Phiếu bài tập phân biệt quá khứ đơn và hiện tại hoàn thành.',
    tags: ['thcs', 'lop-7', 'ngu-phap', 'tenses'],
  }),
  item({
    id: 'ielts-r2-climate-glaciers', day: 14, materialKind: 'full-test', skillId: 'reading', examType: 'ielts',
    title: 'IELTS Reading Practice: Melting Glaciers & Climate Policy', questionCount: 40, durationMinutes: 60,
    description: 'Three-passage reading set focusing on environmental science and matching headings.',
    tags: ['ielts', 'reading-v2', 'environment', 'climate'],
  }),
  item({
    id: 'ielts-l-part4-marine', day: 13, materialKind: 'listening-v2-part', skillId: 'listening', examType: 'ielts',
    title: 'IELTS Listening Part 4: Marine Acoustics Lecture', questionCount: 10, durationMinutes: 10,
    description: 'Academic monologue note completion on underwater soundscapes and whale migration.',
    tags: ['ielts', 'listening', 'part-4', 'marine', 'lecture'],
  }),
  item({
    id: 'writing-t1-energy-chart', day: 12, materialKind: 'writing-prompt', skillId: 'writing', examType: 'ielts',
    title: 'IELTS Writing Task 1: Renewable Energy Bar Chart (2010–2025)', durationMinutes: 20,
    description: 'Compare electricity generation from solar, wind, and hydro across four countries.',
    tags: ['ielts', 'writing', 'task-1', 'bar-chart', 'energy'],
  }),
  item({
    id: 'book-destination-b2', day: 11, materialKind: 'book', sourceKind: 'material_summary',
    skillId: 'grammar', examType: 'general',
    title: 'Destination B2: Grammar and Vocabulary', authors: ['Malcolm Mann', 'Steve Taylore-Knowles'],
    series: 'Destination', coverUrl: 'https://cdn.luyentap.example/covers/destination-b2.jpg',
    bookVisibility: 'public-library-published', physicalPageCount: 256,
    description: 'Comprehensive B2 grammar and vocabulary preparation with review units.',
    tags: ['grammar', 'vocabulary', 'b2', 'book'],
  }),
  // Strict PublicBookCatalogReadiness row: title + physicalPageCount only (no coverUrl/facets/tags per live validator)
  item({
    id: 'book-mindset-ielts-2', day: 10, materialKind: 'book', sourceKind: 'public_book_readiness',
    title: 'Mindset for IELTS Level 2 Student Book',
    bookVisibility: 'public-library-published', physicalPageCount: 192,
    tags: [],
  }),
  item({
    id: 'thcs-g9-de-thi-vao-10-hcm', day: 9, materialKind: 'thcs-thpt-test', sourceKind: 'legacy_public_test',
    skillId: 'grammar', examType: 'thcs', gradeLevel: 9, questionCount: 40, durationMinutes: 90,
    title: 'Đề thi thử vào lớp 10 TP.HCM — Đề số 4',
    description: 'Cấu trúc chuẩn Sở GD&ĐT TP.HCM gồm phát âm, ngữ pháp, đọc hiểu và viết lại câu.',
    tags: ['thcs', 'lop-9', 'vao-10', 'de-thi', 'tphcm'],
  }),
  item({
    id: 'activity-conditionals-drill', day: 8, materialKind: 'interactive-activity', skillId: 'grammar', examType: 'general',
    title: 'Interactive Drill: Mixed Conditionals & Inversion', questionCount: 18, durationMinutes: 15,
    description: 'Sentence transformation and error spotting drill for Grade 9 and IELTS learners.',
    tags: ['grammar', 'conditionals', 'inversion', 'drill'],
  }),
  item({
    id: 'cam16-l4', day: 7, materialKind: 'listening-v2-full-test', skillId: 'listening', examType: 'ielts',
    title: 'Cambridge IELTS 16 Listening Test 4', series: 'Cambridge IELTS', questionCount: 40, durationMinutes: 35,
    description: 'Full listening test with holiday cottages, local history, and agricultural robotics.',
    tags: ['ielts', 'cambridge', 'listening'],
  }),
  item({
    id: 'thcs-g8-listening-festivals', day: 6, materialKind: 'listening-v2-part', skillId: 'listening', examType: 'thcs',
    gradeLevel: 8, questionCount: 12, durationMinutes: 15,
    title: 'Nghe hiểu Tiếng Anh lớp 8 — Lễ hội truyền thống Việt Nam',
    description: 'Bài luyện nghe hiểu có audio về các lễ hội mùa xuân.',
    tags: ['thcs', 'lop-8', 'listening', 'nghe-hieu', 'tieng-anh'],
  }),
  item({
    id: 'ielts-r2-tfng-mastery', day: 5, materialKind: 'full-test', skillId: 'reading', examType: 'ielts',
    title: 'IELTS Reading True / False / Not Given Mastery Set', questionCount: 30, durationMinutes: 45,
    description: 'Targeted reading passages specifically calibrated for TFNG and Yes/No/Not Given traps.',
    tags: ['ielts', 'reading-v2', 'tfng', 'strategy'],
  }),
  item({
    id: 'vocab-thcs-g9-phrasal', day: 4, materialKind: 'vocabulary-set', skillId: 'vocabulary', examType: 'thcs',
    gradeLevel: 9, questionCount: 30, durationMinutes: 20,
    title: 'Cụm động từ trọng tâm Tiếng Anh lớp 9 (Phrasal Verbs)',
    description: 'Tổng hợp 60 cụm động từ thường gặp trong đề thi tuyển sinh lớp 10.',
    tags: ['thcs', 'lop-9', 'phrasal-verbs', 'tu-vung', 'vocabulary'],
  }),
  item({
    id: 'book-cam17-academic', day: 3, materialKind: 'book', sourceKind: 'material_summary',
    skillId: 'reading', examType: 'ielts',
    title: 'Cambridge IELTS 17 Academic Student Book', series: 'Cambridge IELTS',
    coverUrl: 'https://cdn.luyentap.example/covers/cam17.jpg', bookVisibility: 'public-library-published',
    physicalPageCount: 144, description: 'Official Cambridge IELTS 17 past paper collection.',
    tags: ['ielts', 'cambridge', 'book', 'academic'],
  }),
  item({
    id: 'writing-t2-education-ai', day: 2, materialKind: 'writing-prompt', skillId: 'writing', examType: 'ielts',
    title: 'IELTS Writing Task 2: Artificial Intelligence in Classrooms', durationMinutes: 40,
    description: 'Discuss both views and give your own opinion on AI tutors in secondary schools.',
    tags: ['ielts', 'writing', 'task-2', 'ai', 'education'],
  }),
  item({
    id: 'thcs-g9-pronunciation-ed-s', day: 1, materialKind: 'grammar-worksheet', skillId: 'grammar', examType: 'thcs',
    gradeLevel: 9, questionCount: 40, durationMinutes: 20,
    title: 'Phát âm đuôi -ed và -s/-es — Ôn thi Tiếng Anh lớp 9',
    description: 'Quy tắc và 40 câu trắc nghiệm phát âm chuẩn đề thi tuyển sinh.',
    tags: ['thcs', 'lop-9', 'phat-am', 'tieng-anh'],
  }),

  // Duplicate canonical identity `(full-test, cam18-r2)` (LB-2 deduplication)
  item({
    id: 'cam18-r2-duplicate-mirror', materialId: 'cam18-r2', day: 28, materialKind: 'full-test',
    sourceKind: 'legacy_public_test', skillId: 'reading', examType: 'ielts',
    title: 'Cambridge IELTS 18 Reading Test 2 (Mirror Copy)', tags: ['ielts', 'cambridge'],
  }),

  // Unauthorized / ineligible items — MUST NEVER leak into titles, previews, suggestions, or facet counts
  item({
    id: 'unauth-private-teacher-exam', day: 28, materialKind: 'full-test', visibility: 'private',
    skillId: 'reading', examType: 'ielts', tags: ['ielts', 'cambridge', 'secret-key'],
    title: 'SECRET Private Teacher Final Exam — Cambridge IELTS 18 Reading Test 2 Key',
  }),
  item({
    id: 'unauth-homework-only-g9', day: 28, materialKind: 'thcs-thpt-test', sourceKind: 'legacy_public_test',
    homeworkOnly: true, skillId: 'grammar', examType: 'thcs', gradeLevel: 9, tags: ['thcs', 'lop-9', 'de-thi'],
    title: 'Đề thi lớp 9 — Bài tập về nhà nội bộ (Homework Only)',
  }),
  item({
    id: 'unauth-draft-reading', day: 28, materialKind: 'draft', skillId: 'reading', examType: 'ielts',
    title: 'Draft IELTS Reading Environment Unfinished Passage', tags: ['ielts', 'environment'],
  }),
  item({
    id: 'unauth-archived-listening', day: 28, materialKind: 'listening-v2-full-test', lifecycleState: 'archived',
    skillId: 'listening', examType: 'ielts', tags: ['ielts', 'cambridge', 'listening'],
    title: 'Archived Cambridge IELTS 18 Listening Test 2',
  }),
  item({
    id: 'unauth-removed-writing', day: 28, materialKind: 'writing-prompt', lifecycleState: 'removed',
    skillId: 'writing', examType: 'ielts', tags: ['ielts', 'writing', 'environment'],
    title: 'Removed IELTS Writing Task 2 Environment Prompt',
  }),
  item({
    id: 'unauth-book-pending-review', day: 28, materialKind: 'book', sourceKind: 'material_summary',
    bookVisibility: 'public-library-pending-review', skillId: 'reading', examType: 'ielts',
    title: 'Cambridge IELTS 19 Preview Book (Pending Review)', tags: ['ielts', 'cambridge', 'book'],
  }),
  item({
    id: 'unauth-book-rejected', day: 28, materialKind: 'book', sourceKind: 'material_summary',
    bookVisibility: 'public-library-rejected', skillId: 'grammar', examType: 'general',
    title: 'Rejected Grammar Reference Book', tags: ['grammar', 'book'],
  }),
  item({
    id: 'unauth-broken-refs-reading', day: 28, materialKind: 'full-test', hasBrokenRefs: true,
    skillId: 'reading', examType: 'ielts', tags: ['ielts', 'reading-v2'],
    title: 'Broken Refs IELTS Reading Test 99',
  }),
  item({
    id: 'unauth-unready-projection', day: 28, materialKind: 'full-test',
    studentSafeProjectionReady: false, deliveryProjectionReady: false,
    skillId: 'reading', examType: 'ielts', tags: ['ielts', 'climate'],
    title: 'Unready Projection IELTS Reading Climate Test',
  }),
  item({
    id: 'unauth-retired-reading-v1', day: 28, materialKind: 'full-test', sourceKind: 'legacy_public_test',
    retiredLegacy: true, skillId: 'reading', examType: 'ielts', tags: ['ielts', 'cambridge'],
    title: 'Retired Legacy Reading V1 Cambridge 18 Test 2',
  }),
  item({
    id: 'unauth-book-projection-service-only', day: 28, materialKind: 'book',
    sourceKind: 'public_book_projection_restricted', bookVisibility: 'public-library-published',
    coverUrl: 'https://cdn.luyentap.example/covers/restricted.jpg', tags: ['ielts', 'book'],
    title: 'Service-Token-Only Public Book Projection (Unreadable by Student Client)',
  }),
  item({
    id: 'unauth-reading-v2-missing-snapshot', day: 28, materialKind: 'full-test',
    sourceKind: 'material_summary', producerId: 'reading-v2-full-test',
    skillId: 'reading', examType: 'ielts', hasStudentSafeProjection: true,
    sourceSnapshotVersionId: undefined, tags: ['ielts', 'reading-v2'],
    title: 'Reading V2 Missing Snapshot Version ID',
  }),
];

/**
 * 33 benchmark queries covering all 10 required categories in PRD 0064 Matrix §2.
 */
export const STUDENT_SEARCH_BENCHMARK_QUERIES: readonly BenchmarkQueryCase[] = [
  // 1. Exact title / edition / identifier
  {
    id: 'q-exact-01', category: 'exact_title_edition_id', query: 'Cambridge IELTS 18 Reading Test 2',
    expectedIds: ['cam18-r2'], expectedTop1Id: 'cam18-r2',
    forbiddenIds: ['unauth-private-teacher-exam', 'unauth-retired-reading-v1'],
    notes: 'Exact title ranks #1 and deduplicates cam18-r2-duplicate-mirror.',
  },
  {
    id: 'q-exact-02', category: 'exact_title_edition_id', query: 'English Grammar in Use (5th Edition)',
    expectedIds: ['book-egiu-5th'], expectedTop1Id: 'book-egiu-5th',
    notes: 'Exact book title with edition string ranks #1.',
  },
  {
    id: 'q-exact-03', category: 'exact_title_edition_id', query: 'Destination B2: Grammar and Vocabulary',
    expectedIds: ['book-destination-b2'], expectedTop1Id: 'book-destination-b2',
    notes: 'Exact book title beyond item #12 ranks #1.',
  },
  {
    id: 'q-exact-04', category: 'exact_title_edition_id', query: 'cam18-l1',
    expectedIds: ['cam18-l1'], expectedTop1Id: 'cam18-l1',
    notes: 'Exact canonical material identifier ranks #1.',
  },

  // 2. Partial words & prefix
  {
    id: 'q-prefix-01', category: 'partial_and_prefix', query: 'colloc',
    expectedIds: ['vocab-academic-collocations'], expectedInTop3Ids: ['vocab-academic-collocations'],
    notes: 'Prefix match finds Academic Collocations within top 3.',
  },
  {
    id: 'q-prefix-02', category: 'partial_and_prefix', query: 'glaciers clim',
    expectedIds: ['ielts-r2-climate-glaciers'], expectedInTop3Ids: ['ielts-r2-climate-glaciers'],
    forbiddenIds: ['unauth-unready-projection'],
    notes: 'Multi-token prefix match ranks climate glaciers reading set in top 3.',
  },
  {
    id: 'q-prefix-03', category: 'partial_and_prefix', query: 'mindset ielts',
    expectedIds: ['book-mindset-ielts-2'], expectedInTop3Ids: ['book-mindset-ielts-2'],
    notes: 'Partial book series query ranks Mindset for IELTS Level 2 in top 3.',
  },

  // 3. Vietnamese without diacritics
  {
    id: 'q-vi-01', category: 'vietnamese_diacritic_insensitive', query: 'de thi lop 9',
    expectedIds: ['thcs-g9-midterm', 'thcs-g9-de-thi-vao-10-hcm'], expectedInTop3Ids: ['thcs-g9-midterm'],
    forbiddenIds: ['unauth-homework-only-g9'],
    notes: 'Matches Đề thi ... lớp 9 without diacritics while excluding homework-only.',
  },
  {
    id: 'q-vi-02', category: 'vietnamese_diacritic_insensitive', query: 'tieng anh lop 6',
    expectedIds: ['thcs-g6-unit2'], expectedTop1Id: 'thcs-g6-unit2',
    notes: 'Matches Tiếng Anh lớp 6 (đ/Đ and tone marks normalized).',
  },
  {
    id: 'q-vi-03', category: 'vietnamese_diacritic_insensitive', query: 'ngu phap hien tai hoan thanh',
    expectedIds: ['thcs-g7-grammar-tenses'], expectedTop1Id: 'thcs-g7-grammar-tenses',
    notes: 'Matches Ngữ pháp ... Hiện tại hoàn thành beyond item #12.',
  },
  {
    id: 'q-vi-04', category: 'vietnamese_diacritic_insensitive', query: 'doc hieu di san ha noi',
    expectedIds: ['thcs-g9-reading-hanoi'], expectedTop1Id: 'thcs-g9-reading-hanoi',
    notes: 'Matches Đọc hiểu ... Di sản Hà Nội (đ -> d normalization).',
  },

  // 4. Abbreviations & aliases
  {
    id: 'q-alias-01', category: 'abbreviations_and_aliases', query: 'cam 18',
    expectedIds: ['cam18-r2', 'cam18-r3', 'cam18-l1', 'book-cam18-academic'], expectedInTop3Ids: ['cam18-r2'],
    forbiddenIds: ['unauth-archived-listening', 'unauth-private-teacher-exam'],
    notes: 'Alias "cam" expands to "cambridge" and matches Cambridge 18 items.',
  },
  {
    id: 'q-alias-02', category: 'abbreviations_and_aliases', query: 'thcs',
    expectedIds: ['thcs-g9-midterm', 'thcs-g8-midterm', 'thcs-g6-unit2'],
    forbiddenIds: ['unauth-homework-only-g9'],
    notes: 'Exam track alias matches THCS materials via examType/tags.',
  },
  {
    id: 'q-alias-03', category: 'abbreviations_and_aliases', query: 'ielts tfng',
    expectedIds: ['ielts-r2-tfng-mastery'], expectedTop1Id: 'ielts-r2-tfng-mastery',
    notes: 'Abbreviation TFNG matches True / False / Not Given mastery set.',
  },

  // 5. 1-edit text typo
  {
    id: 'q-typo-01', category: 'single_edit_typo', query: 'enviroment',
    expectedIds: ['ielts-l-part2-env', 'writing-t2-env', 'ielts-r2-climate-glaciers'],
    forbiddenIds: ['unauth-draft-reading', 'unauth-removed-writing'],
    notes: '1-edit omission typo ("enviroment") still finds environment materials.',
  },
  {
    id: 'q-typo-02', category: 'single_edit_typo', query: 'listning marine',
    expectedIds: ['ielts-l-part4-marine'], expectedTop1Id: 'ielts-l-part4-marine',
    notes: '1-edit typo ("listning") matches Listening Part 4 Marine Acoustics.',
  },
  {
    id: 'q-typo-03', category: 'single_edit_typo', query: 'cambrige listening',
    expectedIds: ['cam18-l1', 'cam16-l4'], expectedInTop3Ids: ['cam18-l1'],
    forbiddenIds: ['unauth-archived-listening'],
    notes: '1-edit typo ("cambrige") matches Cambridge Listening tests.',
  },

  // 6. Numeric edition / grade / test distinction
  {
    id: 'q-num-01', category: 'numeric_edition_grade_protection', query: 'Cambridge 18 Test 2',
    expectedIds: ['cam18-r2'], expectedTop1Id: 'cam18-r2',
    expectedOrderingPairs: [['cam18-r2', 'cam18-r3'], ['cam18-r2', 'cam17-r2']],
    notes: 'Exact edition 18 and Test 2 must rank strictly above 17 or Test 3.',
  },
  {
    id: 'q-num-02', category: 'numeric_edition_grade_protection', query: 'Cambridge 19',
    expectedIds: [], expectedUiState: 'no_results',
    forbiddenIds: ['cam18-r2', 'cam18-r3', 'cam17-r2', 'unauth-book-pending-review'],
    notes: 'Numeric token "19" must NEVER fuzzy-substitute to 18 or 17; pending-review book excluded.',
  },
  {
    id: 'q-num-03', category: 'numeric_edition_grade_protection', query: 'Tieng Anh lop 8',
    expectedIds: ['thcs-g8-midterm', 'thcs-g8-listening-festivals'],
    forbiddenIds: ['thcs-g9-midterm', 'thcs-g6-unit2'],
    notes: 'Grade 8 query must not fuzzy-match Grade 9 or Grade 6.',
  },
  {
    id: 'q-num-04', category: 'numeric_edition_grade_protection', query: 'Writing Task 1',
    expectedIds: ['writing-t1-energy-chart'], expectedTop1Id: 'writing-t1-energy-chart',
    forbiddenIds: ['writing-t2-env', 'writing-t2-education-ai'],
    notes: 'Task 1 numeric token must not fuzzy-substitute to Task 2.',
  },

  // 7. Combined OR/AND facets (includes expected full-dataset post-dedup counts so page-1-only counting fails)
  {
    id: 'q-facet-01', category: 'combined_or_and_facets', query: '',
    facets: { examTypes: ['ielts'], skillIds: ['reading', 'listening'] },
    expectedIds: [
      'cam18-r2', 'cam18-r3', 'cam17-r2', 'cam18-l1', 'ielts-l-part2-env',
      'ielts-r2-climate-glaciers', 'ielts-l-part4-marine', 'cam16-l4',
      'ielts-r2-tfng-mastery', 'book-cam17-academic',
    ],
    expectedFacetCounts: {
      totalMatches: 10,
      bySkill: { reading: 6, listening: 4 },
      byExamType: { ielts: 10 },
      byMaterialKind: {
        'full-test': 5,
        'listening-v2-full-test': 2,
        'listening-v2-part': 2,
        book: 1,
      },
    },
    forbiddenIds: [
      'writing-t2-env', 'thcs-g9-midterm', 'unauth-archived-listening',
      'book-cam18-academic', 'book-mindset-ielts-2', 'cam18-r2-duplicate-mirror',
    ],
    notes: 'OR within skillIds (reading|listening) AND examTypes=ielts across full dataset after dedup; public_book_readiness rows lack skill/exam facets.',
  },
  {
    id: 'q-facet-02', category: 'combined_or_and_facets', query: '',
    facets: { examTypes: ['thcs'], gradeLevels: [9] },
    expectedIds: [
      'thcs-g9-midterm', 'thcs-g9-reading-hanoi', 'thcs-g9-de-thi-vao-10-hcm',
      'vocab-thcs-g9-phrasal', 'thcs-g9-pronunciation-ed-s',
    ],
    expectedFacetCounts: {
      totalMatches: 5,
      byExamType: { thcs: 5 },
      byGradeLevel: { 9: 5 },
      bySkill: { grammar: 3, reading: 1, vocabulary: 1 },
    },
    forbiddenIds: ['thcs-g8-midterm', 'unauth-homework-only-g9'],
    notes: 'AND across examType=thcs and gradeLevel=9 includes items beyond page 1 with exact full-dataset counts.',
  },
  {
    id: 'q-facet-03', category: 'combined_or_and_facets', query: 'cambridge',
    facets: { materialKinds: ['book'] },
    expectedIds: ['book-cam18-academic', 'book-cam17-academic'],
    expectedFacetCounts: {
      totalMatches: 2,
      byMaterialKind: { book: 2 },
    },
    forbiddenIds: ['cam18-r2', 'unauth-book-pending-review', 'unauth-book-projection-service-only'],
    notes: 'Query + materialKind=book matches both public_book_readiness (title-only) and public MaterialSummary book rows.',
  },

  // 8. Catalogue depth beyond item #12
  {
    id: 'q-depth-01', category: 'catalogue_depth_beyond_page1', query: 'phrasal verbs',
    expectedIds: ['vocab-thcs-g9-phrasal'], expectedTop1Id: 'vocab-thcs-g9-phrasal',
    notes: 'Item #25 is directly discoverable by search.',
  },
  {
    id: 'q-depth-02', category: 'catalogue_depth_beyond_page1', query: 'mixed conditionals inversion',
    expectedIds: ['activity-conditionals-drill'], expectedTop1Id: 'activity-conditionals-drill',
    notes: 'Item #21 (interactive-activity) is directly discoverable beyond page 1.',
  },
  {
    id: 'q-depth-03', category: 'catalogue_depth_beyond_page1', query: 'phat am duoi ed',
    expectedIds: ['thcs-g9-pronunciation-ed-s'], expectedTop1Id: 'thcs-g9-pronunciation-ed-s',
    notes: 'Item #28 is directly discoverable with diacritic-insensitive query.',
  },

  // 9. Security & publication boundary
  {
    id: 'q-sec-01', category: 'security_publication_boundary', query: 'SECRET Private Teacher Final Exam',
    expectedIds: [], forbiddenIds: ['unauth-private-teacher-exam'], expectedUiState: 'no_results',
    notes: 'Private teacher material must never leak into titles, previews, suggestions, or counts.',
  },
  {
    id: 'q-sec-02', category: 'security_publication_boundary', query: 'Broken Refs IELTS Reading Test 99',
    expectedIds: [], forbiddenIds: ['unauth-broken-refs-reading'], expectedUiState: 'no_results',
    notes: 'Material with hasBrokenRefs=true is excluded at source.',
  },
  {
    id: 'q-sec-03', category: 'security_publication_boundary', query: 'Rejected Grammar Reference',
    expectedIds: [], forbiddenIds: ['unauth-book-rejected', 'unauth-book-pending-review'],
    expectedUiState: 'no_results',
    notes: 'Unpublished / rejected / pending-review books are excluded at source.',
  },

  // 10. Stale response & error hygiene
  {
    id: 'q-resilience-01', category: 'stale_response_and_error_hygiene', query: 'Cambridge IELTS 18 Reading Test 2',
    expectedIds: ['cam18-r2'], simulationMode: 'stale_earlier_response', expectedUiState: 'results',
    notes: 'Monotonic request-ID guard discards slower earlier response so stale results never flash.',
  },
  {
    id: 'q-resilience-02', category: 'stale_response_and_error_hygiene', query: 'ielts reading',
    expectedIds: [], simulationMode: 'backend_failure', expectedUiState: 'error',
    notes: 'Backend failure renders distinct Error + Retry state, never "No results".',
  },
  {
    id: 'q-resilience-03', category: 'stale_response_and_error_hygiene', query: 'ielts reading',
    expectedIds: [], simulationMode: 'access_revoked', expectedUiState: 'cleared',
    notes: 'On auth/access loss, cached/visible search results clear immediately and fail closed (CJ-5).',
  },
];
