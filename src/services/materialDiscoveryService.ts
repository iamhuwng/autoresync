/**
 * Material Discovery Service
 * PRD-0016: Solo Study & Homework System
 * 
 * Handles browsing and searching materials for solo practice.
 * Students can discover materials from:
 * - Their enrolled courses
 * - Public library
 * - Recommended materials
 */

import { equalTo, get, orderByChild, query, ref } from 'firebase/database';
// @ts-ignore - firebase.js doesn't have type declarations
import { database } from './firebase';
import type { TestData } from './testStorage';
import type { LibraryFilters, LibraryMaterial } from '../types/solo.types';
import { getStudentResults as getCanonicalStudentResults } from './testResults.service';
import {
    READING_V2_ROLLOUT_MODE,
    isReadingV2PublicRollout,
    type ReadingV2RolloutMode,
} from '../config/readingV2FeatureFlags';
import { listActiveMaterialSummaries, type MaterialSummary } from './materialCatalog/materialSummaryPort.service';
import { listPublicListeningParts } from './listening-v2/listeningV2PublicLibrary';
import { homeworkServerAuthorityEnabled } from './homeworkAttemptClient';

function librarySkill(test: TestData): LibraryMaterial['skill'] {
    const skill = test.skillType ?? test.skill?.toLowerCase();
    return skill === 'listening' || skill === 'writing' || skill === 'speaking' ? skill : 'reading';
}

type StudentMaterialHistory = NonNullable<LibraryMaterial['studentHistory']>;

interface MaterialDiscoveryOptions {
    readonly readingV2RolloutMode?: ReadingV2RolloutMode;
}

const MATERIAL_LIBRARY_DIAGNOSTICS_ENABLED = import.meta.env.DEV
    && import.meta.env.VITE_LIBRARY_DIAGNOSTICS === 'true';

function logMaterialLibraryDiagnostic(event: string, payload: Record<string, unknown>): void {
    if (!MATERIAL_LIBRARY_DIAGNOSTICS_ENABLED) {
        return;
    }

    console.info(`[Diag][MaterialDiscovery] ${event}`, payload);
}

function matchesReadingV2LibraryFilters(material: LibraryMaterial, filters: LibraryFilters): boolean {
    if (filters.source && filters.source !== 'public') {
        return false;
    }

    if (filters.skill && filters.skill !== 'reading' && filters.skill !== 'reading-v2') {
        return false;
    }

    if (filters.type && material.type !== filters.type) {
        return false;
    }

    if (filters.difficulty && material.difficulty !== filters.difficulty) {
        return false;
    }

    if (filters.searchQuery) {
        const query = filters.searchQuery.toLowerCase();
        const metadata = (material as any).metadata ?? {};
        const tags = (metadata.tags ?? []) as string[];
        const titleMatch = material.title.toLowerCase().includes(query);
        const descMatch = String(metadata.description ?? '').toLowerCase().includes(query);
        const tagsMatch = tags.some(tag => tag.toLowerCase().includes(query));

        if (!titleMatch && !descMatch && !tagsMatch) {
            return false;
        }
    }

    return true;
}

