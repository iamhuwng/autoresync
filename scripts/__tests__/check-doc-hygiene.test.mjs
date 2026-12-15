import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkBannedTrackedPaths, findUnlinkedDocs } from '../check-doc-hygiene.mjs';

test('checkBannedTrackedPaths rejects plan/archive/artifact folders and committed screenshots', () => {
  const violations = checkBannedTrackedPaths([
    'tasks/0099-new-plan.md',
    'documentation/tasks/PRD0099/plan.md',
    'documentation/legacy-reference/old.md',
    'documentation/architecture/changelog/pr-999.md',
    'docs/superpowers/plans/2026-12-20-thing.md',
    'artifacts/pr-999/screenshot.png',
    'output/playwright/check.png',
    'CLAUDE.md',
    'conversation_2026-12-20_log.md',
    'random-screenshot.png',
    'public/logo.png',
    'src/assets/icon.png',
    'AGENTS.md',
    'documentation/rules/traps-and-invariants.md',
  ]);

  const flagged = violations.map((v) => v.file);
  assert.deepEqual(flagged, [
    'tasks/0099-new-plan.md',
    'documentation/tasks/PRD0099/plan.md',
    'documentation/legacy-reference/old.md',
    'documentation/architecture/changelog/pr-999.md',
    'docs/superpowers/plans/2026-12-20-thing.md',
    'artifacts/pr-999/screenshot.png',
    'output/playwright/check.png',
    'CLAUDE.md',
    'conversation_2026-12-20_log.md',
    'random-screenshot.png',
  ]);
});

test('findUnlinkedDocs detects orphan markdown files not reachable from AGENTS.md or README.md', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'doc-hygiene-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const write = (rel, content) => {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  };

  write('AGENTS.md', 'See [rules](documentation/rules/traps-and-invariants.md) and [glossary](GLOSSARY.md).\n');
  write('README.md', 'See [AGENTS](AGENTS.md).\n');
  write('GLOSSARY.md', '# Glossary\n');
  write('documentation/rules/traps-and-invariants.md', '# Traps\n');
  write('documentation/rules/orphan-rule.md', '# Unlinked\n');
  write('.agents/skills/release-safety/SKILL.md', '# Skill\n');

  const tracked = [
    'AGENTS.md',
    'README.md',
    'GLOSSARY.md',
    'documentation/rules/traps-and-invariants.md',
    'documentation/rules/orphan-rule.md',
    '.agents/skills/release-safety/SKILL.md',
  ];

  assert.deepEqual(findUnlinkedDocs(tracked, root), ['documentation/rules/orphan-rule.md']);
});
