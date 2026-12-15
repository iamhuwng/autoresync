#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_ENTRIES = [
  'README.md', 'AGENTS.md', '.agents/skills/*/SKILL.md', '.agent/skills/*/SKILL.md',
  'documentation/README.md', 'documentation/rules/*.md',
  'documentation/teacher-view/README.md', 'documentation/student-view/README.md',
  'documentation/architecture/ai-gateway-one-port-plan.md',
  'documentation/architecture/ai-gateway-app-wide-implementation-notes.md',
  'documentation/architecture/result-view/README.md', 'documentation/architecture/ielts-writing/README.md',
  'documentation/audits/*.md',
  'documentation/release-audits/2026-12-15-teacher-overhaul-and-ai-gateway-production-rollout.md',
  'documentation/architecture/luyentap-release-architecture-plan.md', 'documentation/system/*.md',
];

export function stripFencedCodeBlocks(markdown) {
  let fence;
  return markdown.split(/\r?\n/).map(line => {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker?.[1].startsWith(fence) && !marker[2].trim()) fence = undefined;
      return '';
    }
    if (!marker) return line;
    fence = marker[1];
    return '';
  }).join('\n');
}

export function collectMarkdownFiles(entries = DEFAULT_ENTRIES) {
  const files = new Set();
  for (const entry of entries) {
    const matches = entry.includes('*') ? fs.globSync(entry, { cwd: REPO_ROOT }) : [entry];
    if (!matches.length) throw new Error(`No matching documents for ${entry}`);
    for (const match of matches) {
      const absolute = path.resolve(REPO_ROOT, match);
      if (fs.statSync(absolute).isDirectory()) {
        for (const child of fs.globSync('**/*.md', { cwd: absolute })) files.add(path.join(absolute, child));
      } else files.add(absolute);
    }
  }
  if (!files.size) throw new Error('No Markdown documents selected');
  return [...files].sort();
}

function isExternal(target) {
  return /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('#') || target.startsWith('//');
}

function linksIn(markdown) {
  const clean = stripFencedCodeBlocks(markdown);
  const links = [];
  const pattern = /(?<!!)\[[^\]]*\]\(\s*(?:<([^>\r\n]+)>|((?:[^\s()]|\([^()]*\))+))(?:\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^)\\])*\)))?\s*\)/g;
  for (const match of clean.matchAll(pattern)) links.push(match[1] ?? match[2]);
  return links;
}

export function checkDocumentLinks(files, root = REPO_ROOT) {
  const resolvedRoot = path.resolve(root);
  const errors = [];
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    for (const rawTarget of linksIn(source)) {
      const target = rawTarget.trim();
      if (isExternal(target)) continue;
      const withoutAnchor = target.split('#', 1)[0].split('?', 1)[0];
      if (!withoutAnchor || !/\.md$/i.test(withoutAnchor)) continue;
      let decoded;
      try { decoded = decodeURIComponent(withoutAnchor); } catch { decoded = withoutAnchor; }
      const resolved = decoded.startsWith('/')
        ? path.resolve(resolvedRoot, decoded.slice(1))
        : path.resolve(path.dirname(file), decoded);
      const relToRoot = path.relative(resolvedRoot, resolved);
      const escapesRoot = relToRoot.startsWith('..') || path.isAbsolute(relToRoot);
      if (escapesRoot || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
        errors.push(`${path.relative(resolvedRoot, file)} -> ${target}`);
      }
    }
  }
  return errors;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const entries = process.argv.slice(2);
  const files = collectMarkdownFiles(entries.length ? entries : DEFAULT_ENTRIES);
  const errors = checkDocumentLinks(files);
  if (errors.length) {
    console.error(`Found ${errors.length} broken local Markdown link(s):`);
    for (const error of errors) console.error(`- ${error}`);
    process.exitCode = 1;
  } else {
    console.log(`Checked ${files.length} Markdown file(s), all local links resolve.`);
  }
}