async function getReadingV2PublicLibraryMaterials(
    filters: LibraryFilters,
    options: MaterialDiscoveryOptions = {}
): Promise<LibraryMaterial[]> {
    if (filters.source && filters.source !== 'public') {
        return [];
    }

    const rolloutMode = options.readingV2RolloutMode ?? READING_V2_ROLLOUT_MODE;
    if (!isReadingV2PublicRollout(rolloutMode)) {
        return [];
    }

    const summaries = await listActiveMaterialSummaries(
        { scope: 'public' },
        {
            async read(path) {
                const snapshot = await get(ref(database, path));
                return snapshot.exists() ? snapshot.val() : null;
            },
        },
    );

    return summaries
        .filter((summary) =>
            summary.producerId === 'reading-v2-full-test' &&
            summary.materialKind === 'full-test' &&
            summary.hasStudentSafeProjection === true &&
            summary.deliveryProjectionReady === true &&
            summary.studentSafeProjectionReady === true &&
            Boolean(summary.sourceSnapshotVersionId) &&
            summary.hasBrokenRefs !== true &&
            (summary.brokenRefCount ?? 0) === 0,
        )
        .map((summary) => {
            const material: LibraryMaterial & { metadata: Record<string, unknown> } = {
                id: summary.materialId,
                title: summary.title,
                type: 'test',
                skill: 'reading-v2',
                estimatedDuration: summary.durationMinutes,
                questionCount: summary.questionCount ?? 0,
                source: { type: 'public' },
                soloConfig: {
                    soloEnabled: true,
                    defaults: {
                        timerMinutes: summary.durationMinutes ?? null,
                        feedbackTiming: 'after_completion',
                        suggestedAttempts: 1,
                    },
                    contexts: {
                        selfStudy: { enabled: true, publicLibrary: true },
                        homework: { enabled: true, allowTeacherOverride: true },
                        courseMaterial: { canMarkRequired: true },
                    },
                },
                metadata: {
                    deliveryEngine: 'reading-v2',
                    productLabel: 'Reading V2',
                    materialKind: summary.materialKind,
                    visibility: summary.visibility,
                    description: summary.description,
                    tags: summary.tags,
                    sourceSnapshotVersionId: summary.sourceSnapshotVersionId,
                },
            };

            return matchesReadingV2LibraryFilters(material, filters) ? material : null;
        })
        .filter((material) => material !== null);
}

function buildStudentMaterialHistoryMap(results: Awaited<ReturnType<typeof getCanonicalStudentResults>>): Map<string, StudentMaterialHistory> {
    const historyByMaterialId = new Map<string, StudentMaterialHistory>();

    for (const result of results) {
        if (result.context?.type !== 'self_study' || !result.testId) {
            continue;
        }

        const materialId = result.testId;
        const percentage = result.percentage || 0;
        const submittedAt = result.submittedAt || 0;
        const existing = historyByMaterialId.get(materialId);

        if (!existing) {
            historyByMaterialId.set(materialId, {
                attemptCount: 1,
                bestScore: percentage,
                lastScore: percentage,
                lastPracticed: submittedAt,
            });
            continue;
        }

        existing.attemptCount += 1;
        existing.bestScore = Math.max(existing.bestScore ?? 0, percentage);

        if (submittedAt >= (existing.lastPracticed ?? 0)) {
            existing.lastPracticed = submittedAt;
            existing.lastScore = percentage;
        }
    }

    return historyByMaterialId;
}

function shouldReadLegacyPublicTests(filters: LibraryFilters): boolean {
    return !filters.source || filters.source === 'public';
}

function mapPublicCatalogSummaryToTestData(summary: MaterialSummary): TestData | null {
    // Reading V2, Listening V2 parts, and Books enter via their dedicated library loaders.
    if (
        summary.producerId === 'reading-v2-full-test'
        || summary.producerId === 'reading-v2-passage'
        || summary.producerId === 'material-book'
        || summary.producerId === 'book-activity'
        || summary.materialKind === 'listening-v2-part'
        || summary.materialKind === 'book'
        || summary.surfaceFamily !== 'assessment'
    ) {
        return null;
    }

    const isThcs = summary.producerId === 'thcs-thpt' || summary.materialKind === 'thcs-thpt-test' || summary.skillId === 'thcs';
    const skillType = summary.skillId === 'listening'
        ? 'listening'
        : summary.skillId === 'writing'
            ? 'writing'
            : summary.skillId === 'speaking'
                ? 'speaking'
                : isThcs
                    ? 'reading'
                    : summary.skillId === 'reading'
                        ? 'reading'
                        : 'reading';

    if (!isThcs && skillType === 'reading') {
        return null;
    }

    return {
        id: summary.materialId,
        title: summary.title,
        isPublic: true,
        ownerId: summary.ownerId,
        type: isThcs ? 'THCS-THPT' : 'IELTS',
        testType: isThcs ? 'THCS-THPT' : 'IELTS',
        skill: isThcs ? 'Mixed' : skillType.charAt(0).toUpperCase() + skillType.slice(1),
        skillType,
        duration: summary.durationMinutes,
        questionCount: summary.questionCount ?? 0,
        metadata: {
            title: summary.title,
            description: summary.description,
            tags: [...summary.tags],
            duration: summary.durationMinutes,
            questionCount: summary.questionCount ?? 0,
            gradeLevel: summary.gradeLevel,
            examType: summary.examType,
        },
        soloConfig: {
            soloEnabled: true,
            defaults: {
                timerMinutes: summary.durationMinutes ?? null,
                feedbackTiming: 'after_completion',
                suggestedAttempts: 1,
            },
            contexts: {
                selfStudy: { enabled: true, publicLibrary: true },
                homework: { enabled: true, allowTeacherOverride: true },
                courseMaterial: { canMarkRequired: true },
            },
        },
    } as unknown as TestData;
}

