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
    it('flags glass cards, browser dialogs, CSS zoom, and mojibake', () => {
        const tsxViolations = scanSourceForLegacyResidue(
            'src/pages/TeacherExamplePage.tsx',
            [
                'export const Page = () => {',
                '  if (window.confirm("Sure?")) return <Card variant="glass">New \u00c2\u00b7 30d</Card>;',
                '  return <main>Example</main>;',
                '};',
            ].join('\n')
        );

        const ruleIds = new Set(tsxViolations.map((v) => v.ruleId));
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

    it('passes against all currently migrated Teacher and Admin Workspace files in the repository', () => {
        const { files, violations } = runTeacherLegacyResidueCheck({ repoRoot });
        assert.ok(files.length >= 35, `Expected at least 35 migrated files (including teacher-materials), found ${files.length}`);
        assert.ok(
            files.includes('src/pages/teacher-materials/MaterialsCollectionPanels.jsx'),
            'Expected teacher-materials subtree to be covered by the guardrail'
        );
        assert.deepEqual(violations, []);
    });
});
