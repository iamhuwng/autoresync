#!/usr/bin/env node
/**
 * Teacher Workspace Legacy-Residue Guardrail
 *
 * Prevents migrated Teacher Workspace pages and shared `teacher-ui` primitives from
 * regressing back to legacy chrome (`TeacherHeader`), glass cards, native browser
 * alert/confirm dialogs, CSS `zoom:`, or mojibake.
 *
 * Add every newly migrated Teacher page (and its CSS/sub-directory) to
 * `MIGRATED_TEACHER_TARGETS` as each overhaul slice lands.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MIGRATED_TEACHER_TARGETS = [
    'src/pages/TeacherHomePage.tsx',
    'src/pages/TeacherHomePage.css',
    'src/components/teacher-home',
    'src/pages/TeacherSchedulePage.tsx',
    'src/pages/TeacherSchedulePage.css',
    'src/components/teacher-schedule',
    'src/pages/TeacherLobbyPage.jsx',
    'src/pages/teacher-materials',
    'src/pages/TeacherStudentsPage.tsx',
    'src/pages/TeacherStudentsPage.css',
    'src/pages/teacher-students',
    'src/pages/TeacherGradingPage.tsx',
    'src/pages/TeacherGradingPage.css',
    'src/pages/teacher-grading',
    'src/components/thcs-grading/GradingTestCard.tsx',
    'src/pages/WritingGradingPage.tsx',
    'src/pages/WritingGradingPage.css',
    'src/components/writing-grading',
    'src/components/teacher-ui',
    'src/pages/TeacherStudentHistoryPage.tsx',
    'src/pages/TeacherClassesPage.tsx',
    'src/pages/TeacherClassDetailPage.tsx',
    'src/pages/teacher-classes',
    'src/components/course/LinkCourseModal.tsx',
    'src/components/course/ExtendCourseModal.tsx',
    'src/pages/TeacherStudentHistoryPage.css',
    'src/pages/teacher-student-history',
    'src/components/results/ResultFilters.tsx',
    'src/components/results/BandScoreProgress.tsx',
    'src/components/results/ProgressLineChart.tsx',
    'src/components/results/SkillRadarChart.tsx',
    'src/components/results/TeacherHistoryWidgets.css',
    'src/pages/ResultDetailPage.tsx',
    'src/components/results/LegacyResultDetailView.tsx',
    'src/components/results/LegacyResultDetailView.css',
    'src/components/profile/ProfilePage.tsx',
    'src/components/profile/TeacherProfileView.tsx',
    'src/components/profile/TeacherProfileView.css',
    'src/components/profile/teacher-profile',
    'src/pages/TeacherHomeworkListPage.tsx',
    'src/pages/TeacherHomeworkListPage.css',
    'src/pages/TeacherHomeworkDetailPage.tsx',
    'src/pages/TeacherHomeworkDetailPage.css',
    'src/pages/teacher-homework',
    'src/components/results/ResultDetailModal.tsx',
    'src/components/results/ResultDetailModal.css',
    'src/components/navigation/TeacherWorkspaceHeader.tsx',
    'src/components/navigation/TeacherWorkspaceHeader.css',
    'src/components/navigation/TeacherGlobalSearch.tsx',
    'src/components/navigation/TeacherQuickFinder.tsx',
    'src/components/navigation/TeacherSearchResults.tsx',
    'src/pages/TeacherSearchPage.tsx',
    'src/components/notifications',
    'src/components/modern/ToastNotification.tsx',
    'src/components/modern/ToastNotification.css',
    'src/pages/TeacherCoursesPage.tsx',
    'src/pages/TeacherCourseProfilePage.tsx',
    'src/pages/MaterialProfilePage.tsx',
    'src/pages/teacher-courses',
    'src/components/course',
    'src/components/PracticeSettingsModal.tsx',
    'src/components/session/ModuleSessionModal.tsx',
    'src/components/session/CreateSessionModal.tsx',
    'src/components/listening-v2/materials/ListeningPartCoursePicker.tsx',
    'src/pages/StudentHomeworkProfile.tsx',
    'src/pages/StudentHomeworkProfile.css',
    'src/components/listening-v2/materials/ListeningPartsPanel.tsx',
    'src/components/listening-v2/materials/ListeningPartModals.tsx',
    'src/pages/TeacherTestResultsPage.tsx',
    'src/pages/TeacherResultsDashboard.jsx',
    'src/components/results/ReMarkingModal.tsx',
    'src/components/results/QuestionAnalytics.tsx',
    'src/pages/TeacherResultsPage.css',
    'src/components/listening-v2/materials/ListeningPartsPanel.css',
    'src/components/writing-results/WritingTestResultsSection.tsx',
    'src/components/writing-results/WritingTeacherResultSurface.tsx',
    'src/components/writing-results/WritingResultDetailModal.tsx',
];

export const MIGRATED_ADMIN_TARGETS = [
    'src/context/AdminShellContext.tsx',
    'src/config/adminCapabilityRegistry.ts',
    'src/routes/AdminShellRoute.tsx',
    'src/routes/AdminShellRoute.css',
    'src/styles/admin-workspace.css',
    'src/components/admin/shell',
    'src/pages/AdminDashboardPage.tsx',
    'src/pages/AdminUserManagementPage.jsx',
    'src/pages/admin-people',
    'src/pages/AdminClassesPage.tsx',
    'src/pages/AdminCoursesPage.tsx',
    'src/pages/admin-academics',
    'src/pages/AdminMaterialsPage.tsx',
    'src/pages/admin-materials',
    'src/pages/AdminSessionsPage.tsx',
    'src/pages/AdminReportsPage.tsx',
    'src/pages/AdminReportsPage.css',
    'src/pages/AdminBackupPage.tsx',
    'src/pages/AdminBackupPage.css',
    'src/pages/AdminSettingsPage.tsx',
    'src/components/admin/InvitationsPanel.tsx',
    'src/components/admin/RequestsPanel.tsx',
    'src/components/admin/AdminCourseManagement.tsx',
    'src/components/admin/PublicBookReviewPanel.tsx',
    'src/components/admin/TestTypeAdminPanel.tsx',
    'src/components/admin/CourseTypesPanel.tsx',
    'src/components/admin/AdminTagManager.tsx',
    'src/components/admin/AiGatewayControlsPanel.tsx',
];

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.css']);
const TEST_FILE_PATTERN = /\.(test|spec)\.[jt]sx?$/;

/**
 * Explicit narrow grandfather budgets for Tier 1 (Refine) pages with pre-existing
 * test assertions on legacy browser dialogs. Count can only stay equal or decrease;
 * adding even 1 new violation fails CI.
 */
