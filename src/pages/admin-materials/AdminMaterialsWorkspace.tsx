import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
    get,
    ref,
    remove as removeDb,
    set,
    update as updateDb,
} from 'firebase/database';
import {
    IconArchive,
    IconBooks,
    IconCheck,
    IconClipboardCheck,
    IconCopy,
    IconEye,
    IconRefresh,
    IconSearch,
    IconShieldLock,
    IconTag,
    IconTrash,
    IconUser,
} from '@tabler/icons-react';
import { database } from '../../services/firebase';
import { getAllUsersSecure } from '../../services/userService';
import { logAuditEvent } from '../../services/auditService';
import {
    deleteTestFromFirebase,
    updateTestInFirebase,
    type TestData,
} from '../../services/testStorage';
import {
    classifyRetirementCandidate,
    type RetirementDecisionState,
} from '../../services/retirement/retiredMaterialClassifier';
import {
    createMaterialBooksRepository,
    listPublicBookReviewQueue,
    returnPublicBookToPrivate,
    updateBookMetadata,
} from '../../services/materialCatalog/materialBooks.service';
import { deriveMaterialBookStatus } from '../../services/materialCatalog/bookValidation.service';
import {
    archiveReadingV2PassageMaterial,
    restoreReadingV2PassageMaterial,
} from '../../services/reading-v2/readingV2PassageArchive.service';
import {
    archiveListeningV2MaterialViaWorker,
    restoreListeningV2PartViaWorker,
} from '../../services/listening-v2/listeningV2ArchiveClient';
import {
    createMaterialTestTypeConfigRepository,
    DEFAULT_MATERIAL_TEST_TYPES,
} from '../../services/materialCatalog/testTypeConfig.service';
import { refreshPublicBookReadiness } from '../../services/materialCatalog/publicBookReadiness.client';
import { resolveBookDeliveryWorkerOrigin } from '../../services/book-delivery/bookDelivery.browser';
import {
    approveCourseType,
    getCourseTypes,
    getPendingTypeRequests,
    rejectCourseType,
    type CourseType,
    type PendingTypeRequest,
} from '../../services/courseTypeService';
import { useAuth } from '../../hooks/useAuth';
import { useSecureService } from '../../hooks/useSecureService';
import { ROUTES } from '../../constants/routes';
import type { UserProfile } from '../../types/user.types';
import type { User } from '../../components/admin/admin.types';
import {
    AdminContextualInspector,
    AdminDangerConfirmDialog,
    AdminLedgerTable,
    AdminPageHeader,
    AdminRowActionMenu,
    AdminRowActions,
    AdminRowQuickButton,
    AdminStateBlock,
    AdminStatusPill,
    AdminUnderlineTabs,
    type AdminDangerImpactItem,
    type AdminRowActionItem,
    type AdminStatusTone,
} from '../../components/admin/shell';
import { PublicBookReviewPanel } from '../../components/admin/PublicBookReviewPanel';
import { TestTypeAdminPanel } from '../../components/admin/TestTypeAdminPanel';
import { CourseTypesPanel } from '../../components/admin/CourseTypesPanel';
import { AdminTagManager } from '../../components/admin/AdminTagManager';
import { TeacherBulkDock } from '../../components/teacher-ui/TeacherBulkDock';
import { toast } from '../../components/modern/ToastNotification';
import '../../components/admin/admin-warm-matte.css';

export type MaterialsTab = 'catalog' | 'reviews' | 'taxonomy' | 'retired';
type TaxonomySection = 'test-types' | 'course-types' | 'homework-tags';
type MaterialFamily = 'reading-v2' | 'listening-v2' | 'writing' | 'thcs' | 'books' | 'legacy';
type MaterialVisibilityBucket = 'public' | 'private' | 'archived';
type RetiredFamilyLabel = 'Quiz' | 'Reading V1' | 'Google Drive' | 'Legacy Listening Text';

interface CatalogMaterialRow {
    readonly id: string;
    readonly rawId: string;
    readonly rtdbPath: string;
    readonly title: string;
    readonly family: MaterialFamily;
    readonly familyLabel: string;
    readonly ownerId: string;
    readonly visibility: MaterialVisibilityBucket;
    readonly updatedAt: number;
    readonly rawUpdatedAt?: string;
    readonly materialKind?: string;
    readonly lifecycleState?: string;
    readonly publishedSnapshotVersionId?: string;
    readonly materialRevision?: number;
    readonly testTypeIds?: readonly string[];
    readonly questionCount?: number;
    readonly sourceFullTestId?: string;
    readonly sourceCollection: 'reading_v2' | 'listening_v2' | 'books' | 'tests';
}

interface MaterialLifecycleCapabilities {
    readonly canArchive: boolean;
    readonly canRestore: boolean;
    readonly canToggleVisibility: boolean;
    readonly canPermanentDelete: boolean;
    readonly lifecycleNotice?: string;
    readonly deleteDisabledReason?: string;
}

function getMaterialLifecycleCapabilities(
    material: CatalogMaterialRow,
    dependencyCount: number
): MaterialLifecycleCapabilities {
    if (material.sourceCollection === 'reading_v2') {
        const isPassage = material.materialKind === 'reading-passage';
        const isRemoved = material.lifecycleState === 'removed';
        return {
            canArchive: isPassage && !isRemoved && material.visibility !== 'archived',
            canRestore: isPassage && !isRemoved && material.visibility === 'archived',
            canToggleVisibility: false,
            canPermanentDelete: false,
            lifecycleNotice: isPassage
                ? 'Reading V2 passages archive and restore through the revision-guarded lifecycle service with paired metadata, summary index, and audit-event updates.'
                : 'Composed Reading V2 full tests must transition through the revision-guarded authoring pipeline rather than direct metadata writes.',
            deleteDisabledReason:
                'Versioned Reading V2 metadata cannot be hard-deleted (RTDB integrity rule requires records to remain referenced). Use Archive instead.',
        };
    }

    if (material.sourceCollection === 'listening_v2') {
        const isPart = material.materialKind === 'listening-v2-part';
        const isDraft = material.lifecycleState === 'draft';
        return {
            canArchive: !isDraft && material.visibility !== 'archived',
            canRestore: isPart && material.visibility === 'archived',
            canToggleVisibility: false,
            canPermanentDelete: false,
            lifecycleNotice:
                'Listening V2 archive and part restore run through the Listening V2 lifecycle Worker so published version pins and summary indexes stay consistent.',
            deleteDisabledReason:
                'Published Listening V2 metadata is immutable to protect active student attempts. Use Archive instead.',
        };
    }

    if (material.sourceCollection === 'books') {
        return {
            canArchive: material.visibility !== 'archived',
            canRestore: material.visibility === 'archived',
            canToggleVisibility: material.visibility === 'public',
            canPermanentDelete: false,
            lifecycleNotice:
                material.visibility === 'public'
                    ? 'Returning a public book to private removes its public projection via the Book moderation service. Public publishing requires the Book Reviews tab.'
                    : 'Public publishing for books goes through the Book Reviews tab after readiness validation.',
            deleteDisabledReason:
                'Books cannot be permanently deleted from the catalog to avoid orphaning book nodes and reader projections. Use Archive or Return to Private instead.',
        };
    }

    return {
        canArchive: material.visibility !== 'archived',
        canRestore: material.visibility === 'archived',
        canToggleVisibility: true,
        canPermanentDelete: dependencyCount === 0,
        deleteDisabledReason:
            dependencyCount > 0
                ? `Referenced by ${dependencyCount} course placement(s). Use Archive or visibility controls instead.`
                : undefined,
    };
}

interface RetiredMaterialRow {
    readonly id: string;
    readonly title: string;
    readonly retiredFamily: RetiredFamilyLabel;
    readonly state: RetirementDecisionState;
    readonly reason: string;
    readonly ownerId: string;
    readonly path: string;
}

const ICT_DATETIME_FORMATTER = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
});

function formatIctTimestamp(timestamp?: number | null): string {
    if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) {
        return 'Not set';
    }
    return `${ICT_DATETIME_FORMATTER.format(new Date(timestamp))} ICT`;
}

function parseTimestamp(value: unknown): number {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim()) {
        const parsed = Date.parse(value);
        if (Number.isFinite(parsed)) return parsed;
    }
    return 0;
}

