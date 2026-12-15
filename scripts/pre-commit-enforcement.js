#!/usr/bin/env node

/**
 * Pre-commit / CI enforcement script.
 *
 * Local mode:
 *   node scripts/pre-commit-enforcement.js
 *   - inspects staged files only
 *
 * CI mode:
 *   node scripts/pre-commit-enforcement.js --check
 *   - inspects the current commit diff (or PR base diff when available)
 *
 * Explicit file mode:
 *   node scripts/pre-commit-enforcement.js --check --files path/one path/two
 *
 * Rules enforced:
 * - Doc hygiene: block new tracked plan/archive/artifact/mockup folders, duplicate root agent docs, and PR screenshots
 */

import { execSync } from 'node:child_process';
import { checkBannedTrackedPaths } from './check-doc-hygiene.mjs';

const args = process.argv.slice(2);
const isCI = args.includes('--check');
const explicitFilesIndex = args.indexOf('--files');
const explicitFiles = explicitFilesIndex >= 0
  ? args.slice(explicitFilesIndex + 1).filter((arg) => !arg.startsWith('--'))
  : [];

const RED = '\x1b[31m';
const GREEN = '\x1b[32m';
const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';

function normalizeFiles(files) {
  return [...new Set(
    files
      .map((file) => file.trim())
      .filter(Boolean)
      .map((file) => file.replace(/\\/g, '/')),
  )];
}

function runGit(command) {
  try {
    const output = execSync(command, { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] });
    return normalizeFiles(output.split('\n'));
  } catch {
    return [];
  }
}

function getStagedChangedFiles() {
  return runGit('git diff --cached --name-only --diff-filter=ACMR');
}

function getCiChangedFiles() {
  const baseRef = process.env.GITHUB_BASE_REF;
  if (baseRef) {
    const prFiles = runGit(`git diff --name-only --diff-filter=ACMR origin/${baseRef}...HEAD`);
    if (prFiles.length > 0) return prFiles;
  }
  const recentCommitFiles = runGit('git diff --name-only --diff-filter=ACMR HEAD~1...HEAD');
  if (recentCommitFiles.length > 0) return recentCommitFiles;
  return runGit('git diff-tree --no-commit-id --name-only --diff-filter=ACMR -r HEAD');
}

function getChangedFiles() {
  if (explicitFiles.length > 0) return normalizeFiles(explicitFiles);
  return isCI ? getCiChangedFiles() : getStagedChangedFiles();
}

console.log(`\n${BOLD}Pre-commit Rule Enforcement${RESET}\n`);

const changedFiles = getChangedFiles();
const docHygieneViolations = checkBannedTrackedPaths(changedFiles);

if (docHygieneViolations.length > 0) {
  console.log(`\n${RED}${BOLD}Doc hygiene violation: banned plan/archive/artifact path(s) in change set${RESET}`);
  for (const violation of docHygieneViolations) {
    console.log(`${RED}  - ${violation.file}: ${violation.reason}${RESET}`);
  }
  console.log(`\n${RED}${BOLD}Commit/check blocked. Fix the violations above.${RESET}`);
  process.exit(1);
}

console.log(`${GREEN}All enforcement checks passed.${RESET}`);
process.exit(0);