const GRANDFATHERED_RULE_BUDGETS = {};

const JS_COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*)/;

export const LEGACY_RESIDUE_RULES = [
    {
        id: 'no-legacy-teacher-header',
        label: 'Direct legacy TeacherHeader usage (use TeacherWorkspaceShell or a TeacherPageArchetype instead)',
        appliesTo: (relPath) => !relPath.endsWith('.css') && relPath !== 'src/components/teacher-ui/TeacherWorkspaceShell.tsx',
        pattern: /<TeacherHeader\b|import\s+\{[^}]*\bTeacherHeader\b[^}]*\}/,
    },
    {
        id: 'no-legacy-glass-card',
        label: 'Legacy Card variant="glass" (use warm matte --teacher-surface tokens instead)',
        appliesTo: (relPath) => !relPath.endsWith('.css'),
        pattern: /variant\s*=\s*["']glass["']/,
    },
    {
        id: 'no-browser-dialogs',
        label: 'Native window.alert/confirm/prompt (use TeacherConfirmDialog or shared toast instead)',
        appliesTo: (relPath) => !relPath.endsWith('.css'),
        pattern: /\b(?:window\.)?(?:alert|confirm|prompt)\s*\(/,
    },
    {
        id: 'no-css-zoom',
        label: 'CSS zoom property (use shared --teacher-* typography and density tokens instead)',
        appliesTo: (relPath) => relPath.endsWith('.css'),
        pattern: /(?:^|[;{\s])zoom\s*:/,
    },
    {
        id: 'no-mojibake',
        label: 'UTF-8 mojibake sequence (e.g. "Â·" or "Ã")',
        appliesTo: () => true,
        pattern: /\u00c2\u00b7|\u00c3[\u0080-\u00bf]/,
    },
];

function toPosixPath(value) {
    return value.split(path.sep).join('/');
}

function collectFilesFromTarget(repoRoot, targetRelPath) {
    const absoluteTarget = path.resolve(repoRoot, targetRelPath);
    if (!fs.existsSync(absoluteTarget)) {
        return [];
    }

    const stat = fs.statSync(absoluteTarget);
    if (stat.isFile()) {
        return [toPosixPath(path.relative(repoRoot, absoluteTarget))];
    }

    const collected = [];
    const stack = [absoluteTarget];
    while (stack.length > 0) {
        const current = stack.pop();
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
            const fullPath = path.join(current, entry.name);
            if (entry.isDirectory()) {
                stack.push(fullPath);
                continue;
            }
            const ext = path.extname(entry.name);
            if (!SOURCE_EXTENSIONS.has(ext) || TEST_FILE_PATTERN.test(entry.name)) {
                continue;
            }
            collected.push(toPosixPath(path.relative(repoRoot, fullPath)));
        }
    }
    return collected.sort();
}

export function scanSourceForLegacyResidue(relPath, content) {
    const normalizedPath = toPosixPath(relPath);
    const isCss = normalizedPath.endsWith('.css');
    const violations = [];
    const lines = content.split(/\r?\n/);

    for (const rule of LEGACY_RESIDUE_RULES) {
        if (!rule.appliesTo(normalizedPath)) continue;
        const ruleMatches = [];
        lines.forEach((line, index) => {
            if (!isCss && rule.id !== 'no-mojibake' && JS_COMMENT_LINE.test(line)) {
                return;
            }
            if (rule.pattern.test(line)) {
                ruleMatches.push({
                    file: normalizedPath,
                    line: index + 1,
                    ruleId: rule.id,
                    label: rule.label,
                    snippet: line.trim().slice(0, 120),
                });
            }
        });

        const allowedBudget = GRANDFATHERED_RULE_BUDGETS[normalizedPath]?.[rule.id] ?? 0;
        if (ruleMatches.length > allowedBudget) {
            violations.push(...ruleMatches.slice(allowedBudget));
        }
    }

    return violations;
}

export function runTeacherLegacyResidueCheck({
    repoRoot = process.cwd(),
    targets = [...MIGRATED_TEACHER_TARGETS, ...MIGRATED_ADMIN_TARGETS],
} = {}) {
    const files = Array.from(
        new Set(targets.flatMap((target) => collectFilesFromTarget(repoRoot, target)))
    ).sort();

    const violations = [];
    for (const relPath of files) {
        const content = fs.readFileSync(path.resolve(repoRoot, relPath), 'utf8');
        violations.push(...scanSourceForLegacyResidue(relPath, content));
    }

    return { files, violations };
}

const isCliEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCliEntry) {
    const { files, violations } = runTeacherLegacyResidueCheck();
    if (violations.length > 0) {
        console.error(`[teacher-legacy-residue] FAIL: ${violations.length} violation(s) found across ${files.length} migrated file(s):`);
        for (const item of violations) {
            console.error(`  - ${item.file}:${item.line} [${item.ruleId}] ${item.label}`);
            console.error(`      ${item.snippet}`);
        }
        process.exit(1);
    }
    console.log(`[teacher-legacy-residue] OK: ${files.length} migrated teacher/admin workspace file(s) clean.`);
}