async function getLegacyPublicLibraryTests(filters: LibraryFilters): Promise<TestData[]> {
    if (!shouldReadLegacyPublicTests(filters)) {
        return [];
    }

    if (homeworkServerAuthorityEnabled()) {
        try {
            const summaries = await listActiveMaterialSummaries(
                { scope: 'public' },
                {
                    async read(path) {
                        const snapshot = await get(ref(database, path));
                        return snapshot.exists() ? snapshot.val() : null;
                    },
                },
            );
            const catalogTests = summaries
                .map(mapPublicCatalogSummaryToTestData)
                .filter((entry): entry is TestData => entry !== null);
            if (catalogTests.length > 0) {
                return catalogTests;
            }
        } catch {
            // Fall through to legacy read during Stage 2 pre-backfill window.
        }
    }

    try {
        const testsRef = ref(database, 'tests');
        const publicTestsQuery = query(testsRef, orderByChild('isPublic'), equalTo(true));
        const snapshot = await get(publicTestsQuery);

        if (!snapshot.exists()) {
            return [];
        }

        return Object.values(snapshot.val() ?? {}) as TestData[];
    } catch {
        return [];
    }
}

async function getStudentMaterialHistoryMap(studentId: string): Promise<Map<string, StudentMaterialHistory>> {
    try {
        const allResults = await getCanonicalStudentResults(studentId);
        return buildStudentMaterialHistoryMap(allResults);
    } catch (error) {
        console.error('❌ Error fetching student material history map:', error);
        return new Map();
    }
}

/**
 * Get materials for the student library with filters
 * 
 * @param filters - Filter criteria
 * @returns Array of library materials
 */
