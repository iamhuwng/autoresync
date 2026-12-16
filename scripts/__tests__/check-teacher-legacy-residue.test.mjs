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
    it('flags legacy glass cards and UTF-8 mojibake', () => {
        const tsxViolations = scanSourceForLegacyResidue(
            'src/pages/TeacherExamplePage.tsx',
            [
                'export const Page = () => {',
                '  return <Card variant="glass">New \u00c2\u00b7 30d</Card>;',
                '};',
            ].join('\n')
        );

        const ruleIds = new Set(tsxViolations.map((v) => v.ruleId));
        assert.deepEqual([...ruleIds].sort(), ['no-legacy-glass-card', 'no-mojibake']);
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
