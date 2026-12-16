#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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

export function collectMarkdownFiles(entries, root = REPO_ROOT) {
  const files = new Set();
  if (!entries || entries.length === 0) {
    const tracked = execFileSync('git', ['ls-files', '*.md'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    }).split(/\r?\n/).filter(Boolean);
    const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '*.md'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    }).split(/\r?\n/).filter((rel) => rel && !rel.startsWith('book-pdf-preview/'));
    for (const rel of new Set([...tracked, ...untracked])) {
      const absolute = path.resolve(root, rel);
      if (fs.existsSync(absolute) && fs.statSync(absolute).isFile()) files.add(absolute);
    }
  } else {
    for (const entry of entries) {
      const matches = entry.includes('*') ? fs.globSync(entry, { cwd: root }) : [entry];
      if (!matches.length) throw new Error(`No matching documents for ${entry}`);
      for (const match of matches) {
        const absolute = path.resolve(root, match);
        if (fs.statSync(absolute).isDirectory()) {
          for (const child of fs.globSync('**/*.md', { cwd: absolute })) files.add(path.join(absolute, child));
        } else files.add(absolute);
      }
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
  const files = collectMarkdownFiles(entries.length ? entries : undefined);
  const errors = checkDocumentLinks(files);
  if (errors.length) {
    console.error(`Found ${errors.length} broken local Markdown link(s):`);
    for (const error of errors) console.error(`- ${error}`);
    process.exitCode = 1;
  } else {
    console.log(`Checked ${files.length} Markdown file(s), all local links resolve.`);
  }
}
