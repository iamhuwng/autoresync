import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkDocumentLinks, collectMarkdownFiles, stripFencedCodeBlocks } from '../check-doc-links.mjs';

test('default checks include both skill roots and living hubs', () => {
  const files = new Set(collectMarkdownFiles());
  for (const entry of [
    'DESIGN.md',
    'GLOSSARY.md',
    '.agent/skills/observability-tracking/SKILL.md',
    '.agents/skills/imamanager/SKILL.md',
    '.agents/skills/release-safety/SKILL.md',
    'documentation/design/luyentap-unified-design-system.md',
    'documentation/teacher-view/README.md',
    'documentation/teacher-view/design-system-and-principles.md',
    'documentation/teacher-view/shell-navigation-search-and-notifications.md',
    'documentation/teacher-view/home-schedule-and-students.md',
    'documentation/teacher-view/materials-courses-and-classes.md',
    'documentation/teacher-view/homework-grading-and-results.md',
    'documentation/teacher-view/modals-dialogs-and-profile.md',
    'documentation/teacher-view/data-visibility-and-cross-feature-contracts.md',
    'documentation/architecture/ai-gateway-one-port-plan.md',
    'documentation/architecture/ai-gateway-app-wide-implementation-notes.md',
    'documentation/architecture/result-view/README.md',
    'documentation/architecture/ielts-writing/README.md',
  ]) {
    assert.ok(files.has(path.resolve(import.meta.dirname, '../..', entry)), entry);
  }
});

function fixture(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'doc-links-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  return root;
}

test('accepts valid relative Markdown links', t => {
  const root = fixture(t, { 'README.md': '[rule](rules/rule.md)', 'rules/rule.md': '# Rule' });
  assert.deepEqual(checkDocumentLinks([path.join(root, 'README.md')], root), []);
});

test('reports broken relative Markdown links', t => {
  const root = fixture(t, { 'README.md': '[missing](rules/missing.md)' });
  assert.deepEqual(checkDocumentLinks([path.join(root, 'README.md')], root), ['README.md -> rules/missing.md']);
});

test('strips anchors before resolving the target file', t => {
  const root = fixture(t, { 'README.md': '[rule](rule.md#section)', 'rule.md': '# Section' });
  assert.deepEqual(checkDocumentLinks([path.join(root, 'README.md')], root), []);
});

test('excludes fenced code blocks', t => {
  const root = fixture(t, { 'README.md': '```md\n[missing](missing.md)\n```\n[ok](ok.md)', 'ok.md': '# ok' });
  assert.equal(stripFencedCodeBlocks(fs.readFileSync(path.join(root, 'README.md'), 'utf8')).includes('missing.md'), false);
  assert.deepEqual(checkDocumentLinks([path.join(root, 'README.md')], root), []);
});

test('excludes external URL schemes', t => {
  const root = fixture(t, { 'README.md': '[a](https://example.com/x.md) [b](mailto:a@example.com) [c](t3-thread://abc) [d](file:///x.md)' });
  assert.deepEqual(checkDocumentLinks([path.join(root, 'README.md')], root), []);
});

test('ignores long and unclosed fences but checks intervening links', t => {
  const root = fixture(t, { 'README.md': '~~~~md\n~~~\n[hidden](hidden.md)\n~~~~\n[bad](bad.md#heading)\n```\n[x](x.md)' });
  assert.deepEqual(checkDocumentLinks([path.join(root, 'README.md')], root), ['README.md -> bad.md#heading']);
});

test('resolves leading-slash paths against root and rejects broken root paths', t => {
  const root = fixture(t, {
    'docs/guide.md': '[ok](/README.md) [missing](/docs/missing.md)',
    'README.md': '# Root',
  });
  assert.deepEqual(
    checkDocumentLinks([path.join(root, 'docs/guide.md')], root),
    [path.join('docs', 'guide.md') + ' -> /docs/missing.md'],
  );
});

test('rejects relative traversal that escapes the repository root even if target exists', t => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'doc-links-parent-'));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const root = path.join(parent, 'repo');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(parent, 'outside.md'), '# Outside');
  fs.writeFileSync(path.join(root, 'README.md'), '[escape](../outside.md)');
  assert.deepEqual(
    checkDocumentLinks([path.join(root, 'README.md')], root),
    ['README.md -> ../outside.md'],
  );
});

test('checks Markdown links with optional CommonMark titles', t => {
  const root = fixture(t, {
    'README.md': '[ok](ok.md "Good") [bad1](missing-double.md "Missing") [bad2](missing-single.md \'Single\') [bad3](<missing space.md> (Paren))',
    'ok.md': '# OK',
  });
  assert.deepEqual(checkDocumentLinks([path.join(root, 'README.md')], root), [
    'README.md -> missing-double.md',
    'README.md -> missing-single.md',
    'README.md -> missing space.md',
  ]);
});