function normalizeVisibility(record: Record<string, unknown>): MaterialVisibilityBucket {
    const status = typeof record.status === 'string' ? record.status.toLowerCase() : '';
    const state = typeof record.state === 'string' ? record.state.toLowerCase() : '';
    const visibility = typeof record.visibility === 'string' ? record.visibility.toLowerCase() : '';
    if (
        status === 'archived' ||
        state === 'archived' ||
        visibility === 'archived' ||
        Boolean(record.archivedAt) ||
        record.archived === true
    ) {
        return 'archived';
    }
    if (
        visibility === 'public' ||
        visibility === 'public-library-published' ||
        record.isPublic === true
    ) {
        return 'public';
    }
    return 'private';
}

function getVisibilityTone(visibility: MaterialVisibilityBucket): AdminStatusTone {
    switch (visibility) {
        case 'public':
            return 'healthy';
        case 'archived':
            return 'warning';
        case 'private':
        default:
            return 'neutral';
    }
}

function formatVisibilityLabel(visibility: MaterialVisibilityBucket): string {
    switch (visibility) {
        case 'public':
            return 'Public';
        case 'archived':
            return 'Archived';
        case 'private':
        default:
            return 'Private';
    }
}

function resolveOwnerFromRecord(record: Record<string, unknown>): string {
    return (
        (typeof record.ownerId === 'string' && record.ownerId) ||
        (typeof record.createdBy === 'string' && record.createdBy) ||
        (typeof record.teacherId === 'string' && record.teacherId) ||
        (typeof record.authorId === 'string' && record.authorId) ||
        ''
    );
}

function resolveTitleFromRecord(record: Record<string, unknown>, fallbackId: string): string {
    return (
        (typeof record.title === 'string' && record.title.trim()) ||
        (typeof record.name === 'string' && record.name.trim()) ||
        fallbackId
    );
}

function classifyTestFamily(
    record: Record<string, unknown>,
    retirementState: RetirementDecisionState
): { family: MaterialFamily; label: string } {
    if (retirementState === 'protect-thcs') {
        return { family: 'thcs', label: 'THCS' };
    }
    const type = typeof record.type === 'string' ? record.type.toLowerCase() : '';
    const skill = typeof record.skill === 'string' ? record.skill.toLowerCase() : '';
    if (type.includes('thcs') || type.includes('thpt') || skill.includes('thcs')) {
        return { family: 'thcs', label: 'THCS' };
    }
    if (type.includes('writing') || skill.includes('writing')) {
        return { family: 'writing', label: 'Writing' };
    }
    return { family: 'legacy', label: 'Legacy' };
}

function mapRetiredFamily(
    state: RetirementDecisionState,
    record: Record<string, unknown>
): RetiredFamilyLabel {
    if (state === 'retire-quiz') return 'Quiz';
    if (state === 'retire-reading-v1') return 'Reading V1';
    if (state === 'retire-drive-backed-listening') {
        const audioFormat = typeof record.audioFormat === 'string' ? record.audioFormat.toLowerCase() : '';
        if (audioFormat === 'text' || record.legacyTextListening === true) {
            return 'Legacy Listening Text';
        }
        return 'Google Drive';
    }
    return 'Legacy Listening Text';
}

function parseMaterialDependencies(rawValue: unknown): Map<string, number> {
    const counts = new Map<string, number>();
    if (!rawValue || typeof rawValue !== 'object' || Array.isArray(rawValue)) {
        return counts;
    }

    for (const entry of Object.values(rawValue as Record<string, unknown>)) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const record = entry as Record<string, unknown>;
        const materialId = typeof record.materialId === 'string' ? record.materialId : '';
        if (materialId) {
            counts.set(materialId, (counts.get(materialId) ?? 0) + 1);
        }
        const originalId =
            typeof record.originalMaterialId === 'string' ? record.originalMaterialId : '';
        if (originalId && originalId !== materialId) {
            counts.set(originalId, (counts.get(originalId) ?? 0) + 1);
        }
    }
    return counts;
}

const FAMILY_FILTERS: readonly { readonly id: 'all' | MaterialFamily; readonly label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'reading-v2', label: 'Reading V2' },
    { id: 'listening-v2', label: 'Listening V2' },
    { id: 'writing', label: 'Writing' },
    { id: 'thcs', label: 'THCS' },
    { id: 'books', label: 'Books' },
    { id: 'legacy', label: 'Legacy' },
];