export async function getLibraryMaterials(
    filters: LibraryFilters,
    options: MaterialDiscoveryOptions = {}
): Promise<LibraryMaterial[]> {
    try {
        logMaterialLibraryDiagnostic('getLibraryMaterials_requested', { filters });

        // Supported non-Reading tests come from the public index. Reading V2
        // entries are loaded separately from the approved relationship index.
        const allTests = await getLegacyPublicLibraryTests(filters);

        // Filter tests based on criteria
        let filteredTests = allTests.filter(test => {
            // Reading V1 is retired; Reading V2 enters through the approved summary index below.
            if (String((test as any).skillType || (test as any).skill || '').toLowerCase() === 'reading') {
                return false;
            }
            // Apply source filter
            if (filters.source === 'public') {
                // Public library: must have isPublic flag set by the teacher
                if (!test.isPublic) {
                    return false;
                }
            }

            // Apply skill filter
            if (filters.skill && librarySkill(test) !== filters.skill) {
                return false;
            }

            // Apply type filter
            if (filters.type) {
                // Map test type to materialType
                const materialType = (test as any).testType === 'THCS-THPT' ? 'thcs-test'
                    : test.type === 'Custom' ? 'quiz' : 'test';
                if (materialType !== filters.type) {
                    return false;
                }
            }

            // Apply difficulty filter
            if (filters.difficulty && test.difficulty?.toLowerCase() !== filters.difficulty) {
                return false;
            }

            // Apply search query (search in title, description, tags)
            if (filters.searchQuery) {
                const query = filters.searchQuery.toLowerCase();
                const resolvedTitle = test.title || (test as any).metadata?.title || '';
                const titleMatch = resolvedTitle.toLowerCase().includes(query);
                const descMatch = test.metadata?.description?.toLowerCase().includes(query);
                const tagsMatch = test.metadata?.tags?.some(tag =>
                    tag.toLowerCase().includes(query)
                );

                if (!titleMatch && !descMatch && !tagsMatch) {
                    return false;
                }
            }

            return true;
        });

        // Convert to LibraryMaterial format
        const libraryMaterials: LibraryMaterial[] = filteredTests.map(test => ({
            id: test.id,
            title: test.title || (test as any).metadata?.title || 'Untitled Test',
            type: (test as any).testType === 'THCS-THPT' ? 'thcs-test'
                : test.type === 'Custom' ? 'quiz' : 'test',
            skill: librarySkill(test),
            difficulty: test.difficulty?.toLowerCase() as 'easy' | 'medium' | 'hard' | undefined,
            estimatedDuration: test.duration || (test as any).metadata?.duration || undefined,
            questionCount: test.questionCount || (test as any).metadata?.questionCount || 0,
            source: {
                type: test.isPublic ? 'public' : 'course',
                courseName: undefined, // Will be populated if from course
                courseId: undefined
            },
            soloConfig: test.soloConfig!,
            // Student history will be populated separately if needed
            studentHistory: undefined
        }));

        const [readingV2LibraryMaterials, listeningParts] = await Promise.all([
            getReadingV2PublicLibraryMaterials(filters, options), listPublicListeningParts(filters).catch(() => []),
        ]);
        const allLibraryMaterials = [...libraryMaterials, ...readingV2LibraryMaterials, ...listeningParts];

        logMaterialLibraryDiagnostic('getLibraryMaterials_resolved', {
            materialCount: allLibraryMaterials.length,
            readingV2Count: readingV2LibraryMaterials.length,
        });
        return allLibraryMaterials;

    } catch (error) {
        console.error('❌ Error fetching library materials:', error);
        return [];
    }
}

/**
 * Get materials from a specific course for enrolled students
 * 
 * @param courseId - Course ID
 * @param studentId - Student ID (to verify enrollment)
 * @returns Array of course materials
 */
export async function getCourseMaterials(
    courseId: string,
    studentId: string
): Promise<LibraryMaterial[]> {
    try {
        logMaterialLibraryDiagnostic('getCourseMaterials_requested', { courseId, studentId });

        // TODO: Verify student enrollment in course
        // For now, we'll fetch all materials linked to the course

        const allTests = await getLegacyPublicLibraryTests({ source: 'public' });

        // Filter tests that belong to this course and have solo enabled
        const courseMaterials = allTests.filter(test => {
            if (String((test as any).skillType || (test as any).skill || '').toLowerCase() === 'reading') {
                return false;
            }
            // Check if test has solo mode enabled
            if (!test.soloConfig?.soloEnabled) {
                return false;
            }

            // Check if test belongs to this course
            // This would require a courseId field in TestData or a separate mapping
            // For now, we'll use a placeholder logic
            // TODO: Implement proper course-material relationship
            return test.isPublic || test.ownerId === courseId;
        });

        // Convert to LibraryMaterial format
        const libraryMaterials: LibraryMaterial[] = courseMaterials.map(test => ({
            id: test.id,
            title: test.title,
            type: test.type === 'Custom' ? 'quiz' : 'test',
            skill: librarySkill(test),
            difficulty: test.difficulty?.toLowerCase() as 'easy' | 'medium' | 'hard' | undefined,
            estimatedDuration: test.duration,
            questionCount: test.questionCount,
            source: {
                type: 'course',
                courseId: courseId,
                courseName: undefined // Will be populated from course data
            },
            soloConfig: test.soloConfig!,
            studentHistory: undefined
        }));

        logMaterialLibraryDiagnostic('getCourseMaterials_resolved', { materialCount: libraryMaterials.length });
        return libraryMaterials;

    } catch (error) {
        console.error('❌ Error fetching course materials:', error);
        return [];
    }
}

