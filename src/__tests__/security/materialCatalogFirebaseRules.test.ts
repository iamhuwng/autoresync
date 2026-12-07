import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  afterAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  archiveListeningV2Part,
  createListeningV2Draft,
  getListeningV2Draft,
  LISTENING_V2_PATHS,
  ListeningV2PartRevisionConflictError,
  ListeningV2RevisionConflictError,
  openOrCreateListeningV2PartDraft,
  publishListeningV2Draft,
  saveListeningV2Draft,
  setListeningV2PartVisibility,
  type ListeningV2RtdbAdapter,
} from '../../services/listening-v2/listeningV2Repository.service';
import { createCanonical40QuestionListeningV2Document } from '../../services/listening-v2/fixtures/listeningV2CanonicalFixtures';
import { getMaterialSummaryRecordPath } from '../../services/materialCatalog/materialSummaryPort.service';
import { createListeningV2PublishWorkerHandler } from '../../../cloudflare/src/upload-worker/listening-v2-publish';

vi.mock('../../services/firebase', () => ({ database: {} }));
vi.mock('../../services/restoreGuard', () => ({ isRestoreInProgress: async () => false }));

const databaseRules = JSON.parse(readFileSync('database.rules.json', 'utf8')) as {
  rules: Record<string, unknown>;
};
const DATABASE_RULES = readFileSync('database.rules.json', 'utf8');
const PROJECT_ID = 'demo-prd-0052-material-catalog-rules';
const hasDatabaseEmulator = Boolean(process.env.FIREBASE_DATABASE_EMULATOR_HOST);
const describeEmulator = hasDatabaseEmulator ? describe : describe.skip;

let testEnv: RulesTestEnvironment;

const seedMaterialCatalogUsers = async (): Promise<void> => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.database();

    await db.ref('users/student-1/role').set('student');
    await db.ref('users/teacher-1/role').set('teacher');
    await db.ref('users/teacher-2/role').set('teacher');
    await db.ref('users/admin-1/role').set('super_admin');
    await db.ref('material_catalog/books/book-1').set({
      bookId: 'book-1',
      ownerId: 'teacher-1',
      title: 'Owner Book',
      testTypeIds: ['ielts'],
      visibility: 'private',
      status: 'draft-in-progress',
      createdAt: '2026-06-04T00:00:00.000Z',
      updatedAt: '2026-06-04T00:00:00.000Z',
      createdBy: 'teacher-1',
      updatedBy: 'teacher-1',
    });
    await db.ref('material_catalog/material_indexes/by_owner/teacher-1/material-public').set(
      materialSummary('material-public', 'teacher-1', 'public', 'reading-passage'),
    );
    await db.ref('material_catalog/material_indexes/by_visibility/public/material-public').set(
      materialSummary('material-public', 'teacher-1', 'public', 'reading-passage'),
    );
    await db.ref('material_catalog/public_book_projections/book-public').set(publicBookProjection('book-public'));
  });
};

const makeMaterialCatalogRuleContexts = () => ({
  admin: testEnv.authenticatedContext('admin-1'),
  student: testEnv.authenticatedContext('student-1'),
  teacher: testEnv.authenticatedContext('teacher-1'),
  otherTeacher: testEnv.authenticatedContext('teacher-2'),
  unauthenticated: testEnv.unauthenticatedContext(),
});

const materialSummary = (
  materialId: string,
  ownerId = 'teacher-1',
  visibility: 'private' | 'public' = 'private',
  materialKind: 'reading-passage' | 'full-test' | 'book' = 'reading-passage',
) => ({
  materialId,
  ownerId,
  title: 'Reading Passage Summary',
  visibility,
  materialKind,
  updatedAt: '2026-06-04T00:00:00.000Z',
});

const universalMaterialSummary = (
  materialId: string,
  overrides: Record<string, unknown> = {},
) => ({
  schemaVersion: 1,
  materialId,
  producerId: 'generic-test',
  materialKind: 'full-test',
  surfaceFamily: 'assessment',
  ownerId: 'teacher-1',
  title: 'Universal Material',
  visibility: 'private',
  lifecycleState: 'active',
  skillId: 'reading',
  primaryTestTypeId: 'ielts',
  testTypeIds: ['ielts'],
  testTypeMembership: { ielts: true },
  tags: ['reading'],
  questionCount: 40,
  durationMinutes: 60,
  updatedAt: '2026-07-07T00:00:00.000Z',
  ...overrides,
});

const bookMetadata = (overrides: Record<string, unknown> = {}) => ({
  bookId: 'book-2',
  ownerId: 'teacher-1',
  title: 'Book Draft',
  testTypeIds: ['ielts'],
  visibility: 'private',
  status: 'draft-empty',
  createdAt: '2026-06-04T00:00:00.000Z',
  updatedAt: '2026-06-04T00:00:00.000Z',
  createdBy: 'teacher-1',
  updatedBy: 'teacher-1',
  ...overrides,
});

const bookNode = (overrides: Record<string, unknown> = {}) => ({
  nodeId: 'node-1',
  bookId: 'book-1',
  type: 'section',
  title: 'Section',
  order: 1,
  createdAt: '2026-06-04T00:00:00.000Z',
  updatedAt: '2026-06-04T00:00:00.000Z',
  ...overrides,
});

const publicBookProjection = (bookId: string, overrides: Record<string, unknown> = {}) => ({
  bookId,
  title: 'Public Book',
  testTypeIds: ['ielts'],
  visibility: 'public-library-published',
  status: 'ready',
  updatedAt: '2026-06-04T00:00:00.000Z',
  approvedAt: '2026-06-04T00:00:00.000Z',
  approvedBy: 'admin-1',
  nodes: {
    node1: {
      nodeId: 'node1',
      type: 'section',
      title: 'Public Section',
      order: 1,
    },
  },
  ...overrides,
});