export const AdminMaterialsWorkspace: React.FC = () => {
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const { user, profile } = useAuth();
    const { authContext } = useSecureService();
    const authContextRef = useRef(authContext);
    authContextRef.current = authContext;
    const userRef = useRef(user);
    userRef.current = user;

    const rawTab = searchParams.get('tab');
    const activeTab: MaterialsTab =
        rawTab === 'catalog' ||
        rawTab === 'reviews' ||
        rawTab === 'taxonomy' ||
        rawTab === 'retired'
            ? rawTab
            : 'catalog';
    const inspectId = searchParams.get('inspect') ?? '';

    const [catalogRows, setCatalogRows] = useState<CatalogMaterialRow[]>([]);
    const [retiredRows, setRetiredRows] = useState<RetiredMaterialRow[]>([]);
    const [dependencyCounts, setDependencyCounts] = useState<Map<string, number>>(new Map());
    const [usersById, setUsersById] = useState<Map<string, UserProfile>>(new Map());
    const [usersList, setUsersList] = useState<UserProfile[]>([]);
    const [reviewQueueCount, setReviewQueueCount] = useState<number>(0);

    const [courseTypes, setCourseTypes] = useState<CourseType[]>([]);
    const [pendingCourseRequests, setPendingCourseRequests] = useState<PendingTypeRequest[]>([]);
    const [taxonomyLoading, setTaxonomyLoading] = useState(false);

    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [partialNotice, setPartialNotice] = useState<string | null>(null);

    const [searchQuery, setSearchQuery] = useState('');
    const [familyFilter, setFamilyFilter] = useState<'all' | MaterialFamily>('all');
    const [visibilityFilter, setVisibilityFilter] = useState<'all' | MaterialVisibilityBucket>('all');
    const [taxonomySection, setTaxonomySection] = useState<TaxonomySection>('test-types');

    const [copiedId, setCopiedId] = useState<string | null>(null);
    const [mutating, setMutating] = useState(false);
    const [deleteTarget, setDeleteTarget] = useState<CatalogMaterialRow | null>(null);
    const [selectedMaterialIds, setSelectedMaterialIds] = useState<string[]>([]);
    const [bulkConfirm, setBulkConfirm] = useState<{
        readonly action: 'archive' | 'restore';
        readonly targets: readonly CatalogMaterialRow[];
        readonly skippedCount: number;
    } | null>(null);

    const testTypeRepository = useMemo(
        () =>
            createMaterialTestTypeConfigRepository({
                read: async (path) => {
                    const snapshot = await get(ref(database, path));
                    return snapshot.val();
                },
                write: async (path, value) => {
                    await set(ref(database, path), value);
                },
            }),
        []
    );

    const materialBooksRepository = useMemo(
        () =>
            createMaterialBooksRepository({
                refreshPublicReadiness: async (bookId) => {
                    const currentUser = userRef.current;
                    if (!currentUser) throw new Error('public_book_readiness_unavailable');
                    await refreshPublicBookReadiness({
                        baseUrl: resolveBookDeliveryWorkerOrigin(),
                        bookId,
                        getIdToken: () => currentUser.getIdToken(),
                    });
                },
                read: async (path) => {
                    const snapshot = await get(ref(database, path));
                    return snapshot.val();
                },
                write: async (path, value) => {
                    await set(ref(database, path), value);
                },
                remove: async (path) => {
                    await removeDb(ref(database, path));
                },
                update: async (payload) => {
                    await updateDb(ref(database), payload);
                },
            }),
        []
    );

    const bookReviewContext = useMemo(
        () => ({
            actorId: user?.uid || authContext?.userId || '',
            actorRole: profile?.role || authContext?.userRole || 'super_admin',
            testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES,
        }),
        [authContext?.userId, authContext?.userRole, profile?.role, user?.uid]
    );

    const courseTypeUsers = useMemo<User[]>(
        () =>
            usersList.map((entry) => ({
                uid: entry.uid,
                email: entry.email ?? '',
                displayName: entry.displayName ?? undefined,
                photoURL: entry.photoURL ?? undefined,
                role:
                    entry.role === 'super_admin' || entry.role === 'teacher'
                        ? entry.role
                        : 'student',
                status: entry.status === 'disabled' ? 'blocked' : 'active',
            })),
        [usersList]
    );

    const loadCatalogAndGovernance = useCallback(async () => {
        setLoading(true);
        setLoadError(null);
        setPartialNotice(null);

        const [
            readingV2Res,
            listeningV2Res,
            booksRes,
            testsRes,
            courseMaterialsRes,
            usersRes,
            reviewQueueRes,
        ] = await Promise.allSettled([
            get(ref(database, 'reading_v2/material_metadata')),
            get(ref(database, 'listening_v2/material_metadata')),
            get(ref(database, 'material_catalog/books')),
            get(ref(database, 'tests')),
            get(ref(database, 'course_materials')),
            getAllUsersSecure(authContextRef.current),
            listPublicBookReviewQueue({
                repository: materialBooksRepository,
            }),
        ]);

        const warnings: string[] = [];
        const nextCatalog: CatalogMaterialRow[] = [];
        const nextRetired: RetiredMaterialRow[] = [];

        if (readingV2Res.status === 'fulfilled') {
            const raw = readingV2Res.value.val();
            if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
                for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
                    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
                    const record = entry as Record<string, unknown>;
                    const rawTestTypeIds = Array.isArray(record.testTypeIds)
                        ? record.testTypeIds.filter((item): item is string => typeof item === 'string')
                        : [];
                    nextCatalog.push({
                        id: `reading_v2:${id}`,
                        rawId: id,
                        rtdbPath: `reading_v2/material_metadata/${id}`,
                        title: resolveTitleFromRecord(record, id),
                        family: 'reading-v2',
                        familyLabel: 'Reading V2',
                        ownerId: resolveOwnerFromRecord(record),
                        visibility: normalizeVisibility(record),
                        updatedAt: parseTimestamp(record.updatedAt ?? record.createdAt),
                        rawUpdatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : undefined,
                        materialKind:
                            typeof record.materialKind === 'string' ? record.materialKind : undefined,
                        lifecycleState:
                            typeof record.state === 'string' ? record.state : undefined,
                        publishedSnapshotVersionId:
                            typeof record.publishedSnapshotVersionId === 'string'
                                ? record.publishedSnapshotVersionId
                                : undefined,
                        materialRevision:
                            typeof record.materialRevision === 'number'
                                ? record.materialRevision
                                : undefined,
                        testTypeIds: rawTestTypeIds,
                        questionCount:
                            typeof record.questionCount === 'number'
                                ? record.questionCount
                                : undefined,
                        sourceFullTestId:
                            typeof record.sourceFullTestId === 'string'
                                ? record.sourceFullTestId
                                : undefined,
                        sourceCollection: 'reading_v2',
                    });
                }
            }
        } else {
            warnings.push('Reading V2');
        }

        if (listeningV2Res.status === 'fulfilled') {
            const raw = listeningV2Res.value.val();
            if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
                for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
                    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
                    const record = entry as Record<string, unknown>;
                    nextCatalog.push({
                        id: `listening_v2:${id}`,
                        rawId: id,
                        rtdbPath: `listening_v2/material_metadata/${id}`,
                        title: resolveTitleFromRecord(record, id),
                        family: 'listening-v2',
                        familyLabel: 'Listening V2',
                        ownerId: resolveOwnerFromRecord(record),
                        visibility: normalizeVisibility(record),
                        updatedAt: parseTimestamp(record.updatedAt ?? record.createdAt),
                        materialKind:
                            typeof record.materialKind === 'string' ? record.materialKind : undefined,
                        lifecycleState:
                            typeof record.state === 'string' ? record.state : undefined,
                        sourceCollection: 'listening_v2',
                    });
                }
            }
        } else {
            warnings.push('Listening V2');
        }

        if (booksRes.status === 'fulfilled') {
            const raw = booksRes.value.val();
            if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
                for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
                    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
                    const record = entry as Record<string, unknown>;
                    const metadata =
                        record.metadata && typeof record.metadata === 'object'
                            ? (record.metadata as Record<string, unknown>)
                            : record;
                    nextCatalog.push({
                        id: `books:${id}`,
                        rawId: id,
                        rtdbPath: `material_catalog/books/${id}`,
                        title: resolveTitleFromRecord(metadata, id),
                        family: 'books',
                        familyLabel: 'Books',
                        ownerId: resolveOwnerFromRecord(metadata),
                        visibility: normalizeVisibility(metadata),
                        updatedAt: parseTimestamp(metadata.updatedAt ?? metadata.createdAt),
                        sourceCollection: 'books',
                    });
                }
            }
        } else {
            warnings.push('Books');
        }

        if (testsRes.status === 'fulfilled') {
            const raw = testsRes.value.val();
            if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
                for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
                    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
                    const record = entry as Record<string, unknown>;
                    const path = `/tests/${id}`;
                    const classification = classifyRetirementCandidate(record, {
                        path,
                        root: 'tests',
                    });
                    if (classification.state.startsWith('retire-')) {
                        nextRetired.push({
                            id,
                            title: resolveTitleFromRecord(record, id),
                            retiredFamily: mapRetiredFamily(classification.state, record),
                            state: classification.state,
                            reason: classification.reason,
                            ownerId: resolveOwnerFromRecord(record),
                            path,
                        });
                        continue;
                    }

                    const { family, label } = classifyTestFamily(record, classification.state);
                    nextCatalog.push({
                        id,
                        rawId: id,
                        rtdbPath: `tests/${id}`,
                        title: resolveTitleFromRecord(record, id),
                        family,
                        familyLabel: label,
                        ownerId: resolveOwnerFromRecord(record),
                        visibility: normalizeVisibility(record),
                        updatedAt: parseTimestamp(record.updatedAt ?? record.createdAt),
                        sourceCollection: 'tests',
                    });
                }
            }
        } else {
            warnings.push('Tests');
        }

        if (courseMaterialsRes.status === 'fulfilled') {
            setDependencyCounts(parseMaterialDependencies(courseMaterialsRes.value.val()));
        } else {
            warnings.push('course dependency links');
        }

        if (usersRes.status === 'fulfilled') {
            const map = new Map<string, UserProfile>();
            const list: UserProfile[] = [];
            for (const item of usersRes.value) {
                if (item?.uid) {
                    const profileItem = item as UserProfile;
                    map.set(profileItem.uid, profileItem);
                    list.push(profileItem);
                }
            }
            setUsersById(map);
            setUsersList(list);
        } else {
            warnings.push('owner directory');
        }

        if (reviewQueueRes.status === 'fulfilled') {
            setReviewQueueCount(reviewQueueRes.value.length);
        }

        nextCatalog.sort((a, b) => b.updatedAt - a.updatedAt);
        setCatalogRows(nextCatalog);
        setRetiredRows(nextRetired);

        const allCatalogFailed =
            readingV2Res.status === 'rejected' &&
            listeningV2Res.status === 'rejected' &&
            booksRes.status === 'rejected' &&
            testsRes.status === 'rejected';
        if (allCatalogFailed) {
            setLoadError('Could not load material catalog from the database.');
        } else if (warnings.length > 0) {
            setPartialNotice(`Some material sources could not be loaded: ${warnings.join(', ')}.`);
        }

        setLoading(false);
    }, [materialBooksRepository]);

    const loadCourseTaxonomy = useCallback(async () => {
        setTaxonomyLoading(true);
        try {
            const [types, requests] = await Promise.all([
                getCourseTypes(),
                getPendingTypeRequests(),
            ]);
            setCourseTypes(types);
            setPendingCourseRequests(requests);
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Failed to load course types.');
        } finally {
            setTaxonomyLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadCatalogAndGovernance();
    }, [loadCatalogAndGovernance]);

    useEffect(() => {
        if (activeTab === 'taxonomy' && taxonomySection === 'course-types') {
            void loadCourseTaxonomy();
        }
    }, [activeTab, loadCourseTaxonomy, taxonomySection]);

    const updateRouteState = useCallback(
        (nextTab: MaterialsTab, nextInspect?: string | null) => {
            const next = new URLSearchParams(searchParams);
            next.set('tab', nextTab);
            if (nextInspect) {
                next.set('inspect', nextInspect);
            } else {
                next.delete('inspect');
            }
            setSearchParams(next, { replace: true });
        },
        [searchParams, setSearchParams]
    );

    const resolveOwnerLabel = useCallback(
        (ownerId?: string): string => {
            if (!ownerId) return 'Unassigned';
            const found = usersById.get(ownerId);
            if (!found) return ownerId;
            return found.displayName?.trim() || found.email?.trim() || ownerId;
        },
        [usersById]
    );

    const filteredCatalog = useMemo(() => {
        const query = searchQuery.trim().toLowerCase();
        return catalogRows.filter((row) => {
            if (familyFilter !== 'all' && row.family !== familyFilter) return false;
            if (visibilityFilter !== 'all' && row.visibility !== visibilityFilter) return false;
            if (!query) return true;
            const ownerName = resolveOwnerLabel(row.ownerId).toLowerCase();
            return (
                row.title.toLowerCase().includes(query) ||
                row.rawId.toLowerCase().includes(query) ||
                row.familyLabel.toLowerCase().includes(query) ||
                ownerName.includes(query)
            );
        });
    }, [catalogRows, familyFilter, resolveOwnerLabel, searchQuery, visibilityFilter]);

    const inspectedMaterial = useMemo(() => {
        if (activeTab !== 'catalog' || !inspectId) return null;
        return (
            catalogRows.find((row) => row.id === inspectId || row.rawId === inspectId) ?? null
        );
    }, [activeTab, catalogRows, inspectId]);

    const inspectedDependencyCount = inspectedMaterial
        ? dependencyCounts.get(inspectedMaterial.rawId) ??
          dependencyCounts.get(inspectedMaterial.id) ??
          0
        : 0;

    useEffect(() => {
        const validIds = new Set(catalogRows.map((row) => row.id));
        setSelectedMaterialIds((prev) =>
            prev.some((id) => !validIds.has(id)) ? prev.filter((id) => validIds.has(id)) : prev
        );
    }, [catalogRows]);

    const selectedMaterialIdSet = useMemo(() => new Set(selectedMaterialIds), [selectedMaterialIds]);
    const selectedMaterials = useMemo(
        () => catalogRows.filter((row) => selectedMaterialIdSet.has(row.id)),
        [catalogRows, selectedMaterialIdSet]
    );

    const selectedArchivableMaterials = useMemo(
        () =>
            selectedMaterials.filter((row) => {
                const deps = dependencyCounts.get(row.rawId) ?? dependencyCounts.get(row.id) ?? 0;
                return getMaterialLifecycleCapabilities(row, deps).canArchive;
            }),
        [dependencyCounts, selectedMaterials]
    );

    const selectedRestorableMaterials = useMemo(
        () =>
            selectedMaterials.filter((row) => {
                const deps = dependencyCounts.get(row.rawId) ?? dependencyCounts.get(row.id) ?? 0;
                return getMaterialLifecycleCapabilities(row, deps).canRestore;
            }),
        [dependencyCounts, selectedMaterials]
    );

    const allFilteredCatalogSelected =
        filteredCatalog.length > 0 &&
        filteredCatalog.every((row) => selectedMaterialIdSet.has(row.id));

    const toggleMaterialSelection = useCallback((materialId: string) => {
        setSelectedMaterialIds((prev) =>
            prev.includes(materialId)
                ? prev.filter((id) => id !== materialId)
                : [...prev, materialId]
        );
    }, []);

    const toggleSelectAllCatalog = useCallback(() => {
        setSelectedMaterialIds((prev) => {
            const visibleIds = filteredCatalog.map((row) => row.id);
            const allSelected = visibleIds.length > 0 && visibleIds.every((id) => prev.includes(id));
            if (allSelected) {
                const visibleSet = new Set(visibleIds);
                return prev.filter((id) => !visibleSet.has(id));
            }
            return Array.from(new Set([...prev, ...visibleIds]));
        });
    }, [filteredCatalog]);

    const retiredCountsByFamily = useMemo(() => {
        const counts: Record<RetiredFamilyLabel, number> = {
            Quiz: 0,
            'Reading V1': 0,
            'Google Drive': 0,
            'Legacy Listening Text': 0,
        };
        for (const row of retiredRows) {
            counts[row.retiredFamily] += 1;
        }
        return counts;
    }, [retiredRows]);

    const handleCopyId = async (materialId: string) => {
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(materialId);
            }
            setCopiedId(materialId);
            toast.success('Material ID copied.');
            setTimeout(() => {
                setCopiedId((current) => (current === materialId ? null : current));
            }, 1800);
        } catch {
            toast.error('Could not copy material ID.');
        }
    };

    const executeMaterialLifecycleChange = async (
        material: CatalogMaterialRow,
        nextVisibility: MaterialVisibilityBucket,
        actorUserId: string
    ) => {
        if (material.sourceCollection === 'tests') {
            const testUpdateResult = await updateTestInFirebase(material.rawId, {
                isPublic: nextVisibility === 'public',
                isPublished: nextVisibility !== 'archived',
                state: nextVisibility === 'archived' ? 'archived' : 'active',
            } as Partial<TestData>);
            if (testUpdateResult && testUpdateResult.success === false) {
                throw new Error(testUpdateResult.error || 'Could not update test visibility.');
            }
        } else if (material.sourceCollection === 'reading_v2') {
            if (material.materialKind !== 'reading-passage') {
                throw new Error(
                    'Composed Reading V2 full tests must transition through the revision-guarded authoring pipeline.'
                );
            }
            const readingV2Repo = {
                read: async (path: string) => {
                    const snapshot = await get(ref(database, path));
                    return snapshot.val();
                },
                update: async (updates: Record<string, unknown | null>) => {
                    await updateDb(ref(database), updates);
                },
            };
            const passageInput = {
                materialId: material.rawId,
                ownerId: material.ownerId,
                title: material.title,
                visibility: material.visibility === 'public' ? 'public' : 'private',
                materialKind: 'reading-passage' as const,
                testTypeIds: material.testTypeIds ?? [],
                sourceFullTestId: material.sourceFullTestId,
                updatedAt:
                    material.rawUpdatedAt || new Date(material.updatedAt || Date.now()).toISOString(),
                currentVersionId: material.publishedSnapshotVersionId,
                publishedSnapshotVersionId: material.publishedSnapshotVersionId,
                questionCount: material.questionCount,
                materialRevision: material.materialRevision,
            };
            const correlationId = `admin-materials:${Date.now()}:${material.rawId}`;
            if (nextVisibility === 'archived') {
                await archiveReadingV2PassageMaterial({
                    actorUserId,
                    actorRole: 'super_admin',
                    passage: passageInput,
                    repository: readingV2Repo,
                    correlationId,
                    sourceFeatureId: 'admin_panel',
                    sourceRoute: ROUTES.ADMIN_MATERIALS,
                });
            } else if (material.visibility === 'archived') {
                await restoreReadingV2PassageMaterial({
                    actorUserId,
                    actorRole: 'super_admin',
                    passage: passageInput,
                    repository: readingV2Repo,
                    restoreVisibility: nextVisibility === 'public' ? 'public' : 'private',
                    correlationId,
                    sourceFeatureId: 'admin_panel',
                    sourceRoute: ROUTES.ADMIN_MATERIALS,
                });
            } else {
                throw new Error(
                    'Reading V2 visibility transitions require revision-guarded publication.'
                );
            }
        } else if (material.sourceCollection === 'listening_v2') {
            if (nextVisibility === 'archived') {
                await archiveListeningV2MaterialViaWorker({ materialId: material.rawId });
            } else if (
                material.visibility === 'archived' &&
                material.materialKind === 'listening-v2-part'
            ) {
                await restoreListeningV2PartViaWorker({
                    materialId: material.rawId,
                    visibility: nextVisibility === 'public' ? 'public' : 'private',
                });
            } else {
                throw new Error(
                    'This Listening V2 transition must be performed via the Listening V2 authoring pipeline.'
                );
            }
        } else if (material.sourceCollection === 'books') {
            if (material.visibility === 'public' && nextVisibility === 'private') {
                await returnPublicBookToPrivate(
                    material.rawId,
                    'Returned to private by super_admin from Materials workspace.',
                    materialBooksRepository,
                    bookReviewContext
                );
            } else if (nextVisibility === 'archived') {
                await updateBookMetadata(
                    material.rawId,
                    { status: 'archived' },
                    materialBooksRepository,
                    bookReviewContext
                );
            } else if (material.visibility === 'archived') {
                const [currentBook, bookNodes] = await Promise.all([
                    materialBooksRepository.readBook(material.rawId),
                    materialBooksRepository.listBookNodes(material.rawId),
                ]);
                const restoredStatus =
                    currentBook?.bookMode === 'pdf'
                        ? currentBook.setupActivations && currentBook.setupActivations.length > 0
                            ? 'ready'
                            : 'draft-in-progress'
                        : deriveMaterialBookStatus(bookNodes, false);
                await updateBookMetadata(
                    material.rawId,
                    { status: restoredStatus, visibility: 'private' },
                    materialBooksRepository,
                    bookReviewContext
                );
            } else {
                throw new Error(
                    'Publishing a book to the public library requires approval in the Book Reviews tab.'
                );
            }
        }
    };

    const handleToggleArchiveOrVisibility = async (
        material: CatalogMaterialRow,
        nextVisibility: MaterialVisibilityBucket
    ) => {
        const actorUserId = user?.uid || authContext?.userId || '';
        setMutating(true);
        try {
            await executeMaterialLifecycleChange(material, nextVisibility, actorUserId);

            logAuditEvent(
                {
                    action: 'STATUS_CHANGE',
                    target: 'material',
                    targetId: material.rawId,
                    details: {
                        family: material.family,
                        fromVisibility: material.visibility,
                        toVisibility: nextVisibility,
                        dependencyCount:
                            dependencyCounts.get(material.rawId) ??
                            dependencyCounts.get(material.id) ??
                            0,
                    },
                },
                authContextRef.current
            );
            toast.success(
                nextVisibility === 'archived'
                    ? `Archived "${material.title}".`
                    : `Updated "${material.title}" to ${formatVisibilityLabel(nextVisibility)}.`
            );
            await loadCatalogAndGovernance();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Could not update material visibility.');
        } finally {
            setMutating(false);
        }
    };

    const handleConfirmBulkMaterialLifecycle = async () => {
        if (!bulkConfirm) return;
        const actorUserId = user?.uid || authContext?.userId || '';
        const nextVisibility: MaterialVisibilityBucket =
            bulkConfirm.action === 'archive' ? 'archived' : 'private';
        setMutating(true);
        try {
            const results = await Promise.allSettled(
                bulkConfirm.targets.map((row) =>
                    executeMaterialLifecycleChange(row, nextVisibility, actorUserId)
                )
            );
            const appliedCount = results.filter((res) => res.status === 'fulfilled').length;
            const failedCount = results.length - appliedCount;

            logAuditEvent(
                {
                    action: 'STATUS_CHANGE',
                    target: 'material',
                    targetId:
                        bulkConfirm.action === 'archive'
                            ? 'bulk_archive_materials'
                            : 'bulk_restore_materials',
                    details: {
                        operation:
                            bulkConfirm.action === 'archive'
                                ? 'bulk_archive_materials'
                                : 'bulk_restore_materials',
                        requestedCount: bulkConfirm.targets.length + bulkConfirm.skippedCount,
                        appliedCount,
                        skippedCount: bulkConfirm.skippedCount,
                        failedCount,
                        materialIds: bulkConfirm.targets.map((row) => row.rawId),
                    },
                },
                authContextRef.current
            );

            const verb = bulkConfirm.action === 'archive' ? 'Archived' : 'Restored';
            if (appliedCount > 0 && failedCount === 0) {
                toast.success(
                    `${verb} ${appliedCount} ${appliedCount === 1 ? 'material' : 'materials'}${
                        bulkConfirm.skippedCount > 0
                            ? ` (${bulkConfirm.skippedCount} ineligible skipped)`
                            : ''
                    }.`
                );
            } else if (appliedCount > 0) {
                toast.warning(
                    `${verb} ${appliedCount} material(s); ${failedCount} failed${
                        bulkConfirm.skippedCount > 0
                            ? `, ${bulkConfirm.skippedCount} skipped`
                            : ''
                    }.`
                );
            } else {
                toast.error(`Could not ${bulkConfirm.action} selected materials.`);
            }
            setSelectedMaterialIds([]);
            setBulkConfirm(null);
            await loadCatalogAndGovernance();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Bulk material action failed.');
        } finally {
            setMutating(false);
        }
    };

    const handleConfirmDeleteMaterial = async () => {
        if (!deleteTarget) return;
        if (deleteTarget.sourceCollection !== 'tests') {
            toast.error('Permanent delete is disabled for versioned and book catalog families. Use Archive instead.');
            setDeleteTarget(null);
            return;
        }
        const refs =
            dependencyCounts.get(deleteTarget.rawId) ?? dependencyCounts.get(deleteTarget.id) ?? 0;
        if (refs > 0) {
            toast.error('Permanent delete is blocked while course links exist.');
            setDeleteTarget(null);
            return;
        }

        setMutating(true);
        try {
            const deleteResult = await deleteTestFromFirebase(deleteTarget.rawId);
            if (deleteResult && deleteResult.success === false) {
                throw new Error(deleteResult.error || 'Could not delete material.');
            }
            logAuditEvent(
                {
                    action: 'DELETE',
                    target: 'material',
                    targetId: deleteTarget.rawId,
                    details: {
                        family: deleteTarget.family,
                        rtdbPath: deleteTarget.rtdbPath,
                    },
                },
                authContextRef.current
            );
            toast.success(`Deleted "${deleteTarget.title}".`);
            setDeleteTarget(null);
            updateRouteState('catalog', null);
            await loadCatalogAndGovernance();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Could not delete material.');
        } finally {
            setMutating(false);
        }
    };

    const handleApproveCourseType = async (requestId: string) => {
        try {
            await approveCourseType(requestId);
            logAuditEvent(
                {
                    action: 'STATUS_CHANGE',
                    target: 'course_type_request',
                    targetId: requestId,
                    details: { decision: 'approve' },
                },
                authContextRef.current
            );
            toast.success('Course type request approved.');
            await loadCourseTaxonomy();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Could not approve course type.');
        }
    };

    const handleRejectCourseType = async (requestId: string) => {
        try {
            await rejectCourseType(requestId);
            logAuditEvent(
                {
                    action: 'STATUS_CHANGE',
                    target: 'course_type_request',
                    targetId: requestId,
                    details: { decision: 'reject' },
                },
                authContextRef.current
            );
            toast.success('Course type request rejected.');
            await loadCourseTaxonomy();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Could not reject course type.');
        }
    };

    return (
        <div className="admin-workspace-stage">
            <AdminPageHeader
                title="Materials & Reviews"
                meta={
                    <span className="admin-tabular-nums">
                        {catalogRows.length} catalog · {reviewQueueCount} pending reviews ·{' '}
                        {retiredRows.length} quarantined
                    </span>
                }
                actions={
                    <button
                        type="button"
                        className="admin-wm-btn"
                        onClick={() => void loadCatalogAndGovernance()}
                        disabled={loading}
                    >
                        <IconRefresh size={16} stroke={1.8} aria-hidden="true" />
                        <span>Refresh</span>
                    </button>
                }
            />

            <AdminUnderlineTabs<MaterialsTab>
                ariaLabel="Materials and Reviews views"
                activeId={activeTab}
                onChange={(nextTab) => {
                    setSelectedMaterialIds([]);
                    updateRouteState(nextTab, null);
                }}
                items={[
                    {
                        id: 'catalog',
                        label: 'Catalog',
                        icon: <IconBooks size={16} stroke={1.8} aria-hidden="true" />,
                        count: catalogRows.length,
                    },
                    {
                        id: 'reviews',
                        label: 'Book Reviews',
                        icon: <IconClipboardCheck size={16} stroke={1.8} aria-hidden="true" />,
                        count: reviewQueueCount,
                    },
                    {
                        id: 'taxonomy',
                        label: 'Taxonomy',
                        icon: <IconTag size={16} stroke={1.8} aria-hidden="true" />,
                    },
                    {
                        id: 'retired',
                        label: 'Retired & Quarantine',
                        icon: <IconShieldLock size={16} stroke={1.8} aria-hidden="true" />,
                        count: retiredRows.length,
                    },
                ]}
            />

            {partialNotice && (
                <AdminStateBlock
                    variant="partial"
                    title={partialNotice}
                    actionLabel="Retry"
                    onRetry={() => void loadCatalogAndGovernance()}
                    compact
                />
            )}

            {activeTab === 'catalog' && (
                <section className="admin-wm-stack" aria-label="Material catalog">
                    <div className="admin-sheet admin-wm-stack admin-wm-stack--sm">
                        <div className="admin-wm-group">
                            <div
                                className="admin-wm-input-wrap"
                                style={{ flex: '1 1 240px', minWidth: 0 }}
                            >
                                <span className="admin-wm-input-icon" aria-hidden="true">
                                    <IconSearch size={15} />
                                </span>
                                <input
                                    type="search"
                                    aria-label="Search materials"
                                    className="admin-wm-input admin-wm-input--with-icon"
                                    placeholder="Search title, ID, family, or owner..."
                                    value={searchQuery}
                                    onChange={(event) => setSearchQuery(event.currentTarget.value)}
                                />
                            </div>
                            <select
                                aria-label="Filter materials by visibility"
                                className="admin-wm-select"
                                style={{ flex: '0 1 170px', minWidth: '130px' }}
                                value={visibilityFilter}
                                onChange={(event) =>
                                    setVisibilityFilter(
                                        event.currentTarget.value as 'all' | MaterialVisibilityBucket
                                    )
                                }
                            >
                                <option value="all">All visibility</option>
                                <option value="public">Public</option>
                                <option value="private">Private</option>
                                <option value="archived">Archived</option>
                            </select>
                        </div>

                        <div className="admin-chip-row" role="group" aria-label="Filter by material family">
                            {FAMILY_FILTERS.map((family) => (
                                <button
                                    key={family.id}
                                    type="button"
                                    className="admin-chip"
                                    aria-pressed={familyFilter === family.id}
                                    onClick={() => setFamilyFilter(family.id)}
                                >
                                    {family.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    {loadError ? (
                        <AdminStateBlock
                            variant="error"
                            title={loadError}
                            actionLabel="Retry"
                            onRetry={() => void loadCatalogAndGovernance()}
                        />
                    ) : loading ? (
                        <AdminStateBlock variant="loading" title="Loading material catalog..." />
                    ) : filteredCatalog.length === 0 ? (
                        <AdminStateBlock
                            variant="empty"
                            title="No materials match the current filters."
                        />
                    ) : (
                        <AdminLedgerTable label="Materials catalog">
                            <table>
                                <thead>
                                    <tr>
                                        <th scope="col" style={{ width: '40px' }}>
                                            <input
                                                type="checkbox"
                                                aria-label="Select all visible materials"
                                                checked={allFilteredCatalogSelected}
                                                onChange={toggleSelectAllCatalog}
                                            />
                                        </th>
                                        <th scope="col">Material</th>
                                        <th scope="col">Family</th>
                                        <th scope="col">Owner</th>
                                        <th scope="col">Visibility</th>
                                        <th scope="col">Updated (ICT)</th>
                                        <th scope="col" style={{ textAlign: 'right' }}>
                                            Actions
                                        </th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredCatalog.map((row) => {
                                        const isSelected = inspectedMaterial?.id === row.id;
                                        const isChecked = selectedMaterialIdSet.has(row.id);
                                        const rowDeps =
                                            dependencyCounts.get(row.rawId) ??
                                            dependencyCounts.get(row.id) ??
                                            0;
                                        const caps = getMaterialLifecycleCapabilities(row, rowDeps);
                                        const menuItems: AdminRowActionItem[] = [
                                            {
                                                id: 'inspect',
                                                label: 'Inspect Details',
                                                icon: <IconEye size={14} stroke={1.8} aria-hidden="true" />,
                                                onSelect: () => updateRouteState('catalog', row.id),
                                            },
                                            ...(caps.canToggleVisibility
                                                ? [
                                                      {
                                                          id: 'toggle-visibility',
                                                          label:
                                                              row.visibility === 'public'
                                                                  ? row.sourceCollection === 'books'
                                                                      ? 'Return to Private'
                                                                      : 'Make Private'
                                                                  : 'Make Public',
                                                          icon: (
                                                              <IconEye
                                                                  size={14}
                                                                  stroke={1.8}
                                                                  aria-hidden="true"
                                                              />
                                                          ),
                                                          onSelect: () =>
                                                              void handleToggleArchiveOrVisibility(
                                                                  row,
                                                                  row.visibility === 'public'
                                                                      ? 'private'
                                                                      : 'public'
                                                              ),
                                                      },
                                                  ]
                                                : []),
                                            {
                                                id: 'copy-id',
                                                label: 'Copy Material ID',
                                                icon: <IconCopy size={14} stroke={1.8} aria-hidden="true" />,
                                                onSelect: () => void handleCopyId(row.rawId),
                                            },
                                            ...(row.ownerId
                                                ? [
                                                      {
                                                          id: 'owner',
                                                          label: 'View Owner',
                                                          icon: (
                                                              <IconUser
                                                                  size={14}
                                                                  stroke={1.8}
                                                                  aria-hidden="true"
                                                              />
                                                          ),
                                                          onSelect: () =>
                                                              navigate(
                                                                  `${ROUTES.ADMIN_PEOPLE}?inspect=${encodeURIComponent(
                                                                      row.ownerId
                                                                  )}`
                                                              ),
                                                      },
                                                  ]
                                                : []),
                                            {
                                                id: 'delete',
                                                label: 'Delete Permanently',
                                                icon: <IconTrash size={14} stroke={1.8} aria-hidden="true" />,
                                                tone: 'danger',
                                                dividerBefore: true,
                                                disabled: !caps.canPermanentDelete,
                                                onSelect: () => setDeleteTarget(row),
                                            },
                                        ];
                                        return (
                                            <tr
                                                key={row.id}
                                                tabIndex={0}
                                                aria-selected={isSelected}
                                                onClick={() => updateRouteState('catalog', row.id)}
                                                onKeyDown={(event) => {
                                                    if (event.key === 'Enter' || event.key === ' ') {
                                                        event.preventDefault();
                                                        updateRouteState('catalog', row.id);
                                                    }
                                                }}
                                                style={{
                                                    cursor: 'pointer',
                                                    background:
                                                        isSelected || isChecked
                                                            ? 'var(--admin-accent-soft)'
                                                            : undefined,
                                                }}
                                            >
                                                <td
                                                    onClick={(event) => event.stopPropagation()}
                                                    onKeyDown={(event) => event.stopPropagation()}
                                                >
                                                    <input
                                                        type="checkbox"
                                                        aria-label={`Select material ${row.title}`}
                                                        checked={isChecked}
                                                        onChange={() => toggleMaterialSelection(row.id)}
                                                    />
                                                </td>
                                                <td>
                                                    <div style={{ fontWeight: 600 }}>{row.title}</div>
                                                    <div className="admin-wm-dim admin-tabular-nums">
                                                        {row.rawId}
                                                    </div>
                                                </td>
                                                <td>
                                                    <AdminStatusPill
                                                        tone="info"
                                                        label={row.familyLabel}
                                                    />
                                                </td>
                                                <td>{resolveOwnerLabel(row.ownerId)}</td>
                                                <td>
                                                    <AdminStatusPill
                                                        tone={getVisibilityTone(row.visibility)}
                                                        label={formatVisibilityLabel(row.visibility)}
                                                    />
                                                </td>
                                                <td className="admin-tabular-nums">
                                                    {formatIctTimestamp(row.updatedAt)}
                                                </td>
                                                <td>
                                                    <AdminRowActions>
                                                        {row.visibility !== 'archived' &&
                                                        caps.canArchive ? (
                                                            <AdminRowQuickButton
                                                                label="Archive"
                                                                ariaLabel={`Archive ${row.title}`}
                                                                icon={
                                                                    <IconArchive
                                                                        size={14}
                                                                        stroke={1.8}
                                                                        aria-hidden="true"
                                                                    />
                                                                }
                                                                disabled={mutating}
                                                                onClick={() =>
                                                                    void handleToggleArchiveOrVisibility(
                                                                        row,
                                                                        'archived'
                                                                    )
                                                                }
                                                            />
                                                        ) : row.visibility === 'archived' &&
                                                          caps.canRestore ? (
                                                            <AdminRowQuickButton
                                                                label="Restore"
                                                                ariaLabel={`Restore ${row.title}`}
                                                                icon={
                                                                    <IconEye
                                                                        size={14}
                                                                        stroke={1.8}
                                                                        aria-hidden="true"
                                                                    />
                                                                }
                                                                tone="accent"
                                                                disabled={mutating}
                                                                onClick={() =>
                                                                    void handleToggleArchiveOrVisibility(
                                                                        row,
                                                                        'private'
                                                                    )
                                                                }
                                                            />
                                                        ) : (
                                                            <AdminRowQuickButton
                                                                label="Inspect"
                                                                ariaLabel={`Inspect ${row.title}`}
                                                                icon={
                                                                    <IconEye
                                                                        size={14}
                                                                        stroke={1.8}
                                                                        aria-hidden="true"
                                                                    />
                                                                }
                                                                onClick={() =>
                                                                    updateRouteState('catalog', row.id)
                                                                }
                                                            />
                                                        )}
                                                        <AdminRowActionMenu
                                                            label={`More actions for ${row.title}`}
                                                            items={menuItems}
                                                            disabled={mutating}
                                                        />
                                                    </AdminRowActions>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </AdminLedgerTable>
                    )}

                    <TeacherBulkDock
                        selectedCount={selectedMaterials.length}
                        itemLabelSingular="material"
                        itemLabelPlural="materials"
                        ariaLabel="Bulk material actions"
                        onClear={() => setSelectedMaterialIds([])}
                        actions={[
                            {
                                id: 'bulk-archive-materials',
                                label: `Archive Selected (${selectedArchivableMaterials.length})`,
                                tone: 'default',
                                disabled: mutating || selectedArchivableMaterials.length === 0,
                                onClick: () =>
                                    setBulkConfirm({
                                        action: 'archive',
                                        targets: selectedArchivableMaterials,
                                        skippedCount:
                                            selectedMaterials.length -
                                            selectedArchivableMaterials.length,
                                    }),
                            },
                            {
                                id: 'bulk-restore-materials',
                                label: `Restore Selected (${selectedRestorableMaterials.length})`,
                                tone: 'primary',
                                disabled: mutating || selectedRestorableMaterials.length === 0,
                                onClick: () =>
                                    setBulkConfirm({
                                        action: 'restore',
                                        targets: selectedRestorableMaterials,
                                        skippedCount:
                                            selectedMaterials.length -
                                            selectedRestorableMaterials.length,
                                    }),
                            },
                        ]}
                    />
                </section>
            )}

            {activeTab === 'reviews' && (
                <section aria-label="Public book reviews">
                    <PublicBookReviewPanel
                        context={bookReviewContext}
                        repository={materialBooksRepository}
                        usersById={usersById}
                        inspectBookId={inspectId || null}
                        onInspectBookChange={(bookId) => updateRouteState('reviews', bookId)}
                        onQueueCountChange={setReviewQueueCount}
                    />
                </section>
            )}

            {activeTab === 'taxonomy' && (
                <section className="admin-wm-stack" aria-label="Material taxonomy">
                    <div
                        className="admin-chip-row"
                        role="group"
                        aria-label="Taxonomy category selector"
                    >
                        <button
                            type="button"
                            className="admin-chip"
                            aria-pressed={taxonomySection === 'test-types'}
                            onClick={() => setTaxonomySection('test-types')}
                        >
                            Test Types
                        </button>
                        <button
                            type="button"
                            className="admin-chip"
                            aria-pressed={taxonomySection === 'course-types'}
                            onClick={() => setTaxonomySection('course-types')}
                        >
                            Course Types
                        </button>
                        <button
                            type="button"
                            className="admin-chip"
                            aria-pressed={taxonomySection === 'homework-tags'}
                            onClick={() => setTaxonomySection('homework-tags')}
                        >
                            Homework Tags
                        </button>
                    </div>

                    {taxonomySection === 'test-types' && (
                        <TestTypeAdminPanel
                            context={{
                                uid: user?.uid || authContext?.userId || '',
                                role: profile?.role || authContext?.userRole || 'super_admin',
                            }}
                            repository={testTypeRepository}
                        />
                    )}

                    {taxonomySection === 'course-types' && (
                        <CourseTypesPanel
                            courseTypes={courseTypes}
                            pendingRequests={pendingCourseRequests}
                            users={courseTypeUsers}
                            loading={taxonomyLoading}
                            onApprove={(requestId) => void handleApproveCourseType(requestId)}
                            onReject={(requestId) => void handleRejectCourseType(requestId)}
                        />
                    )}

                    {taxonomySection === 'homework-tags' && <AdminTagManager />}
                </section>
            )}

            {activeTab === 'retired' && (
                <section className="admin-wm-stack" aria-label="Retired and quarantined materials">
                    <div className="admin-pulse-strip" aria-label="Retired family counts">
                        {(
                            [
                                'Quiz',
                                'Reading V1',
                                'Google Drive',
                                'Legacy Listening Text',
                            ] as const
                        ).map((label) => (
                            <span key={label} className="admin-wm-badge">
                                <span>{label}:</span>
                                <strong className="admin-tabular-nums">
                                    {retiredCountsByFamily[label]}
                                </strong>
                            </span>
                        ))}
                    </div>

                    <div className="admin-wm-alert admin-wm-alert--info" role="note">
                        <div>
                            <div className="admin-wm-alert-title">
                                Read-Only Governance Boundary
                            </div>
                            <div>
                                Completed Academic Results retain Answer Review in student history.
                                Application Purge of retired source records runs via CLI:{' '}
                                <code>npm run materials:purge-retired</code>.
                            </div>
                        </div>
                    </div>

                    {loading ? (
                        <AdminStateBlock
                            variant="loading"
                            title="Scanning retired material quarantine..."
                        />
                    ) : retiredRows.length === 0 ? (
                        <AdminStateBlock
                            variant="empty"
                            title="No retired legacy materials detected."
                        />
                    ) : (
                        <AdminLedgerTable label="Retired and quarantined materials">
                            <table>
                                <thead>
                                    <tr>
                                        <th scope="col">Material</th>
                                        <th scope="col">Retired Family</th>
                                        <th scope="col">Owner</th>
                                        <th scope="col">Classification</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {retiredRows.map((row) => (
                                        <tr key={row.id}>
                                            <td>
                                                <div style={{ fontWeight: 600 }}>{row.title}</div>
                                                <div className="admin-wm-dim admin-tabular-nums">
                                                    {row.path}
                                                </div>
                                            </td>
                                            <td>
                                                <AdminStatusPill
                                                    tone="warning"
                                                    label={row.retiredFamily}
                                                />
                                            </td>
                                            <td>
                                                {row.ownerId ? (
                                                    <button
                                                        type="button"
                                                        className="admin-entity-link"
                                                        onClick={() =>
                                                            navigate(
                                                                `${ROUTES.ADMIN_PEOPLE}?inspect=${encodeURIComponent(
                                                                    row.ownerId
                                                                )}`
                                                            )
                                                        }
                                                    >
                                                        {resolveOwnerLabel(row.ownerId)}
                                                    </button>
                                                ) : (
                                                    'Unassigned'
                                                )}
                                            </td>
                                            <td className="admin-wm-dim">{row.reason}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </AdminLedgerTable>
                    )}
                </section>
            )}

            <AdminContextualInspector
                open={Boolean(inspectedMaterial)}
                title={inspectedMaterial?.title ?? 'Material details'}
                subtitle={inspectedMaterial ? inspectedMaterial.familyLabel : undefined}
                onClose={() => updateRouteState('catalog', null)}
                footer={
                    inspectedMaterial ? (() => {
                        const caps = getMaterialLifecycleCapabilities(
                            inspectedMaterial,
                            inspectedDependencyCount
                        );
                        return (
                            <div className="admin-wm-group admin-wm-group--between">
                                <div className="admin-wm-group">
                                    {inspectedMaterial.visibility !== 'archived' ? (
                                        <button
                                            type="button"
                                            className="admin-wm-btn"
                                            disabled={mutating || !caps.canArchive}
                                            onClick={() =>
                                                void handleToggleArchiveOrVisibility(
                                                    inspectedMaterial,
                                                    'archived'
                                                )
                                            }
                                        >
                                            <IconArchive size={15} stroke={1.8} aria-hidden="true" />
                                            <span>Archive</span>
                                        </button>
                                    ) : (
                                        <button
                                            type="button"
                                            className="admin-wm-btn"
                                            disabled={mutating || !caps.canRestore}
                                            onClick={() =>
                                                void handleToggleArchiveOrVisibility(
                                                    inspectedMaterial,
                                                    'private'
                                                )
                                            }
                                        >
                                            <IconEye size={15} stroke={1.8} aria-hidden="true" />
                                            <span>Restore Private</span>
                                        </button>
                                    )}
                                    {caps.canToggleVisibility && (
                                        <button
                                            type="button"
                                            className="admin-wm-btn admin-wm-btn--soft"
                                            disabled={mutating}
                                            onClick={() =>
                                                void handleToggleArchiveOrVisibility(
                                                    inspectedMaterial,
                                                    inspectedMaterial.visibility === 'public'
                                                        ? 'private'
                                                        : 'public'
                                                )
                                            }
                                        >
                                            <IconEye size={15} stroke={1.8} aria-hidden="true" />
                                            <span>
                                                {inspectedMaterial.visibility === 'public'
                                                    ? 'Make Private'
                                                    : 'Make Public'}
                                            </span>
                                        </button>
                                    )}
                                </div>
                                <button
                                    type="button"
                                    className="admin-wm-btn admin-wm-btn--danger"
                                    disabled={mutating || !caps.canPermanentDelete}
                                    title={caps.deleteDisabledReason}
                                    onClick={() => setDeleteTarget(inspectedMaterial)}
                                >
                                    <IconTrash size={15} stroke={1.8} aria-hidden="true" />
                                    <span>Delete Permanently</span>
                                </button>
                            </div>
                        );
                    })() : undefined
                }
            >
                {inspectedMaterial && (
                    <div className="admin-wm-stack">
                        <div className="admin-wm-group">
                            <AdminStatusPill tone="info" label={inspectedMaterial.familyLabel} />
                            <AdminStatusPill
                                tone={getVisibilityTone(inspectedMaterial.visibility)}
                                label={formatVisibilityLabel(inspectedMaterial.visibility)}
                            />
                        </div>

                        <dl className="admin-kv-grid">
                            <div>
                                <dt>Material ID</dt>
                                <dd>
                                    <div className="admin-wm-group">
                                        <code className="admin-tabular-nums">
                                            {inspectedMaterial.rawId}
                                        </code>
                                        <button
                                            type="button"
                                            className="admin-wm-btn admin-wm-btn--sm"
                                            aria-label={`Copy ID ${inspectedMaterial.rawId}`}
                                            style={{ minWidth: '44px', minHeight: '44px' }}
                                            onClick={() =>
                                                void handleCopyId(inspectedMaterial.rawId)
                                            }
                                        >
                                            {copiedId === inspectedMaterial.rawId ? (
                                                <IconCheck size={15} stroke={1.9} aria-hidden="true" />
                                            ) : (
                                                <IconCopy size={15} stroke={1.8} aria-hidden="true" />
                                            )}
                                            <span>
                                                {copiedId === inspectedMaterial.rawId
                                                    ? 'Copied'
                                                    : 'Copy ID'}
                                            </span>
                                        </button>
                                    </div>
                                </dd>
                            </div>
                            <div>
                                <dt>Owner</dt>
                                <dd>
                                    {inspectedMaterial.ownerId ? (
                                        <button
                                            type="button"
                                            className="admin-entity-link"
                                            onClick={() =>
                                                navigate(
                                                    `${ROUTES.ADMIN_PEOPLE}?inspect=${encodeURIComponent(
                                                        inspectedMaterial.ownerId
                                                    )}`
                                                )
                                            }
                                        >
                                            {resolveOwnerLabel(inspectedMaterial.ownerId)}
                                        </button>
                                    ) : (
                                        'Unassigned'
                                    )}
                                </dd>
                            </div>
                            <div>
                                <dt>Course Dependencies</dt>
                                <dd className="admin-tabular-nums">
                                    {inspectedDependencyCount} linked course{' '}
                                    {inspectedDependencyCount === 1 ? 'placement' : 'placements'}
                                </dd>
                            </div>
                            <div>
                                <dt>Updated (ICT)</dt>
                                <dd className="admin-tabular-nums">
                                    {formatIctTimestamp(inspectedMaterial.updatedAt)}
                                </dd>
                            </div>
                        </dl>

                        {(() => {
                            const caps = getMaterialLifecycleCapabilities(
                                inspectedMaterial,
                                inspectedDependencyCount
                            );
                            return (
                                <>
                                    {caps.lifecycleNotice && (
                                        <div className="admin-wm-alert admin-wm-alert--info" role="note">
                                            <div>{caps.lifecycleNotice}</div>
                                        </div>
                                    )}
                                    {inspectedDependencyCount > 0 ? (
                                        <div className="admin-wm-alert admin-wm-alert--warning" role="alert">
                                            <div>
                                                <div className="admin-wm-alert-title">
                                                    Permanent delete blocked by course dependencies
                                                </div>
                                                <div>
                                                    Referenced by {inspectedDependencyCount} course placement(s).
                                                    Use Archive or visibility controls instead. Completed Academic
                                                    Results remain retained in student history.
                                                </div>
                                            </div>
                                        </div>
                                    ) : !caps.canPermanentDelete && caps.deleteDisabledReason ? (
                                        <div className="admin-wm-alert admin-wm-alert--warning" role="note">
                                            <div>
                                                <div className="admin-wm-alert-title">
                                                    Permanent delete disabled for {inspectedMaterial.familyLabel}
                                                </div>
                                                <div>{caps.deleteDisabledReason}</div>
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="admin-wm-alert admin-wm-alert--info" role="note">
                                            <div>
                                                No active course placements found. Completed Academic Results
                                                remain retained even if source material is archived or removed.
                                            </div>
                                        </div>
                                    )}
                                </>
                            );
                        })()}
                    </div>
                )}
            </AdminContextualInspector>

            <AdminDangerConfirmDialog
                opened={Boolean(deleteTarget)}
                onClose={() => {
                    if (!mutating) setDeleteTarget(null);
                }}
                onConfirm={handleConfirmDeleteMaterial}
                tier="high-impact"
                tone="danger"
                title={`Permanently delete "${deleteTarget?.title ?? ''}"`}
                description={
                    <p style={{ margin: 0 }}>
                        Permanently removes this unlinked material from the catalog. Completed Academic Results remain retained.
                    </p>
                }
                confirmationPhrase={deleteTarget ? `DELETE ${deleteTarget.rawId}` : undefined}
                confirmLabel="Delete permanently"
                busy={mutating}
            />

            <AdminDangerConfirmDialog
                opened={Boolean(bulkConfirm)}
                onClose={() => {
                    if (!mutating) setBulkConfirm(null);
                }}
                onConfirm={() => {
                    void handleConfirmBulkMaterialLifecycle();
                }}
                tier="standard"
                tone={bulkConfirm?.action === 'archive' ? 'warning' : 'primary'}
                title={
                    bulkConfirm?.action === 'archive'
                        ? `Archive ${bulkConfirm.targets.length} ${
                              bulkConfirm.targets.length === 1 ? 'material' : 'materials'
                          }`
                        : `Restore ${bulkConfirm?.targets.length ?? 0} ${
                              bulkConfirm?.targets.length === 1 ? 'material' : 'materials'
                          } to private`
                }
                description={
                    <p style={{ margin: 0 }}>
                        {bulkConfirm?.action === 'archive'
                            ? 'Routes each eligible material through its family lifecycle service (Reading V2 passage archive, Listening V2 Worker, Book status, or legacy tests) while retaining completed Academic Results.'
                            : 'Restores each eligible archived material to private visibility via its family lifecycle service.'}
                    </p>
                }
                impactItems={
                    bulkConfirm
                        ? ([
                              {
                                  label: 'Eligible materials',
                                  value: String(bulkConfirm.targets.length),
                                  tone: bulkConfirm.action === 'archive' ? 'warning' : 'neutral',
                              },
                              ...(bulkConfirm.skippedCount > 0
                                  ? [
                                        {
                                            label: 'Ineligible skipped',
                                            value: String(bulkConfirm.skippedCount),
                                            tone: 'neutral' as const,
                                        },
                                    ]
                                  : []),
                          ] satisfies AdminDangerImpactItem[])
                        : undefined
                }
                safetyNotice="Composed full tests or families without direct restore remain untouched."
                confirmLabel={
                    bulkConfirm?.action === 'archive'
                        ? `Archive ${bulkConfirm.targets.length} ${
                              bulkConfirm.targets.length === 1 ? 'material' : 'materials'
                          }`
                        : `Restore ${bulkConfirm?.targets.length ?? 0} ${
                              bulkConfirm?.targets.length === 1 ? 'material' : 'materials'
                          }`
                }
                busy={mutating}
            />
        </div>
    );
};

export default AdminMaterialsWorkspace;