/**
 * Get all public library materials
 * 
 * @returns Array of public materials
 */
export async function getPublicMaterials(): Promise<LibraryMaterial[]> {
    return getLibraryMaterials({ source: 'public' });
}

/**
 * Search materials with text query and filters
 * 
 * @param query - Search query string
 * @param filters - Additional filters
 * @returns Array of matching materials
 */
export async function searchMaterials(
    query: string,
    filters?: Omit<LibraryFilters, 'searchQuery'>
): Promise<LibraryMaterial[]> {
    return getLibraryMaterials({
        ...filters,
        searchQuery: query
    });
}

/**
 * Get student's practice history for a specific material
 * 
 * @param studentId - Student ID
 * @param materialId - Material ID
 * @returns Student history or undefined
 */
export async function getStudentMaterialHistory(
    studentId: string,
    materialId: string
): Promise<LibraryMaterial['studentHistory']> {
    const historyByMaterialId = await getStudentMaterialHistoryMap(studentId);
    return historyByMaterialId.get(materialId);
}

/**
 * Enrich library materials with student history
 * 
 * @param materials - Array of materials
 * @param studentId - Student ID
 * @returns Materials with history populated
 */
export async function enrichWithStudentHistory(
    materials: LibraryMaterial[],
    studentId: string
): Promise<LibraryMaterial[]> {
    try {
        const historyByMaterialId = await getStudentMaterialHistoryMap(studentId);
        const enrichedMaterials = materials.map((material) => ({
            ...material,
            studentHistory: historyByMaterialId.get(material.id),
        }));

        return enrichedMaterials;
    } catch (error) {
        console.error('❌ Error enriching materials with history:', error);
        return materials;
    }
}

/**
 * Get recommended materials for a student based on their history
 * 
 * @param studentId - Student ID
 * @returns Array of recommended materials
 */
export async function getRecommendedMaterials(
    studentId: string
): Promise<LibraryMaterial[]> {
    try {
        logMaterialLibraryDiagnostic('getRecommendedMaterials_requested', { studentId });

        // Get all available materials
        const allMaterials = await getLibraryMaterials({});

        // Get student's history
        const materialsWithHistory = await enrichWithStudentHistory(allMaterials, studentId);

        // Simple recommendation logic:
        // 1. Materials not yet attempted
        // 2. Materials with low scores (< 70%)
        // 3. Materials practiced long ago (> 7 days)

        const now = Date.now();
        const sevenDaysAgo = now - (7 * 24 * 60 * 60 * 1000);

        const recommended = materialsWithHistory.filter(material => {
            const history = material.studentHistory;

            // Not attempted yet - recommend
            if (!history) {
                return true;
            }

            // Low score - recommend for improvement
            if (history.bestScore && history.bestScore < 70) {
                return true;
            }

            // Practiced long ago - recommend for review
            if (history.lastPracticed && history.lastPracticed < sevenDaysAgo) {
                return true;
            }

            return false;
        });

        // Limit to 10 recommendations
        const limitedRecommendations = recommended.slice(0, 10);

        logMaterialLibraryDiagnostic('getRecommendedMaterials_resolved', {
            materialCount: limitedRecommendations.length,
        });
        return limitedRecommendations;

    } catch (error) {
        console.error('❌ Error fetching recommended materials:', error);
        return [];
    }
}