describe('Material Catalog Firebase rule contract', () => {
  it('defines material_catalog Test Type and teacher preference nodes', () => {
    const materialCatalog = databaseRules.rules.material_catalog as Record<string, unknown> | undefined;

    expect(materialCatalog).toBeDefined();
    expect(materialCatalog?.test_types).toBeDefined();
    expect(materialCatalog?.teacher_test_type_preferences).toBeDefined();
    expect(materialCatalog?.material_indexes).toBeDefined();
    expect(materialCatalog?.material_summary_indexes).toBeDefined();
    expect(materialCatalog?.books).toBeDefined();
    expect(materialCatalog?.book_nodes).toBeDefined();
    expect(materialCatalog?.public_book_projections).toBeDefined();
    expect(materialCatalog?.book_indexes).toBeDefined();
  });

  it('does not gate material_catalog at the root because child rules own scoped access', () => {
    const materialCatalog = databaseRules.rules.material_catalog as Record<string, unknown>;

    expect(materialCatalog['.read']).toBeUndefined();
    expect(materialCatalog['.write']).toBeUndefined();
  });

  it('lets authenticated users read Test Types and keeps writes super_admin-only', () => {
    const materialCatalog = databaseRules.rules.material_catalog as Record<string, unknown>;
    const testTypes = materialCatalog.test_types as Record<string, unknown>;

    expect(testTypes['.read']).toBe('auth != null');
    expect(testTypes['.write']).toContain("root.child('users').child(auth.uid).child('role').val() === 'super_admin'");
  });

  it('indexes Test Types for active, teacherSelectable, and displayOrder queries', () => {
    const materialCatalog = databaseRules.rules.material_catalog as Record<string, unknown>;
    const testTypes = materialCatalog.test_types as Record<string, unknown>;

    expect(testTypes['.indexOn']).toEqual(
      expect.arrayContaining(['active', 'teacherSelectable', 'displayOrder']),
    );
  });

  it('gates teacher Test Type preferences to owner or super_admin', () => {
    const materialCatalog = databaseRules.rules.material_catalog as Record<string, unknown>;
    const preferences = materialCatalog.teacher_test_type_preferences as Record<string, unknown>;
    const teacherRule = preferences.$teacherId as Record<string, string>;

    expect(teacherRule['.read']).toContain('$teacherId === auth.uid');
    expect(teacherRule['.read']).toContain("root.child('users').child(auth.uid).child('role').val() === 'super_admin'");
    expect(teacherRule['.write']).toContain('$teacherId === auth.uid');
    expect(teacherRule['.write']).toContain("root.child('users').child(auth.uid).child('role').val() === 'super_admin'");
    expect(teacherRule['.validate']).toContain("newData.child('teacherId').val() === $teacherId");
    expect(teacherRule['.validate']).toContain('pinnedTestTypeIds');
  });

  it('gates raw Book metadata to owners and super_admin without public-library leakage', () => {
    const materialCatalog = databaseRules.rules.material_catalog as Record<string, unknown>;
    const books = materialCatalog.books as Record<string, unknown>;
    const bookRule = books.$bookId as Record<string, string>;

    expect(bookRule['.read']).toContain("data.child('ownerId').val() === auth.uid");
    expect(bookRule['.read']).not.toContain("data.child('visibility').val() === 'public-library-published'");
    expect(bookRule['.read']).not.toContain("data.child('visibility').val() === 'public-library-pending-review'");
    expect(bookRule['.read']).not.toContain("data.child('visibility').val() === 'public-library-rejected'");
    expect(bookRule['.read']).not.toContain("role').val() === 'student'");
    expect(bookRule['.write']).toContain("newData.child('ownerId').val() === auth.uid");
    expect(bookRule['.write']).toContain("root.child('users').child(auth.uid).child('role').val() === 'super_admin'");
    expect(bookRule['.validate']).toContain("newData.hasChildren(['bookId', 'ownerId', 'title', 'testTypeIds', 'visibility', 'status', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy'])");
    expect(bookRule['.validate']).not.toContain("newData.hasChildren(['bookId', 'ownerId', 'title', 'authors'");
    expect(bookRule['.validate']).toContain('draft-empty');
    expect(bookRule['.validate']).toContain('public-library-published');
  });

  it('gates Book nodes to Book owners/super_admin and validates required node shape', () => {
    const materialCatalog = databaseRules.rules.material_catalog as Record<string, unknown>;
    const bookNodes = materialCatalog.book_nodes as Record<string, unknown>;
    const bookRule = bookNodes.$bookId as Record<string, unknown>;
    const nodeRule = (bookRule.$nodeId as Record<string, string>);

    expect(bookRule['.read']).toContain("root.child('material_catalog').child('books').child($bookId).child('ownerId').val() === auth.uid");
    expect(bookRule['.write']).toContain("root.child('material_catalog').child('books').child($bookId).child('ownerId').val() === auth.uid");
    expect(nodeRule['.validate']).toContain("newData.hasChildren(['nodeId', 'bookId', 'type', 'title', 'order', 'createdAt', 'updatedAt'])");
    expect(nodeRule['.validate']).toContain("!newData.child('parentNodeId').exists()");
    expect(nodeRule['.validate']).not.toContain("newData.hasChildren(['nodeId', 'bookId', 'parentNodeId'");
    expect(nodeRule['.validate']).not.toContain("'materialRefs', 'createdAt'");
    expect(nodeRule['.validate']).toContain('$nodeId');
    expect(nodeRule['.validate']).toContain("!newData.child('hiddenProvenance').exists()");
  });

  it('defines public-safe Book projection read/write rules', () => {
    const materialCatalog = databaseRules.rules.material_catalog as Record<string, unknown>;
    const projections = materialCatalog.public_book_projections as Record<string, unknown>;
    const projectionRule = projections.$bookId as Record<string, string>;
    const asText = JSON.stringify(projectionRule);

    expect(projectionRule['.read']).toContain("root.child('users').child(auth.uid).child('role').val() === 'teacher'");
    expect(projectionRule['.read']).toContain("root.child('users').child(auth.uid).child('role').val() === 'super_admin'");
    expect(projectionRule['.read']).not.toContain("role').val() === 'student'");
    expect(projectionRule['.write']).toContain("root.child('users').child(auth.uid).child('role').val() === 'super_admin'");
    expect(projectionRule['.validate']).toContain("newData.child('bookId').val() === $bookId");
    expect(projectionRule['.validate']).toContain("newData.hasChildren(['bookId', 'title', 'testTypeIds', 'visibility', 'status', 'updatedAt', 'approvedAt', 'approvedBy', 'nodes'])");
    expect(projectionRule['.validate']).not.toContain("'authors', 'testTypeIds', 'tags'");
    expect(projectionRule['.validate']).toContain('approvedBy');
    expect(projectionRule['.validate']).toContain('nodes');
    expect(asText).toContain("!newData.child('answerKey').exists()");
    expect(asText).toContain("!newData.child('answerKeys').exists()");
    expect(asText).toContain("!newData.child('hiddenProvenance').exists()");
    expect(asText).toContain("!newData.child('importEvidence').exists()");
    expect(asText).toContain("!newData.child('canonicalEditableDraft').exists()");
  });

  it('defines Book listing indexes by owner, visibility, and Test Type', () => {
    const materialCatalog = databaseRules.rules.material_catalog as Record<string, unknown>;
    const indexes = materialCatalog.book_indexes as Record<string, unknown>;

    expect(indexes.by_owner).toBeDefined();
    expect(indexes.by_visibility).toBeDefined();
    expect(indexes.by_test_type).toBeDefined();
    expect(JSON.stringify(indexes)).toContain('bookId');
    expect(JSON.stringify(indexes)).toContain('ownerId');
    expect(JSON.stringify(indexes)).toContain('visibility');
  });

  it('gates material summary indexes to teachers and super_admin while denying student browsing', () => {
    const materialCatalog = databaseRules.rules.material_catalog as Record<string, unknown>;
    const indexes = materialCatalog.material_indexes as Record<string, unknown>;
    const ownerBucket = indexes.by_owner as Record<string, unknown>;
    const ownerListRule = ownerBucket.$ownerId as Record<string, unknown>;
    const ownerRule = ownerListRule.$materialId as Record<string, string>;
    const visibilityBucket = indexes.by_visibility as Record<string, unknown>;
    const visibilityListRule = visibilityBucket.$visibility as Record<string, unknown>;
    const visibilityRule = visibilityListRule.$materialId as Record<string, string>;

    expect(ownerListRule['.read']).toContain('$ownerId === auth.uid');
    expect(ownerListRule['.read']).toContain("root.child('users').child(auth.uid).child('role').val() === 'super_admin'");
    expect(ownerRule['.read']).toContain('$ownerId === auth.uid');
    expect(ownerRule['.read']).toContain("root.child('users').child(auth.uid).child('role').val() === 'super_admin'");
    expect(ownerRule['.read']).not.toContain("role').val() === 'student'");
    expect(ownerRule['.write']).toContain("newData.child('ownerId').val() === $ownerId");
    expect(ownerRule['.write']).toContain('$ownerId === auth.uid');
    expect(ownerRule['.validate']).toContain("newData.child('materialId').val() === $materialId");
    expect(ownerRule['.validate']).toContain("newData.child('ownerId').val() === $ownerId");

    expect(visibilityListRule['.read']).toContain("$visibility === 'public'");
    expect(visibilityListRule['.read']).toContain("root.child('users').child(auth.uid).child('role').val() === 'teacher'");
    expect(visibilityRule['.read']).toContain("$visibility === 'public'");
    expect(visibilityRule['.read']).toContain("root.child('users').child(auth.uid).child('role').val() === 'teacher'");
    expect(visibilityRule['.read']).not.toContain("role').val() === 'student'");
    expect(visibilityRule['.write']).toContain("newData.child('visibility').val() === $visibility");
    expect(visibilityRule['.validate']).toContain("newData.child('materialId').val() === $materialId");
  });

  it('allows owner cleanup of stale material summary indexes from canonical metadata ownership', () => {
    const materialCatalog = databaseRules.rules.material_catalog as Record<string, unknown>;
    const indexes = materialCatalog.material_indexes as Record<string, unknown>;
    const ownerRule = ((indexes.by_owner as Record<string, unknown>).$ownerId as Record<string, unknown>)
      .$materialId as Record<string, string>;
    const visibilityRule = ((indexes.by_visibility as Record<string, unknown>).$visibility as Record<string, unknown>)
      .$materialId as Record<string, string>;
    const kindRule = ((indexes.by_material_kind as Record<string, unknown>).$materialKind as Record<string, unknown>)
      .$materialId as Record<string, string>;
    const testTypeRule = ((indexes.by_test_type as Record<string, unknown>).$testTypeId as Record<string, unknown>)
      .$materialId as Record<string, string>;
    const sourceRule = ((indexes.by_source_full_test as Record<string, unknown>).$sourceFullTestId as Record<string, unknown>)
      .$materialId as Record<string, string>;

    [
      ownerRule,
      visibilityRule,
      kindRule,
      testTypeRule,
      sourceRule,
    ].forEach((rule) => {
      expect(rule['.write']).toContain(
        "root.child('reading_v2').child('material_metadata').child($materialId).child('ownerId').val() === auth.uid",
      );
    });
  });

  it('validates material summary indexes as safe lightweight rows only', () => {
    const materialCatalog = databaseRules.rules.material_catalog as Record<string, unknown>;
    const indexes = materialCatalog.material_indexes as Record<string, unknown>;
    const asText = JSON.stringify(indexes);

    expect(asText).toContain('materialId');
    expect(asText).toContain('ownerId');
    expect(asText).toContain('title');
    expect(asText).toContain('visibility');
    expect(asText).toContain('materialKind');
    expect(asText).toContain('testTypeIds');
    expect(asText).toContain('testTypeMembership');
    expect(asText).toContain('updatedAt');
    expect(asText).toContain("newData.child('title').isString()");
    expect(asText).toContain("newData.child('updatedAt').isString()");
    expect(asText).toContain("newData.child('visibility').val() === 'private'");
    expect(asText).toContain("newData.child('visibility').val() === 'public'");
    expect(asText).toContain("!newData.child('answerKey').exists()");
    expect(asText).toContain("!newData.child('answerKeys').exists()");
    expect(asText).toContain("!newData.child('hiddenProvenance').exists()");
    expect(asText).toContain("!newData.child('importEvidence').exists()");
    expect(asText).toContain("!newData.child('canonicalEditableDraft').exists()");
  });

  it('defines versioned universal summary ownership, public-read, and schema rules', () => {
    const materialCatalog = databaseRules.rules.material_catalog as Record<string, any>;
    const indexes = materialCatalog.material_summary_indexes.v1;
    expect(indexes.by_source_full_test).toBeUndefined();

    const ownerBucket = indexes.by_owner.$ownerId;
    const publicBucket = indexes.by_visibility.$visibility;
    const byIdRule = indexes.by_id.$materialId;
    const universalRowRules = [
      byIdRule,
      ownerBucket.$materialId,
      publicBucket.$materialId,
      indexes.by_material_kind.$materialKind.$materialId,
      indexes.by_test_type.$testTypeId.$materialId,
    ];
    const asText = JSON.stringify(indexes);

    expect(ownerBucket['.read']).toContain('$ownerId === auth.uid');
    expect(ownerBucket['.indexOn']).toContain('updatedAt');
    expect(publicBucket['.read']).toContain("$visibility === 'public'");
    expect(publicBucket['.read']).toContain("role').val() === 'teacher'");
    expect(publicBucket['.read']).toContain("role').val() === 'student'");
    expect(byIdRule['.read']).toContain("data.child('lifecycleState').val() === 'active'");
    expect(byIdRule['.validate']).toContain("newData.child('schemaVersion').val() === 1");
    expect(byIdRule['.validate']).toContain("newData.child('materialId').val() === $materialId");
    expect(byIdRule['.validate']).toContain('testTypeMembership');
    expect(byIdRule.$other['.validate']).toBe(false);
    universalRowRules.forEach((rule) => {
      expect(rule.$other['.validate']).toBe(false);
    });
    expect(byIdRule.description['.validate']).toBe('newData.isString()');
    expect(byIdRule.questionCount['.validate']).toBe('newData.isNumber() && newData.val() >= 0');
    expect(byIdRule.durationMinutes['.validate']).toBe('newData.isNumber() && newData.val() >= 0');
    expect(byIdRule.brokenRefCount['.validate']).toBe('newData.isNumber() && newData.val() >= 0');
    expect(byIdRule.hasStudentSafeProjection['.validate']).toBe('newData.isBoolean()');
    expect(byIdRule.deliveryProjectionReady['.validate']).toBe('newData.isBoolean()');
    expect(byIdRule.studentSafeProjectionReady['.validate']).toBe('newData.isBoolean()');
    expect(byIdRule.passageRefCount['.validate']).toBe('newData.isNumber() && newData.val() >= 0');
    expect(byIdRule.testTypeMembership.$testTypeId['.validate']).toBe('newData.val() === true');
    expect(asText).toContain("newData.child('lifecycleState').val() === 'active'");
    expect(asText).toContain("newData.child('testTypeMembership').child($testTypeId).val() === true");
    expect(asText).toContain("!newData.child('document').exists()");
    expect(asText).toContain("!newData.child('questions').exists()");
    expect(asText).toContain("!newData.child('answerKey').exists()");
    expect(asText).toContain("!newData.child('studentAnswers').exists()");
    universalRowRules.forEach((rule) => {
      expect(rule['.write']).toContain("data.child('producerId').val() !== 'material-book'");
      expect(rule['.write']).toContain("data.child('visibility').val() !== 'public'");
    });
  });

  it('indexes compound summary scopes at their queried parent and validates path keys', () => {
    const indexes = (databaseRules.rules.material_catalog as any).material_summary_indexes.v1;
    expect(indexes.by_owner_kind).toBeUndefined();
    expect(indexes.by_visibility_kind).toBeUndefined();
    const cases = [
      ['by_owner_family', indexes.by_owner_family.$ownerId.$surfaceFamily, ['surfaceFamily']],
      ['by_visibility_family', indexes.by_visibility_family.$visibility.$surfaceFamily, ['surfaceFamily']],
      ['by_owner_family_type', indexes.by_owner_family_type.$ownerId.$surfaceFamily.$testTypeId, ['surfaceFamily', 'testTypeMembership']],
      ['by_visibility_family_type', indexes.by_visibility_family_type.$visibility.$surfaceFamily.$testTypeId, ['surfaceFamily', 'testTypeMembership']],
    ] as const;

    cases.forEach(([, parent, fields]) => {
      expect(parent['.indexOn']).toEqual(['updatedAt']);
      const row = parent.$materialId;
      expect(row.$other['.validate']).toBe(false);
      expect(row['.write']).toContain("newData.child('materialKind').val() !== 'book'");
      expect(row['.write']).toContain("newData.child('surfaceFamily').val() !== 'book'");
      expect(row['.validate']).toContain("newData.child('lifecycleState').val() === 'active'");
      expect(row['.validate']).toContain("newData.child('materialId').val() === $materialId");
      expect(row['.validate']).toContain("!newData.child('answerKey').exists()");
      fields.forEach((field) => expect(row['.validate']).toContain(`newData.child('${field}')`));
    });
    const safeFields = [
      'bookMode', 'bookStatus', 'bookVisibility', 'authors', 'subtitle', 'publisher',
      'series', 'coverUrl', 'brokenRefReasons', 'sourceOrderDisplay',
      'sourceQuestionRange', 'sourceFullTestTitle', 'gradeLevel', 'examType',
    ];
    const allRows = [
      indexes.by_id.$materialId,
      indexes.by_owner.$ownerId.$materialId,
      indexes.by_visibility.$visibility.$materialId,
      indexes.by_material_kind.$materialKind.$materialId,
      indexes.by_test_type.$testTypeId.$materialId,
      ...cases.map(([, parent]) => parent.$materialId),
    ];
    allRows.forEach((row) => {
      safeFields.forEach((field) => expect(row[field]).toBeDefined());
      expect(row.bookMode['.validate']).toContain("newData.val() === 'pdf'");
      expect(row.bookVisibility['.validate']).toContain("newData.val() === 'public-library-published'");
      expect(row.bookVisibility['.validate']).toContain("newData.val() === 'public-library-rejected'");
      expect(row.authors.$index['.validate']).toBe('newData.isString()');
      expect(row.brokenRefReasons.$index['.validate']).toBe('newData.isString()');
      expect(row.gradeLevel['.validate']).toBe('newData.isNumber() && newData.val() >= 0');
      expect(row.examType['.validate']).toBe('newData.isString()');
      expect(row.$other['.validate']).toBe(false);
    });
    expect(indexes.by_owner_family.$ownerId['.read']).toBe(indexes.by_owner.$ownerId['.read']);
    expect(indexes.by_visibility_family.$visibility['.read']).toBe(indexes.by_visibility.$visibility['.read']);
  });

  it('defines owner-scoped archive indexes as safe lightweight rows only', () => {
    const materialCatalog = databaseRules.rules.material_catalog as Record<string, unknown>;
    const archiveIndexes = materialCatalog.material_archive_indexes as Record<string, any>;
    const listRule = archiveIndexes.by_owner.$ownerId['reading-passage'] as Record<string, any>;
    const rowRule = archiveIndexes.by_owner.$ownerId['reading-passage'].$materialId as Record<string, string>;
    const asText = JSON.stringify(archiveIndexes);

    expect(listRule['.read']).toContain('$ownerId === auth.uid');
    expect(listRule['.indexOn']).toEqual(['archivedAt']);
    expect(rowRule['.read']).toContain('$ownerId === auth.uid');
    expect(rowRule['.write']).toContain('$ownerId === auth.uid');
    expect(rowRule['.validate']).toContain("newData.child('materialId').val() === $materialId");
    expect(rowRule['.validate']).toContain("newData.child('ownerId').val() === $ownerId");
    expect(rowRule['.validate']).toContain("newData.child('currentVersionId').isString()");
    expect(rowRule['.validate']).toContain("newData.child('archivedAt').isString()");
    [
      'passageBody',
      'bodyText',
      'questionText',
      'reviewPayload',
      'document',
      'answerKey',
      'answerKeys',
      'scoringRule',
      'hiddenProvenance',
      'importEvidence',
    ].forEach((field) => {
      expect(asText).toContain(`!newData.child('${field}').exists()`);
    });
  });

  it('does not require empty test-type children on broad material index buckets', () => {
    const materialCatalog = databaseRules.rules.material_catalog as Record<string, unknown>;
    const indexes = materialCatalog.material_indexes as Record<string, unknown>;
    const ownerRule = ((indexes.by_owner as Record<string, unknown>).$ownerId as Record<string, unknown>)
      .$materialId as Record<string, string>;
    const visibilityRule = ((indexes.by_visibility as Record<string, unknown>).$visibility as Record<string, unknown>)
      .$materialId as Record<string, string>;
    const kindRule = ((indexes.by_material_kind as Record<string, unknown>).$materialKind as Record<string, unknown>)
      .$materialId as Record<string, string>;
    const sourceRule = ((indexes.by_source_full_test as Record<string, unknown>).$sourceFullTestId as Record<string, unknown>)
      .$materialId as Record<string, string>;
    const testTypeRule = ((indexes.by_test_type as Record<string, unknown>).$testTypeId as Record<string, unknown>)
      .$materialId as Record<string, string>;

    [
      ownerRule,
      visibilityRule,
      kindRule,
    ].forEach((rule) => {
      expect(rule['.validate']).toContain(
        "newData.hasChildren(['materialId', 'ownerId', 'title', 'visibility', 'materialKind', 'updatedAt'])",
      );
      expect(rule['.validate']).not.toContain(
        "testTypeIds', 'testTypeMembership'",
      );
    });
    expect(sourceRule['.validate']).toContain(
      "newData.hasChildren(['materialId', 'ownerId', 'title', 'visibility', 'materialKind', 'sourceFullTestId', 'updatedAt'])",
    );
    expect(sourceRule['.validate']).not.toContain(
      "testTypeIds', 'testTypeMembership'",
    );
    expect(testTypeRule['.validate']).toContain(
      "newData.hasChildren(['materialId', 'ownerId', 'title', 'visibility', 'materialKind', 'testTypeIds', 'testTypeMembership', 'updatedAt'])",
    );
    expect(testTypeRule['.validate']).toContain(
      "newData.child('testTypeMembership').child($testTypeId).val() === true",
    );
  });
});

