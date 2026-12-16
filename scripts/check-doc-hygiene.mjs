#!/usr/bin/env node
/**
 * Repository Doc Hygiene & Bloat Blocker
 *
 * Enforces deterministic prevention of agent-doc bloat:
 * 1. Blocks tracked plan/archive/changelog/artifact/mockup/screenshot folders.
 * 2. Blocks committed PR/debug screenshots outside public/ and src/.
 * 3. Blocks duplicate root agent instruction files (CLAUDE.md, GEMINI.md, conversation_*.md, etc.).
 * 4. Verifies every surviving documentation/vocabulary/rule Markdown doc is linked from AGENTS.md, README.md, or documentation/README.md.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkDocumentLinks, stripFencedCodeBlocks } from './check-doc-links.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const BANNED_TRACKED_PREFIXES = [
  'tasks/',
  'documentation/tasks/',
  'documentation/legacy-reference/',
  'documentation/archive/',
  'documentation/architecture/changelog/',
  'documentation/audits/',
  'documentation/mockups/',
  'documentation/prd/',
  'documentation/release-audits/',
  'documentation/research/',
  'documentation/samples/',
  'documentation/backup_old_grading/',
  'docs/superpowers/',
  'docs/plans/',
  'conductor/',
  'artifacts/',
  'output/',
  '.knowns/',
  '.stitch/',
  '.superpowers/',
  'test-results.json/',
  '.claude/skills/',
  '.agent/workflows/',
];

export const BANNED_EXACT_PATHS = new Set([
  'CLAUDE.md',
  'GEMINI.md',
  'evidence-policy.md',
  'ownership-registry.md',
  'documentation/architecture/master_changelog.md',
]);

const BANNED_FILENAME_PATTERNS = [
  { pattern: /^conversation_.*\.md$/i, reason: 'Conversation logs do not belong in Git.' },
  { pattern: /^tmp\/.*\.(?:png|jpg|jpeg|webp|gif|md)$/i, reason: 'Scratch screenshots and markdown under tmp/ must not be tracked.' },
];

const SCREENSHOT_EXT_PATTERN = /\.(?:png|jpg|jpeg|webp|gif)$/i;

export function normalizePosix(value) {
  return value.replaceAll('\\', '/').replace(/^\.\//, '');
}

export function checkBannedTrackedPaths(files) {
  const violations = [];
  for (const rawFile of files) {
    const file = normalizePosix(rawFile);
    if (!file) continue;

    if (BANNED_EXACT_PATHS.has(file)) {
      violations.push({ file, reason: 'Banned duplicate or retired root/changelog documentation file.' });
      continue;
    }

    const matchedPrefix = BANNED_TRACKED_PREFIXES.find((prefix) => file.startsWith(prefix));
    if (matchedPrefix) {
      violations.push({ file, reason: `Tracked plan/archive/artifact folder "${matchedPrefix}" is banned (use Git history and GitHub Issues).` });
      continue;
    }

    const matchedPattern = BANNED_FILENAME_PATTERNS.find(({ pattern }) => pattern.test(file));
    if (matchedPattern) {
      violations.push({ file, reason: matchedPattern.reason });
      continue;
    }

    if (SCREENSHOT_EXT_PATTERN.test(file) && !file.startsWith('public/') && !file.startsWith('src/')) {
      violations.push({ file, reason: 'Committed images/screenshots outside public/ and src/ are banned.' });
    }
  }
  return violations;
}

function extractResolvedMarkdownTargets(markdownFile, repoRoot) {
  const absolute = path.resolve(repoRoot, markdownFile);
  if (!fs.existsSync(absolute)) return [];
  const clean = stripFencedCodeBlocks(fs.readFileSync(absolute, 'utf8'));
  const targets = new Set();
  const linkPattern = /(?<!!)\[[^\]]*\]\(\s*(?:<([^>\r\n]+)>|((?:[^\s()]|\([^()]*\))+))(?:\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^)\\])*\)))?\s*\)/g;
  for (const match of clean.matchAll(linkPattern)) {
    const raw = (match[1] ?? match[2] ?? '').trim();
    if (!raw || /^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('#') || raw.startsWith('//')) continue;
    const withoutAnchor = raw.split('#', 1)[0].split('?', 1)[0];
    if (!withoutAnchor || !/\.md$/i.test(withoutAnchor)) continue;
    let decoded;
    try { decoded = decodeURIComponent(withoutAnchor); } catch { decoded = withoutAnchor; }
    const resolved = decoded.startsWith('/')
      ? path.resolve(repoRoot, decoded.slice(1))
      : path.resolve(path.dirname(absolute), decoded);
    targets.add(normalizePosix(path.relative(repoRoot, resolved)));
  }
  return [...targets];
}

export function findUnlinkedDocs(trackedFiles, repoRoot = REPO_ROOT) {
  const mdFiles = trackedFiles
    .map(normalizePosix)
    .filter((file) => file.endsWith('.md'));

  const indexRoots = ['AGENTS.md', 'README.md', 'documentation/README.md'].filter((f) => mdFiles.includes(f));
  const reachable = new Set(indexRoots);
  const queue = [...indexRoots];

  while (queue.length > 0) {
    const current = queue.shift();
    for (const target of extractResolvedMarkdownTargets(current, repoRoot)) {
      if (!reachable.has(target) && mdFiles.includes(target)) {
        reachable.add(target);
        queue.push(target);
      }
    }
  }

  // Skills under .agents/skills/ and .github/copilot-instructions.md are platform-loaded entrypoints
  const platformLoaded = (file) =>
    file === '.github/copilot-instructions.md'
    || /^\.agents?\/skills\/[^/]+\/SKILL\.md$/.test(file);

  const orphans = [];
  for (const file of mdFiles) {
    if (reachable.has(file) || platformLoaded(file)) continue;
    orphans.push(file);
  }
  return orphans.sort();
}

export function listTrackedFiles(repoRoot = REPO_ROOT) {
  const cached = execFileSync('git', ['ls-files'], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  })
    .split(/\r?\n/)
    .map(normalizePosix)
    .filter(Boolean);
  const others = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  })
    .split(/\r?\n/)
    .map(normalizePosix)
    .filter((file) => file && !file.startsWith('book-pdf-preview/'));
  return [...new Set([...cached, ...others])];
}

export function runDocHygieneCheck(repoRoot = REPO_ROOT) {
  const tracked = listTrackedFiles(repoRoot);
  const banned = checkBannedTrackedPaths(tracked);
  const mdFiles = tracked
    .filter((f) => f.endsWith('.md'))
    .map((f) => path.resolve(repoRoot, f))
    .filter((p) => fs.existsSync(p));
  const brokenLinks = checkDocumentLinks(mdFiles, repoRoot);
  const orphans = findUnlinkedDocs(tracked, repoRoot);
  return {
    trackedCount: tracked.length,
    markdownCount: mdFiles.length,
    banned,
    brokenLinks,
    orphans,
    ok: banned.length === 0 && brokenLinks.length === 0 && orphans.length === 0,
  };
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isCli) {
  const result = runDocHygieneCheck();
  if (!result.ok) {
    if (result.banned.length > 0) {
      console.error(`Found ${result.banned.length} banned tracked plan/archive/screenshot path(s):`);
      for (const item of result.banned.slice(0, 40)) {
        console.error(`  - ${item.file}: ${item.reason}`);
      }
      if (result.banned.length > 40) {
        console.error(`  ... and ${result.banned.length - 40} more`);
      }
    }
    if (result.brokenLinks.length > 0) {
      console.error(`Found ${result.brokenLinks.length} broken local Markdown link(s):`);
      for (const err of result.brokenLinks) console.error(`  - ${err}`);
    }
    if (result.orphans.length > 0) {
      console.error(`Found ${result.orphans.length} unlinked Markdown doc(s) not reachable from AGENTS.md / README.md / documentation/README.md:`);
      for (const orphan of result.orphans) console.error(`  - ${orphan}`);
    }
    process.exit(1);
  }
  console.log(`Doc hygiene passed: ${result.markdownCount} Markdown file(s), 0 banned paths, 0 broken links, 0 unlinked docs.`);
}
