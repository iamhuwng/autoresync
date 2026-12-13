import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    runTeacherLegacyResidueCheck,
    scanSourceForLegacyResidue,
} from '../check-teacher-legacy-residue.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('check-teacher-legacy-residue', () => {
    it('flags direct TeacherHeader, glass cards, browser dialogs, CSS zoom, Mantine, and mojibake', () => {
        const tsxViolations = scanSourceForLegacyResidue(
            'src/pages/TeacherExamplePage.tsx',
            [
                "import { Button } from '@mantine/core';",
                "import { TeacherHeader } from '../components/navigation';",
                'export const Page = () => {',
                '  if (window.confirm("Sure?")) return <Card variant="glass">New \u00c2\u00b7 30d</Card>;',
                '  return <TeacherHeader pageTitle="Example" />;',
                '};',
            ].join('\n')
        );

        const ruleIds = new Set(tsxViolations.map((v) => v.ruleId));
        assert.ok(ruleIds.has('no-mantine-import'));
        assert.ok(ruleIds.has('no-legacy-teacher-header'));
        assert.ok(ruleIds.has('no-legacy-glass-card'));
        assert.ok(ruleIds.has('no-browser-dialogs'));
        assert.ok(ruleIds.has('no-mojibake'));

        const cssViolations = scanSourceForLegacyResidue(
            'src/pages/TeacherExamplePage.css',
            '.page { zoom: 0.9; }\n'
        );
        assert.deepEqual(
            cssViolations.map((v) => v.ruleId),
            ['no-css-zoom']
        );
    });

    it('allows TeacherWorkspaceShell to wrap TeacherHeader while keeping migrated pages clean', () => {
        const shellViolations = scanSourceForLegacyResidue(
            'src/components/teacher-ui/TeacherWorkspaceShell.tsx',
            "import { TeacherHeader } from '../navigation';\nexport const X = () => <TeacherHeader presentation=\"workspace\" />;\n"
        );
        assert.equal(shellViolations.length, 0);
    });

    it('passes against all currently migrated Teacher Workspace files in the repository', () => {
        const { files, violations } = runTeacherLegacyResidueCheck({ repoRoot });
        assert.ok(files.length >= 35, `Expected at least 35 migrated files (including teacher-materials), found ${files.length}`);
        assert.ok(
            files.includes('src/pages/teacher-materials/MaterialsCollectionPanels.jsx'),
            'Expected teacher-materials subtree to be covered by the guardrail'
        );
        assert.deepEqual(violations, []);
    });
});