describeEmulator('Material Catalog Firebase rule emulator behavior', () => {
  beforeEach(async () => {
    if (!testEnv) {
      testEnv = await initializeTestEnvironment({
        projectId: PROJECT_ID,
        database: { rules: DATABASE_RULES },
      });
    }

    await testEnv.clearDatabase();
    await seedMaterialCatalogUsers();
  });

  afterAll(async () => {
    if (testEnv) {
      await testEnv.cleanup();
    }
  });

  it('gates material index rows by owner, visibility, and student role', async () => {
    const {
      admin,
      otherTeacher,
      student,
      teacher,
      unauthenticated,
    } = makeMaterialCatalogRuleContexts();

    await assertSucceeds(
      teacher.database().ref('material_catalog/material_indexes/by_owner/teacher-1/material-1').set(
        materialSummary('material-1'),
      ),
    );
    await assertSucceeds(teacher.database().ref('material_catalog/material_indexes/by_owner/teacher-1/material-1').once('value'));
    await assertSucceeds(admin.database().ref('material_catalog/material_indexes/by_owner/teacher-1/material-1').once('value'));
    await assertFails(otherTeacher.database().ref('material_catalog/material_indexes/by_owner/teacher-1/material-1').once('value'));
    await assertFails(student.database().ref('material_catalog/material_indexes/by_owner/teacher-1/material-1').once('value'));
    await assertFails(unauthenticated.database().ref('material_catalog/material_indexes/by_owner/teacher-1/material-1').once('value'));

    await assertSucceeds(teacher.database().ref('material_catalog/material_indexes/by_visibility/public/material-public').once('value'));
    await assertFails(student.database().ref('material_catalog/material_indexes/by_visibility/public/material-public').once('value'));
  });

  it('rejects hidden/scoring fields in material summary indexes', async () => {
    const { teacher } = makeMaterialCatalogRuleContexts();

    await assertFails(
      teacher.database().ref('material_catalog/material_indexes/by_owner/teacher-1/material-unsafe').set({
        ...materialSummary('material-unsafe'),
        answerKey: { q1: 'A' },
      }),
    );
    await assertFails(
      teacher.database().ref('material_catalog/material_indexes/by_visibility/private/material-unsafe').set({
        ...materialSummary('material-unsafe'),
        hiddenProvenance: { source: 'draft-1' },
      }),
    );
  });

  it('enforces compound summary ownership, public reads, and path membership', async () => {
    const { admin, otherTeacher, student, teacher, unauthenticated } = makeMaterialCatalogRuleContexts();
    const root = 'material_catalog/material_summary_indexes/v1';
    const scopes = [
      ['by_owner_family/teacher-1/assessment', false],
      ['by_visibility_family/public/assessment', true],
      ['by_owner_family_type/teacher-1/assessment/ielts', false],
      ['by_visibility_family_type/public/assessment/ielts', true],
    ] as const;

    for (const [scope, isPublic] of scopes) {
      const path = `${root}/${scope}/material-1`;
      const row = universalMaterialSummary('material-1', { visibility: isPublic ? 'public' : 'private' });
      await assertSucceeds(teacher.database().ref(path).set(row));
      await assertSucceeds(teacher.database().ref(`${root}/${scope}`).orderByChild('updatedAt').limitToLast(1).once('value'));
      await assertSucceeds(admin.database().ref(path).once('value'));
      await assertFails(unauthenticated.database().ref(path).once('value'));
      if (!isPublic) {
        await assertFails(otherTeacher.database().ref(path).once('value'));
        await assertFails(student.database().ref(path).once('value'));
      }
      await assertFails(otherTeacher.database().ref(path).set(row));
      await assertFails(teacher.database().ref(`${root}/${scope}/wrong-key`).set(row));
      await assertFails(teacher.database().ref(`${root}/${scope}/unsafe`).set({
        ...universalMaterialSummary('unsafe', { visibility: isPublic ? 'public' : 'private' }),
        answerKey: { q1: 'A' },
      }));
      await assertSucceeds(teacher.database().ref(path).remove());
    }

    await assertFails(teacher.database().ref(`${root}/by_owner_family/teacher-1/book/wrong-family`).set(
      universalMaterialSummary('wrong-family'),
    ));
    await assertFails(teacher.database().ref(`${root}/by_owner_family_type/teacher-1/assessment/toefl/wrong-type`).set(
      universalMaterialSummary('wrong-type'),
    ));
    const safePath = `${root}/by_owner_family/teacher-1/book/book-safe`;
    const safeBook = universalMaterialSummary('book-safe', {
      producerId: 'material-book', materialKind: 'book', surfaceFamily: 'book',
      bookMode: 'pdf', bookStatus: 'ready', bookVisibility: 'private',
      authors: ['Author'], subtitle: 'Subtitle', publisher: 'Publisher',
      series: 'Series', coverUrl: 'https://example.com/cover.png',
      brokenRefReasons: ['Missing passage'], gradeLevel: 12, examType: 'THPT',
    });
    await assertSucceeds(teacher.database().ref(safePath).set(safeBook));
    await assertFails(teacher.database().ref(safePath).set({ ...safeBook, bookMode: 'activities' }));
    await assertFails(teacher.database().ref(safePath).set({ ...safeBook, bookVisibility: 'unknown' }));
    await assertFails(teacher.database().ref(safePath).set({ ...safeBook, gradeLevel: -1 }));
    await assertFails(teacher.database().ref(safePath).set({ ...safeBook, answerKey: { q1: 'A' } }));
  });

  it('enforces universal summary owner/public reads and rejects unsafe rows', async () => {
    const {
      admin,
      otherTeacher,
      student,
      teacher,
      unauthenticated,
    } = makeMaterialCatalogRuleContexts();
    const ownerPath =
      'material_catalog/material_summary_indexes/v1/by_owner/teacher-1/material-1';
    const publicPath =
      'material_catalog/material_summary_indexes/v1/by_visibility/public/material-public';
    const byIdPrivatePath =
      'material_catalog/material_summary_indexes/v1/by_id/material-by-id-private';
    const byIdPublicPath =
      'material_catalog/material_summary_indexes/v1/by_id/material-by-id-public';
    const byIdArchivedPath =
      'material_catalog/material_summary_indexes/v1/by_id/material-by-id-archived';
    const byIdRemovedPath =
      'material_catalog/material_summary_indexes/v1/by_id/material-by-id-removed';
    const privateInPublicPath =
      'material_catalog/material_summary_indexes/v1/by_visibility/public/material-private-in-public';
    const kindPrivatePath =
      'material_catalog/material_summary_indexes/v1/by_material_kind/full-test/material-kind-private';
    const testTypePrivatePath =
      'material_catalog/material_summary_indexes/v1/by_test_type/ielts/material-test-type-private';

    await assertSucceeds(
      teacher.database().ref(ownerPath).set(
        universalMaterialSummary('material-1'),
      ),
    );
    await assertSucceeds(teacher.database().ref(ownerPath).once('value'));
    await assertSucceeds(admin.database().ref(ownerPath).once('value'));
    await assertFails(otherTeacher.database().ref(ownerPath).once('value'));
    await assertFails(student.database().ref(ownerPath).once('value'));
    await assertFails(unauthenticated.database().ref(ownerPath).once('value'));

    await assertSucceeds(
      teacher.database().ref(publicPath).set(
        universalMaterialSummary('material-public', {
          visibility: 'public',
        }),
      ),
    );
    await assertSucceeds(otherTeacher.database().ref(publicPath).once('value'));
    await assertSucceeds(student.database().ref(publicPath).once('value'));
    await assertFails(unauthenticated.database().ref(publicPath).once('value'));
    await assertFails(student.database().ref(
      'material_catalog/material_summary_indexes/v1/by_visibility/private',
    ).once('value'));
    await assertFails(
      teacher.database().ref(privateInPublicPath).set(
        universalMaterialSummary('material-private-in-public'),
      ),
    );

    await assertSucceeds(
      teacher.database().ref(byIdPrivatePath).set(
        universalMaterialSummary('material-by-id-private'),
      ),
    );
    await assertSucceeds(teacher.database().ref(byIdPrivatePath).once('value'));
    await assertFails(otherTeacher.database().ref(byIdPrivatePath).once('value'));
    await assertFails(student.database().ref(byIdPrivatePath).once('value'));

    await assertSucceeds(
      teacher.database().ref(byIdPublicPath).set(
        universalMaterialSummary('material-by-id-public', {
          visibility: 'public',
        }),
      ),
    );
    await assertSucceeds(otherTeacher.database().ref(byIdPublicPath).once('value'));
    await assertFails(student.database().ref(byIdPublicPath).once('value'));

    await assertSucceeds(
      admin.database().ref(byIdArchivedPath).set(
        universalMaterialSummary('material-by-id-archived', {
          lifecycleState: 'archived',
        }),
      ),
    );
    await assertFails(teacher.database().ref(byIdArchivedPath).once('value'));
    await assertSucceeds(admin.database().ref(byIdArchivedPath).once('value'));

    await assertSucceeds(
      teacher.database().ref(byIdRemovedPath).set(
        universalMaterialSummary('material-by-id-removed', {
          lifecycleState: 'removed',
        }),
      ),
    );
    await assertFails(teacher.database().ref(byIdRemovedPath).once('value'));
    await assertSucceeds(admin.database().ref(byIdRemovedPath).once('value'));

    await assertSucceeds(
      teacher.database().ref(kindPrivatePath).set(
        universalMaterialSummary('material-kind-private'),
      ),
    );
    await assertSucceeds(admin.database().ref(kindPrivatePath).once('value'));
    await assertFails(teacher.database().ref(kindPrivatePath).once('value'));
    await assertFails(otherTeacher.database().ref(kindPrivatePath).once('value'));
    await assertFails(student.database().ref(kindPrivatePath).once('value'));

    await assertSucceeds(
      teacher.database().ref(testTypePrivatePath).set(
        universalMaterialSummary('material-test-type-private'),
      ),
    );
    await assertSucceeds(admin.database().ref(testTypePrivatePath).once('value'));
    await assertFails(teacher.database().ref(testTypePrivatePath).once('value'));
    await assertFails(otherTeacher.database().ref(testTypePrivatePath).once('value'));
    await assertFails(student.database().ref(testTypePrivatePath).once('value'));

    await assertFails(
      teacher.database().ref(
        'material_catalog/material_summary_indexes/v1/by_owner/teacher-1/unsafe',
      ).set(universalMaterialSummary('unsafe', {
        questions: [{ answer: 'A' }],
      })),
    );
    await assertFails(
      teacher.database().ref(
        'material_catalog/material_summary_indexes/v1/by_owner/teacher-1/review-payload',
      ).set(universalMaterialSummary('review-payload', {
        reviewPayload: { private: true },
      })),
    );
    await assertFails(
      teacher.database().ref(
        'material_catalog/material_summary_indexes/v1/by_owner/teacher-1/unknown-extra',
      ).set(universalMaterialSummary('unknown-extra', {
        content: 'private source text',
      })),
    );
    await assertFails(
      teacher.database().ref(
        'material_catalog/material_summary_indexes/v1/by_visibility/public/unknown-public-extra',
      ).set(universalMaterialSummary('unknown-public-extra', {
        visibility: 'public',
        content: 'private source text',
      })),
    );
    await assertFails(
      teacher.database().ref(
        'material_catalog/material_summary_indexes/v1/by_owner/teacher-1/bad-description',
      ).set(universalMaterialSummary('bad-description', {
        description: { text: 'not allowed' },
      })),
    );
    await assertFails(
      teacher.database().ref(
        'material_catalog/material_summary_indexes/v1/by_owner/teacher-1/negative-count',
      ).set(universalMaterialSummary('negative-count', {
        questionCount: -1,
      })),
    );
    await assertFails(
      teacher.database().ref(
        'material_catalog/material_summary_indexes/v1/by_test_type/toeic/material-1',
      ).set(universalMaterialSummary('material-1')),
    );
  });

  it('prevents teachers from publishing Book summaries without admin moderation', async () => {
    const { admin, teacher } = makeMaterialCatalogRuleContexts();
    const publicBookPaths = [
      'material_catalog/material_summary_indexes/v1/by_id/book-public',
      'material_catalog/material_summary_indexes/v1/by_owner/teacher-1/book-public',
      'material_catalog/material_summary_indexes/v1/by_visibility/public/book-public',
      'material_catalog/material_summary_indexes/v1/by_material_kind/book/book-public',
      'material_catalog/material_summary_indexes/v1/by_test_type/ielts/book-public',
      'material_catalog/material_summary_indexes/v1/by_owner_family/teacher-1/book/book-public',
      'material_catalog/material_summary_indexes/v1/by_visibility_family/public/book/book-public',
      'material_catalog/material_summary_indexes/v1/by_owner_family_type/teacher-1/book/ielts/book-public',
      'material_catalog/material_summary_indexes/v1/by_visibility_family_type/public/book/ielts/book-public',
    ];
    const publicBookSummary = universalMaterialSummary('book-public', {
      producerId: 'material-book',
      materialKind: 'book',
      surfaceFamily: 'book',
      visibility: 'public',
      tags: ['book'],
    });
    const privateBookSummary = {
      ...publicBookSummary,
      visibility: 'private',
    };

    for (const path of publicBookPaths) {
      await assertFails(teacher.database().ref(path).set(publicBookSummary));
      await assertFails(teacher.database().ref(path).set({ ...publicBookSummary, producerId: 'generic-test' }));
      await assertSucceeds(admin.database().ref(path).set(publicBookSummary));
      await assertFails(teacher.database().ref(path).set(privateBookSummary));
      await assertFails(teacher.database().ref(path).remove());
      await assertSucceeds(admin.database().ref(path).remove());
    }
  });

  it('allows only owners/super admins to write Books and keeps published public state admin-only', async () => {
    const {
      admin,
      otherTeacher,
      teacher,
    } = makeMaterialCatalogRuleContexts();

    await assertSucceeds(teacher.database().ref('material_catalog/books/book-2').set(bookMetadata()));
    await assertFails(otherTeacher.database().ref('material_catalog/books/book-3').set(bookMetadata({ bookId: 'book-3' })));
    await assertFails(
      teacher.database().ref('material_catalog/books/book-4').set(bookMetadata({
        bookId: 'book-4',
        visibility: 'public-library-published',
        status: 'ready',
      })),
    );
    await assertSucceeds(
      admin.database().ref('material_catalog/books/book-4').set(bookMetadata({
        bookId: 'book-4',
        visibility: 'public-library-published',
        status: 'ready',
      })),
    );
  });

  it('allows the owner to create an unactivated PDF Book with a 0/0 baseline', async () => {
    const { teacher, otherTeacher } = makeMaterialCatalogRuleContexts();
    const path = 'material_catalog/books/book-pdf-new';
    const draft = bookMetadata({
      bookId: 'book-pdf-new', bookMode: 'pdf', bookRevision: 0, sourceSetRevision: 0,
    });
    await assertSucceeds(teacher.database().ref(path).set(draft));
    await assertFails(otherTeacher.database().ref(path).set(draft));
    expect((await teacher.database().ref(path).once('value')).val()).toEqual(draft);
    await assertFails(teacher.database().ref('material_catalog/books/book-pdf-mixed').set({
      ...draft, bookId: 'book-pdf-mixed', sourceSetRevision: 1,
    }));
    await assertFails(teacher.database().ref('material_catalog/books/book-pdf-seeded').set({
      ...draft, bookId: 'book-pdf-seeded', sourceSet: { sourceStrategy: 'full_pdf',
        sources: [{ sourceKey: 'full', sourceVersionId: 'source-1', sourceOrder: 1 }] },
    }));
    await assertFails(teacher.database().ref('material_catalog/books/book-pdf-receipt').set({
      ...draft, bookId: 'book-pdf-receipt', setupActivations: [{ operationId: 'activation-1' }],
    }));
    await assertFails(teacher.database().ref(path).update({ bookRevision: -1 }));
  });

  it('gates Book nodes and denies hidden fields inside node payloads', async () => {
    const {
      admin,
      otherTeacher,
      teacher,
    } = makeMaterialCatalogRuleContexts();

    await assertSucceeds(teacher.database().ref('material_catalog/book_nodes/book-1/node-1').set(bookNode()));
    await assertSucceeds(admin.database().ref('material_catalog/book_nodes/book-1/node-2').set(bookNode({ nodeId: 'node-2' })));
    await assertFails(otherTeacher.database().ref('material_catalog/book_nodes/book-1/node-3').set(bookNode({ nodeId: 'node-3' })));
    await assertFails(
      teacher.database().ref('material_catalog/book_nodes/book-1/node-unsafe').set(
        bookNode({
          nodeId: 'node-unsafe',
          hiddenProvenance: { source: 'private-draft' },
        }),
      ),
    );
  });

  it('lets Materials Book owners save pinned LisV2 refs through the tree write', async () => {
    const { teacher, otherTeacher } = makeMaterialCatalogRuleContexts();
    const testId = 'listening-test';
    const versionId = 'listening-v1';
    const partId = 'listening-test_part_part-3';
    const partVersionId = 'listening-test_part_part-3_v1';
    const nodePath = 'material_catalog/book_nodes/book-1/node-1';
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.database().ref().update({
        'material_catalog/books/book-1': bookMetadata({ bookId: 'book-1', bookMode: 'materials' }),
        'material_catalog/books/book-pdf': bookMetadata({ bookId: 'book-pdf', bookMode: 'pdf' }),
        [`listening_v2/material_metadata/${testId}`]: {
          testId, engine: 'listening-v2', ownerId: 'teacher-1', state: 'published', visibility: 'private',
          materialKind: 'listening-v2-full-test',
        },
        [`listening_v2/versions/${versionId}`]: { versionId, testId, ownerId: 'teacher-1' },
        [`listening_v2/projections/student_safe/${versionId}`]: { engine: 'listening-v2' },
        [`listening_v2/material_metadata/${partId}`]: {
          testId: partId, engine: 'listening-v2', ownerId: 'teacher-1', state: 'published',
          visibility: 'private', materialKind: 'listening-v2-part', latestVersionId: partVersionId,
        },
        [`listening_v2/versions/${partVersionId}`]: {
          versionId: partVersionId, testId: partId, ownerId: 'teacher-1', materialKind: 'listening-v2-part',
        },
        [`listening_v2/projections/student_safe/${partVersionId}`]: { engine: 'listening-v2', testId: partId, versionId: partVersionId },
      });
    });
    const ref = {
      refId: 'listening-ref',
      materialId: testId,
      materialKind: 'listening-v2-full-test',
      snapshotVersionId: versionId,
      titleSnapshot: 'Listening test',
      testTypeIdsSnapshot: ['ielts'],
      visibilitySnapshot: 'private',
      availability: 'available',
      updateState: 'current',
      order: 1,
      addedAt: '2026-06-04T00:00:00.000Z',
      addedBy: 'teacher-1',
    };
    const payload = bookNode({ materialRefs: [ref] });

    await assertSucceeds(teacher.database().ref().update({ [nodePath]: payload }));
    await assertFails(otherTeacher.database().ref().update({ [nodePath]: payload }));
    for (const invalidRef of [
      { ...ref, snapshotVersionId: 'missing-version' },
      { ...ref, materialId: 'different-test' },
      { ...ref, materialKind: 'interactive-activity' },
      { ...ref, materialKind: 'listening-v2-part' },
      { ...ref, testTypeIdsSnapshot: [{ answerKey: 'A' }] },
    ]) {
      await assertFails(teacher.database().ref().update({
        [nodePath]: bookNode({ materialRefs: [invalidRef] }),
      }));
    }
    await assertFails(teacher.database().ref().update({
      'material_catalog/book_nodes/book-pdf/node-1': { ...payload, bookId: 'book-pdf' },
    }));
    expect((await teacher.database().ref(nodePath).once('value')).val()).toMatchObject(payload);
    await assertSucceeds(teacher.database().ref().update({
      [nodePath]: bookNode({ materialRefs: [{ ...ref, materialKind: 'listening-part' }] }),
    }));
    const partRef = { ...ref, materialId: partId, materialKind: 'listening-v2-part', snapshotVersionId: partVersionId };
    await assertSucceeds(teacher.database().ref().update({ [nodePath]: bookNode({ materialRefs: [partRef] }) }));
    await assertFails(teacher.database().ref().update({
      [nodePath]: bookNode({ materialRefs: [{ ...partRef, snapshotVersionId: versionId }] }),
    }));
    await assertSucceeds(teacher.database().ref().update({
      [nodePath]: bookNode({ materialRefs: [] }),
    }));

    // Foreign Book cannot attach a historical private Part v1 after v2 becomes public,
    // but can attach the active public latest v2 and preserve that pinned ref across later updates.
    const foreignPartId = 'foreign-full_part_part-1';
    const foreignV1 = `${foreignPartId}_v1`;
    const foreignV2 = `${foreignPartId}_v2`;
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.database().ref().update({
        [`listening_v2/material_metadata/${foreignPartId}`]: {
          engine: 'listening-v2', materialKind: 'listening-v2-part', testId: foreignPartId,
          ownerId: 'teacher-2', state: 'published', visibility: 'public',
          latestVersionId: foreignV2, latestVersionNumber: 2,
        },
        [LISTENING_V2_PATHS.version(foreignV1)]: {
          testId: foreignPartId, ownerId: 'teacher-2', materialKind: 'listening-v2-part', versionId: foreignV1,
        },
        [LISTENING_V2_PATHS.studentProjection(foreignV1)]: {
          testId: foreignPartId, versionId: foreignV1, engine: 'listening-v2',
        },
        [LISTENING_V2_PATHS.version(foreignV2)]: {
          testId: foreignPartId, ownerId: 'teacher-2', materialKind: 'listening-v2-part', versionId: foreignV2,
        },
        [LISTENING_V2_PATHS.studentProjection(foreignV2)]: {
          testId: foreignPartId, versionId: foreignV2, engine: 'listening-v2',
        },
      });
    });
    const foreignPartRefV1 = { ...ref, refId: 'ref-foreign', materialId: foreignPartId, materialKind: 'listening-v2-part', snapshotVersionId: foreignV1 };
    const foreignPartRefV2 = { ...foreignPartRefV1, snapshotVersionId: foreignV2, order: 2 };
    await assertFails(teacher.database().ref().update({ [nodePath]: bookNode({ materialRefs: [foreignPartRefV1] }) }));
    await assertSucceeds(teacher.database().ref().update({ [nodePath]: bookNode({ materialRefs: [partRef, foreignPartRefV2] }) }));
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.database().ref(`listening_v2/material_metadata/${foreignPartId}/state`).set('archived');
      await context.database().ref(`listening_v2/material_metadata/${foreignPartId}/visibility`).set('private');
    });
    // Existing authorized foreign pin stays saveable after archive across reorder and earlier-ref deletion (index shifts),
    // while injecting an unpinned historical v1 remains denied.
    await assertSucceeds(teacher.database().ref().update({
      [nodePath]: bookNode({ materialRefs: [{ ...foreignPartRefV2, order: 1 }, { ...partRef, order: 2 }] }),
    }));
    await assertSucceeds(teacher.database().ref().update({
      [nodePath]: bookNode({ materialRefs: [{ ...partRef, order: 1 }, { ...foreignPartRefV2, order: 2 }] }),
    }));
    await assertSucceeds(teacher.database().ref().update({
      [nodePath]: bookNode({ materialRefs: [{ ...foreignPartRefV2, order: 1, titleSnapshot: 'Shifted Pin' }] }),
    }));
    await assertFails(teacher.database().ref().update({
      [nodePath]: bookNode({ materialRefs: [foreignPartRefV1] }),
    }));
  });

  it('reads only the current public Listening Part projection and binds private Course placements to the Part owner', async () => {
    const { teacher, otherTeacher, student } = makeMaterialCatalogRuleContexts();
    const testId = 'listening-test_part_part-3';
    const versionId = `${testId}_v1`;
    const older = `${testId}_v0`;
    const ownerId = 'teacher-1';
    const materialKind = 'listening-v2-part';
    const version = { testId, ownerId, materialKind, versionId };
    const metadataPath = `listening_v2/material_metadata/${testId}`;
    const projectionPath = LISTENING_V2_PATHS.studentProjection(versionId);
    const placement = { courseId: 'course-1', moduleId: 'module-1', materialId: testId, materialKind,
      snapshotVersionId: versionId, titleSnapshot: 'Part 3', isCopy: false };
    const path = 'course_materials/listening-part-placement';
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.database().ref().update({
        'courses/course-1': { ownerId }, 'course_modules/module-1': { courseId: 'course-1' },
        [metadataPath]: { ...version, latestVersionId: versionId, state: 'published', visibility: 'private' },
        [LISTENING_V2_PATHS.version(versionId)]: version,
        [LISTENING_V2_PATHS.version(older)]: { ...version, versionId: older },
        [projectionPath]: { testId, versionId, engine: 'listening-v2' },
        [LISTENING_V2_PATHS.studentProjection(older)]: { testId, versionId: older, engine: 'listening-v2' },
      });
    });
    await assertSucceeds(teacher.database().ref(path).set(placement));
    await assertFails(otherTeacher.database().ref(path).set(placement));
    await assertFails(teacher.database().ref(path).set({ ...placement, snapshotVersionId: 'missing' }));
    await assertFails(student.database().ref(projectionPath).once('value'));
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.database().ref(`${metadataPath}/visibility`).set('public');
    });
    await assertSucceeds(student.database().ref(projectionPath).once('value'));
    await assertFails(student.database().ref(LISTENING_V2_PATHS.studentProjection(older)).once('value'));
    await assertFails(student.database().ref(LISTENING_V2_PATHS.version(versionId)).once('value'));
    // Archiving a Part blocks creating a NEW Course placement while keeping existing pinned placements updatable.
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.database().ref(`${metadataPath}/state`).set('archived');
      await context.database().ref(`${metadataPath}/visibility`).set('private');
    });
    await assertFails(teacher.database().ref('course_materials/new-after-archive').set(placement));
    await assertSucceeds(teacher.database().ref(path).set({ ...placement, titleSnapshot: 'Part 3 (Pinned)' }));
  });

  it('commits Listening Parts and the full test under concurrent publish and draft revision checks', async () => {
    const { teacher, otherTeacher, student } = makeMaterialCatalogRuleContexts();
    const db = teacher.database();
    const adapter: ListeningV2RtdbAdapter = {
      read: async <T,>(path: string) => {
        try {
          return (await db.ref(path).once('value')).val() as T | null;
        } catch (error) {
          throw new Error(`Rules rejected the read at ${path}`, { cause: error });
        }
      },
      queryByChildEqual: async <T,>(path: string, child: string, value: string | boolean) =>
        (await db.ref(path).orderByChild(child).equalTo(value).once('value')).val() as Record<string, T> | null,
      write: async (path, value) => { await db.ref(path).set(value); },
      patch: async (changes) => { await db.ref().update(changes); },
      runTransaction: async <T,>(path: string, updater: (current: T | null) => T | undefined) => {
        const result = await db.ref(path).transaction(updater);
        return { committed: result.committed, snapshot: result.snapshot.val() as T | null };
      },
    };
    const testId = 'listening-concurrent';
    const ownerId = 'teacher-1';
    const document = createCanonical40QuestionListeningV2Document();
    const draft = await createListeningV2Draft({ testId, ownerId, document, adapter });
    const request = { testId, ownerId, expectedRevision: draft.revision, visibility: 'public', adapter } as const;
    const [first, concurrent] = await Promise.all([
      publishListeningV2Draft(request),
      publishListeningV2Draft(request),
    ]);
    expect(first.version.versionId).toBe(concurrent.version.versionId);
    expect(first.version.partRefs).toHaveLength(4);
    const part = first.version.partRefs![0]!;
    const partSummaryPath = getMaterialSummaryRecordPath(part.partMaterialId);
    const previousPartSummary = await adapter.read(partSummaryPath);
    expect(previousPartSummary).toMatchObject({ visibility: 'private', questionCount: 10 });
    const projectionPath = LISTENING_V2_PATHS.studentProjection(part.versionId);
    await assertFails(otherTeacher.database().ref(partSummaryPath).once('value'));
    await assertFails(otherTeacher.database().ref(LISTENING_V2_PATHS.materialMetadata(`${testId}_part_missing`)).once('value'));
    await assertFails(student.database().ref(LISTENING_V2_PATHS.version(part.versionId)).once('value'));
    await assertSucceeds(db.ref(projectionPath).once('value'));
    await assertFails(otherTeacher.database().ref(projectionPath).once('value'));
    await assertFails(student.database().ref(projectionPath).once('value'));
    await assertFails(db.ref().update({ [`${projectionPath}/testId`]: testId }));
    await assertFails(db.ref().update({ [projectionPath]: null }));
    await assertSucceeds(student.database().ref(LISTENING_V2_PATHS.studentProjection(first.version.versionId)).once('value'));

    const current = (await getListeningV2Draft(testId, adapter))!;
    await assertFails(db.ref().update({ [LISTENING_V2_PATHS.draft(testId)]: current }));
    await assertFails(db.ref().update({ [LISTENING_V2_PATHS.draft(testId)]: null }));
    await assertFails(db.ref().update({ [LISTENING_V2_PATHS.version(part.versionId)]: null }));

    const edited = {
      ...document,
      title: 'Saved while publishing',
      parts: [
        { ...document.parts[2], partNumber: 1 },
        document.parts[1],
        { ...document.parts[0], partNumber: 3 },
        { ...document.parts[3], taskGroupIds: [] },
      ] as const,
    };
    const patch = adapter.patch.bind(adapter);
    const raceAdapter: ListeningV2RtdbAdapter = {
      ...adapter,
      patch: async (changes) => {
        await saveListeningV2Draft({ testId, ownerId, expectedRevision: current.revision, document: edited, adapter });
        await patch(changes);
      },
    };
    await expect(publishListeningV2Draft({ ...request, expectedRevision: current.revision, adapter: raceAdapter }))
      .rejects.toBeInstanceOf(ListeningV2RevisionConflictError);
    expect(await adapter.read(partSummaryPath)).toEqual(previousPartSummary);
    expect((await getListeningV2Draft(testId, adapter))?.document.title).toBe(edited.title);
    expect(await adapter.read(getMaterialSummaryRecordPath(testId))).toMatchObject({
      sourceSnapshotVersionId: first.version.versionId,
    });
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.database().ref(projectionPath).remove();
    });
    const republished = await publishListeningV2Draft({ ...request, expectedRevision: current.revision + 1 });
    expect(republished.version.partRefs![2]).toEqual({ ...part, slot: 3 });
    const removedPart = first.version.partRefs![3]!;
    expect(republished.version.partRefs).toHaveLength(3);
    expect(await adapter.read(getMaterialSummaryRecordPath(removedPart.partMaterialId))).toMatchObject({
      lifecycleState: 'active', sourceSnapshotVersionId: removedPart.versionId,
    });
    expect(await adapter.read(getMaterialSummaryRecordPath(removedPart.partMaterialId))).not.toHaveProperty('sourceOrderDisplay');
    expect(await adapter.read(LISTENING_V2_PATHS.materialMetadata(removedPart.partMaterialId))).not.toHaveProperty('sourceSlot');
    expect(await adapter.read(partSummaryPath)).toMatchObject({
      sourceOrderDisplay: 'Part 3', sourceSnapshotVersionId: part.versionId, hasStudentSafeProjection: true,
    });
    expect(await adapter.read(projectionPath)).toMatchObject({
      testId: part.partMaterialId, versionId: part.versionId,
    });
    expect(republished.version.versionNumber).toBe(2);

    // Newly published Parts start private; existing Parts can transition private <-> public by owner,
    // making them discoverable in public summary indexes and readable by students for Solo Practice.
    const publicPartIndexPath = `material_catalog/material_summary_indexes/v1/by_visibility_family/public/listening-part/${part.partMaterialId}`;
    await assertFails(otherTeacher.database().ref(`${LISTENING_V2_PATHS.materialMetadata(part.partMaterialId)}/visibility`).set('public'));
    await setListeningV2PartVisibility({
      partMaterialId: part.partMaterialId,
      ownerId,
      visibility: 'public',
      adapter,
    });
    expect((await student.database().ref(publicPartIndexPath).once('value')).val()).toMatchObject({
      materialId: part.partMaterialId,
      visibility: 'public',
      sourceSnapshotVersionId: part.versionId,
    });
    await assertSucceeds(student.database().ref(projectionPath).once('value'));
    await setListeningV2PartVisibility({
      partMaterialId: part.partMaterialId,
      ownerId,
      visibility: 'private',
      adapter,
    });
    expect((await student.database().ref(publicPartIndexPath).once('value')).val()).toBeNull();
    await assertFails(student.database().ref(projectionPath).once('value'));

    const versionId = 'independent-listening-part-version';
    const newProjectionPath = LISTENING_V2_PATHS.studentProjection(versionId);
    const metadataPath = LISTENING_V2_PATHS.materialMetadata(part.partMaterialId);
    const [originalVersion, originalProjection, originalMetadata] = await Promise.all([
      adapter.read<Record<string, unknown>>(LISTENING_V2_PATHS.version(part.versionId)),
      adapter.read<Record<string, unknown>>(projectionPath),
      adapter.read<Record<string, unknown>>(metadataPath),
    ]);
    const independentWrites = {
      [metadataPath]: { ...originalMetadata, latestVersionId: versionId, latestVersionNumber: 2 },
      [LISTENING_V2_PATHS.version(versionId)]: { ...originalVersion, versionId, versionNumber: 2 },
    };
    const directManagedVersionPath = LISTENING_V2_PATHS.version('managed-browser-version');
    const firstAudio = document.parts[0].audio!;
    for (const audio of [
      { ...firstAudio, assetId: 'managed' },
      { audioUrl: '', externalAudio: { assetId: 'managed', scope: 'section' } },
    ]) {
      await assertFails(db.ref().update({
        [directManagedVersionPath]: {
          ...originalVersion, versionId: 'managed-browser-version',
          document: { ...document, parts: [{ ...document.parts[0], audio }, ...document.parts.slice(1)] },
        },
      }));
    }
    const squatId = `${testId}_part_unclaimed`;
    const squatVersion = 'foreign-part-version';
    const foreignMetadata = { ...originalMetadata, ownerId: 'teacher-2', testId: squatId, latestVersionId: squatVersion, latestVersionNumber: 1 };
    await assertFails(otherTeacher.database().ref().update({
      [LISTENING_V2_PATHS.materialMetadata(squatId)]: foreignMetadata,
      [LISTENING_V2_PATHS.version(squatVersion)]: {
        ...originalVersion, ownerId: 'teacher-2', testId: squatId, versionId: squatVersion, versionNumber: 1,
      },
    }));
    await assertFails(otherTeacher.database().ref().update({
      [LISTENING_V2_PATHS.materialMetadata(squatId)]: { ...foreignMetadata, materialKind: 'listening-v2-full-test' },
    }));
    await assertFails(otherTeacher.database().ref().update({
      [LISTENING_V2_PATHS.version(squatVersion)]: {
        ...originalVersion, ownerId: 'teacher-2', testId: squatId, versionId: squatVersion,
        materialKind: 'listening-v2-full-test',
      },
    }));
    const reservedPartVersion = `${squatId}_revision_1`;
    await assertFails(otherTeacher.database().ref().update({
      [LISTENING_V2_PATHS.version(reservedPartVersion)]: {
        ...originalVersion, ownerId: 'teacher-2', testId: 'other-teacher-full-test',
        versionId: reservedPartVersion, materialKind: 'listening-v2-full-test',
      },
    }));
    await assertFails(db.ref().update({
      [LISTENING_V2_PATHS.materialMetadata(squatId)]: { ...foreignMetadata, ownerId, sourceFullTestId: 'another-test' },
      [LISTENING_V2_PATHS.version(squatVersion)]: {
        ...originalVersion, ownerId, testId: squatId, versionId: squatVersion, versionNumber: 1,
      },
    }));
    const indexPayload = { versionId, testId: part.partMaterialId, ownerId, versionNumber: 2, publishedAt: 100 };
    const indexPath = LISTENING_V2_PATHS.versionIndexEntry(part.partMaterialId, versionId);
    await assertFails(db.ref().update({ [indexPath]: indexPayload }));
    await assertFails(db.ref().update({ ...independentWrites, [indexPath]: { ...indexPayload, versionNumber: 3 } }));
    const newProjection = { ...originalProjection, versionId };
    for (const invalidIdentity of [
      { ...newProjection, testId },
      { ...newProjection, versionId: first.version.versionId },
      { ...newProjection, documentId: testId },
    ]) {
      await assertFails(db.ref().update({ ...independentWrites, [newProjectionPath]: invalidIdentity }));
    }
    const projectionParts = originalProjection?.parts as Array<Record<string, unknown>>;
    for (const audio of [{ assetId: 'browser-managed' }, { externalAudio: { assetId: 'browser-managed' } }]) {
      await assertFails(db.ref().update({
        ...independentWrites,
        [newProjectionPath]: { ...newProjection, parts: [{ ...projectionParts[0], audio }, ...projectionParts.slice(1)] },
      }));
    }
    await assertSucceeds(db.ref().update({ ...independentWrites, [newProjectionPath]: newProjection, [indexPath]: indexPayload }));
    await assertSucceeds(db.ref(newProjectionPath).once('value'));
    await assertFails(otherTeacher.database().ref(newProjectionPath).once('value'));
    // Editing the Part directly on top of a stale basePin must throw ListeningV2PartRevisionConflictError
    const currentPartSlot = republished.version.partRefs!.find((entry) => entry.partMaterialId === part.partMaterialId)!.slot;
    const staleEditDraft = await saveListeningV2Draft({
      testId,
      ownerId,
      expectedRevision: current.revision + 2,
      document: {
        ...republished.version.document,
        parts: republished.version.document.parts.map((p) => (p.partNumber === currentPartSlot ? { ...p, title: 'Stale Conflict Edit' } : p)),
      },
      adapter,
    });
    await expect(publishListeningV2Draft({ ...request, expectedRevision: staleEditDraft.revision }))
      .rejects.toBeInstanceOf(ListeningV2PartRevisionConflictError);
    expect(await adapter.read(LISTENING_V2_PATHS.version(republished.version.versionId)))
      .toMatchObject({ partRefs: republished.version.partRefs });

    // Milestone 3: standalone Part draft creation, standalone revision publish, resync rule, and independent Part archive
    const { draft: partDraft } = await openOrCreateListeningV2PartDraft({
      partMaterialId: removedPart.partMaterialId,
      ownerId,
      adapter,
    });
    expect(partDraft.publishedVersionId).toBe(removedPart.versionId);
    await assertFails(otherTeacher.database().ref(LISTENING_V2_PATHS.draft(removedPart.partMaterialId)).once('value'));
    const revisedPart = await saveListeningV2Draft({
      testId: removedPart.partMaterialId,
      ownerId,
      expectedRevision: partDraft.revision,
      document: {
        ...partDraft.document,
        title: 'Standalone Part v2',
        parts: [{ ...partDraft.document.parts[0], title: 'Standalone Part v2' }, partDraft.document.parts[1], partDraft.document.parts[2], partDraft.document.parts[3]],
      },
      adapter,
    });
    const standalonePub = await publishListeningV2Draft({
      testId: removedPart.partMaterialId,
      ownerId,
      expectedRevision: revisedPart.revision,
      adapter,
    });
    expect(standalonePub.version.versionNumber).toBe(2);
    // Simulate a full-test publish advancing Part to v3 while standalone draft still points at v2 -> resync succeeds under RTDB rules
    const v3Id = `${removedPart.partMaterialId}_revision_99`;
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.database().ref().update({
        [LISTENING_V2_PATHS.version(v3Id)]: { ...standalonePub.version, versionId: v3Id, versionNumber: 3 },
        [`${LISTENING_V2_PATHS.materialMetadata(removedPart.partMaterialId)}/latestVersionId`]: v3Id,
        [`${LISTENING_V2_PATHS.materialMetadata(removedPart.partMaterialId)}/latestVersionNumber`]: 3,
      });
    });
    const resyncedPart = await openOrCreateListeningV2PartDraft({
      partMaterialId: removedPart.partMaterialId,
      ownerId,
      adapter,
    });
    expect(resyncedPart.draft.publishedVersionId).toBe(v3Id);
    expect(resyncedPart.draft.publishedVersionNumber).toBe(3);
    await assertFails(otherTeacher.database().ref(`${LISTENING_V2_PATHS.materialMetadata(removedPart.partMaterialId)}/state`).set('archived'));
    await archiveListeningV2Part({ partMaterialId: removedPart.partMaterialId, ownerId, adapter });
    expect((await db.ref(`${LISTENING_V2_PATHS.materialMetadata(removedPart.partMaterialId)}/state`).once('value')).val()).toBe('archived');
    // Archived Part must never transition back to published under RTDB rules
    await assertFails(db.ref(`${LISTENING_V2_PATHS.materialMetadata(removedPart.partMaterialId)}/state`).set('published'));
    expect((await db.ref(`material_catalog/material_summary_indexes/v1/by_owner_family/${ownerId}/listening-part/${removedPart.partMaterialId}`).once('value')).val()).toBeNull();
  });

  it('commits a targeted trusted Listening publish despite unrelated writes and rejects a stale restore gate', async () => {
    const testId = 'targeted-listening-test';
    const ownerId = 'teacher-1';
    const assetId = 'external-audio-1';
    const r2Id = 'retained-r2';
    const bytes = new Uint8Array([1, 2, 3]);
    const durableKey = `assessment-assets/listening/${ownerId}/${r2Id}/recording.mp3`;
    const publicUrl = `https://assets.example/${durableKey}`;
    const base = createCanonical40QuestionListeningV2Document();
    const [part, second, ...remaining] = base.parts;
    const document = {
      ...base,
      parts: [
        { ...part, audio: { audioUrl: '', assetId, externalAudio: { assetId, scope: 'section' as const } } },
        { ...second, audio: { audioUrl: publicUrl, assetId: r2Id } },
        ...remaining,
      ] as const,
    };
    const draftPath = LISTENING_V2_PATHS.draft(testId);
    const revision = 1;
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.database().ref().update({
        [draftPath]: { testId, ownerId, revision, document, updatedAt: 1 },
        [LISTENING_V2_PATHS.materialMetadata(testId)]: { ownerId, state: 'draft' },
        [`media_assets/${r2Id}`]: {
          assetId: r2Id, canonicalAssetId: r2Id, ownerId, state: 'committed', uploadSessionId: 'upload-1',
          durableKey, publicUrl, tempKey: `temp/listening/${ownerId}/upload-1/${r2Id}-recording.mp3`,
          checksum: createHash('sha256').update(bytes).digest('hex'), checksumAlgorithm: 'sha256',
          contentType: 'audio/mpeg', sizeBytes: bytes.length, createdAt: 1, updatedAt: 1,
          references: { versions: { 'legacy-version': true } },
        },
      });
    });
    const read = vi.fn(async (path: string) => {
      expect(path).not.toBe('');
      let result: unknown;
      await testEnv.withSecurityRulesDisabled(async (context) => {
        result = (await context.database().ref(path).once('value')).val();
      });
      return result;
    });
    const allowed = testEnv.authenticatedContext(ownerId, { lp_op: 'publish', lp_id: testId, lp_rev: revision, lp_until: Date.now() + 120000 }).database();
    const resolveB2 = vi.fn(async () => ({
      assetId, ownerId, storageProvider: 'b2' as const, contentType: 'audio/mpeg', sizeBytes: 8,
      bucketId: 'bucket', connectionId: 'connection', objectKey: 'recording.mp3', providerVersionId: 'recording',
      health: 'healthy' as const,
    }));
    const commit = vi.fn(async (updates: Record<string, unknown>) => {
      expect(Object.hasOwn(updates, '')).toBe(false);
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context.database().ref('unrelated_worker_namespace').set({ updated: true });
        await context.database().ref('system_flags/restore_in_progress').set({ active: true });
      });
      await assertFails(allowed.ref().update(updates));
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context.database().ref('system_flags/restore_in_progress').remove();
        await context.database().ref(`media_assets/${r2Id}/replacement`).set({ assetId: 'new-r2' });
      });
      await assertFails(allowed.ref().update(updates));
      await testEnv.withSecurityRulesDisabled(async (context) => {
        await context.database().ref(`media_assets/${r2Id}/replacement`).remove();
      });
      await assertSucceeds(allowed.ref().update(updates));
      await assertFails(allowed.ref().update(updates));
    });
    const publish = createListeningV2PublishWorkerHandler({ read, commit, resolveB2 });
    expect(await publish({
      request: new Request('https://worker.example/api/listening-v2/publish', {
        method: 'POST', body: JSON.stringify({ testId, expectedRevision: revision }),
      }), uid: ownerId, now: Date.now(), env: { LISTENING_AUDIO_BUCKET: {
        get: async (key) => key === durableKey
          ? { size: bytes.length, httpMetadata: { contentType: 'audio/mpeg' }, arrayBuffer: async () => bytes.buffer }
          : null,
        put: async () => { throw new Error('Unexpected R2 write'); },
        delete: async () => { throw new Error('Unexpected R2 delete'); },
      } },
    })).toMatchObject({ status: 200 });
    expect(commit).toHaveBeenCalledOnce();
    expect(resolveB2).toHaveBeenCalledOnce();
    expect(await read('unrelated_worker_namespace')).toEqual({ updated: true });
    expect(await read(`media_assets/${assetId}/references/versions`)).toEqual({
      [`${testId}_revision_1`]: true, [`${testId}_part_part-1_revision_1`]: true,
    });
    expect(await read(`media_assets/${r2Id}/references/versions`)).toEqual({
      'legacy-version': true, [`${testId}_revision_1`]: true, [`${testId}_part_part-2_revision_1`]: true,
    });

    // Cross-owner partAssetPins rule: allow public active Part audio, deny private or archived foreign Part audio
    const foreignOwner = 'teacher-2';
    const foreignPartId = 'foreign-full_part_part-1';
    const foreignPinVer = `${foreignPartId}_revision_1`;
    const foreignR2Id = 'foreign-public-r2';
    const crossTestId = 'cross-owner-assembled';
    const crossVerId = `${crossTestId}_revision_1`;
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.database().ref().update({
        [LISTENING_V2_PATHS.materialMetadata(foreignPartId)]: {
          engine: 'listening-v2', materialKind: 'listening-v2-part', sourceFullTestId: 'foreign-full',
          testId: foreignPartId, ownerId: foreignOwner, title: 'Foreign Public Part', visibility: 'public',
          state: 'published', latestVersionId: foreignPinVer, latestVersionNumber: 1, updatedAt: 1,
        },
        [LISTENING_V2_PATHS.version(foreignPinVer)]: {
          versionId: foreignPinVer, versionNumber: 1, testId: foreignPartId, ownerId: foreignOwner,
          publishedAt: 1, materialKind: 'listening-v2-part', document: base,
        },
        [`media_assets/${foreignR2Id}`]: {
          assetId: foreignR2Id, canonicalAssetId: foreignR2Id, ownerId: foreignOwner, state: 'committed',
          uploadSessionId: 'u-f', durableKey: `assessment-assets/listening/${foreignOwner}/${foreignR2Id}/f.mp3`,
          publicUrl: 'https://assets.example/f.mp3', tempKey: 'temp/f.mp3',
          checksum: createHash('sha256').update(bytes).digest('hex'), checksumAlgorithm: 'sha256',
          contentType: 'audio/mpeg', sizeBytes: bytes.length, createdAt: 1, updatedAt: 1,
          references: { versions: { [foreignPinVer]: true } },
        },
        [LISTENING_V2_PATHS.draft(crossTestId)]: { testId: crossTestId, ownerId, revision: 1, document: base, updatedAt: 1 },
        [LISTENING_V2_PATHS.materialMetadata(crossTestId)]: {
          engine: 'listening-v2', materialKind: 'listening-v2-full-test', testId: crossTestId, ownerId,
          title: 'Cross', visibility: 'private', state: 'draft', updatedAt: 1,
        },
      });
    });
    const crossLp = testEnv.authenticatedContext(ownerId, { lp_op: 'publish', lp_id: crossTestId, lp_rev: 1, lp_until: Date.now() + 120000 }).database();
    const crossPatch = {
      [LISTENING_V2_PATHS.draft(crossTestId)]: {
        testId: crossTestId, ownerId, revision: 2, publishedVersionId: crossVerId, publishedVersionNumber: 1, document: base, updatedAt: 2,
      },
      [LISTENING_V2_PATHS.materialMetadata(crossTestId)]: {
        engine: 'listening-v2', materialKind: 'listening-v2-full-test', testId: crossTestId, ownerId,
        title: 'Cross', visibility: 'private', state: 'published', latestVersionId: crossVerId, latestVersionNumber: 1, updatedAt: 2,
      },
      [LISTENING_V2_PATHS.version(crossVerId)]: {
        versionId: crossVerId, versionNumber: 1, testId: crossTestId, ownerId, publishedAt: 2,
        publishedFromRevision: 1, materialKind: 'listening-v2-full-test',
        assetIds: { [foreignR2Id]: true },
        partAssetPins: { [foreignR2Id]: foreignPinVer },
        document: { ...base, parts: [{ ...base.parts[0], audio: { audioUrl: 'https://assets.example/f.mp3', assetId: foreignR2Id } }, ...base.parts.slice(1)] },
      },
      [`media_assets/${foreignR2Id}/references/versions/${crossVerId}`]: true,
    };
    // Private foreign Part -> denied
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.database().ref(`${LISTENING_V2_PATHS.materialMetadata(foreignPartId)}/visibility`).set('private');
    });
    await assertFails(crossLp.ref().update(crossPatch));
    // Archived foreign Part -> denied
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.database().ref(`${LISTENING_V2_PATHS.materialMetadata(foreignPartId)}/visibility`).set('public');
      await context.database().ref(`${LISTENING_V2_PATHS.materialMetadata(foreignPartId)}/state`).set('archived');
    });
    await assertFails(crossLp.ref().update(crossPatch));
    // Public active foreign Part at latestVersionId -> allowed
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.database().ref(`${LISTENING_V2_PATHS.materialMetadata(foreignPartId)}/state`).set('published');
    });
    // Making a newer v2 public must NOT expose historical private v1 to another teacher or allow pinning v1's asset
    const foreignV2 = `${foreignPartId}_revision_2`;
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.database().ref().update({
        [LISTENING_V2_PATHS.version(foreignV2)]: {
          versionId: foreignV2, versionNumber: 2, testId: foreignPartId, ownerId: foreignOwner,
          publishedAt: 2, materialKind: 'listening-v2-part', document: base,
        },
        [`${LISTENING_V2_PATHS.materialMetadata(foreignPartId)}/latestVersionId`]: foreignV2,
        [`${LISTENING_V2_PATHS.materialMetadata(foreignPartId)}/latestVersionNumber`]: 2,
      });
    });
    const otherTeacherDb = testEnv.authenticatedContext(ownerId).database();
    await assertFails(otherTeacherDb.ref(LISTENING_V2_PATHS.version(foreignPinVer)).once('value'));
    await assertSucceeds(otherTeacherDb.ref(LISTENING_V2_PATHS.version(foreignV2)).once('value'));
    await assertFails(crossLp.ref().update(crossPatch));
    // Restore latestVersionId to foreignPinVer -> cross-owner public pin succeeds
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await context.database().ref().update({
        [`${LISTENING_V2_PATHS.materialMetadata(foreignPartId)}/latestVersionId`]: foreignPinVer,
        [`${LISTENING_V2_PATHS.materialMetadata(foreignPartId)}/latestVersionNumber`]: 1,
      });
    });
    await assertSucceeds(crossLp.ref().update(crossPatch));
  });

  it('keeps public Book projections teacher-readable and super-admin writable only', async () => {
    const {
      admin,
      otherTeacher,
      student,
      teacher,
    } = makeMaterialCatalogRuleContexts();

    await assertSucceeds(teacher.database().ref('material_catalog/public_book_projections/book-public').once('value'));
    await assertSucceeds(otherTeacher.database().ref('material_catalog/public_book_projections/book-public').once('value'));
    await assertFails(student.database().ref('material_catalog/public_book_projections/book-public').once('value'));
    await assertFails(teacher.database().ref('material_catalog/public_book_projections/book-public-2').set(publicBookProjection('book-public-2')));
    await assertSucceeds(admin.database().ref('material_catalog/public_book_projections/book-public-2').set(publicBookProjection('book-public-2')));
    await assertFails(
      admin.database().ref('material_catalog/public_book_projections/book-public-unsafe').set(
        publicBookProjection('book-public-unsafe', {
          answerKey: { q1: 'A' },
        }),
      ),
    );
  });

  it('keeps Test Type config super-admin-only while preferences stay owner/super-admin scoped', async () => {
    const {
      admin,
      otherTeacher,
      teacher,
    } = makeMaterialCatalogRuleContexts();
    const testTypePayload = {
      testTypeId: 'ielts',
      canonicalKey: 'ielts',
      label: 'IELTS',
      shortLabel: 'IELTS',
      aliases: ['IELTS'],
      active: true,
      teacherSelectable: true,
      displayOrder: 1,
      readingSourceOrderLabel: 'Passage',
      readingSourceOrderLabelPlural: 'Passages',
      logoAlt: 'IELTS',
      allowedMaterialKinds: ['full-test', 'reading-passage', 'book'],
      createdAt: '2026-06-04T00:00:00.000Z',
      updatedAt: '2026-06-04T00:00:00.000Z',
      updatedBy: 'admin-1',
    };

    await assertFails(teacher.database().ref('material_catalog/test_types/ielts').set(testTypePayload));
    await assertSucceeds(admin.database().ref('material_catalog/test_types/ielts').set(testTypePayload));
    await assertSucceeds(
      teacher.database().ref('material_catalog/teacher_test_type_preferences/teacher-1').set({
        teacherId: 'teacher-1',
        pinnedTestTypeIds: ['ielts'],
        updatedAt: '2026-06-04T00:00:00.000Z',
        updatedBy: 'teacher-1',
      }),
    );
    await assertFails(
      otherTeacher.database().ref('material_catalog/teacher_test_type_preferences/teacher-1').set({
        teacherId: 'teacher-1',
        pinnedTestTypeIds: ['ielts'],
        updatedAt: '2026-06-04T00:00:00.000Z',
        updatedBy: 'teacher-2',
      }),
    );
  });
});
