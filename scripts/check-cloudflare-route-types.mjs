import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONSTANTS_DIR = path.resolve(REPO_ROOT, 'src/constants').replaceAll('\\', '/').toLowerCase();

const CLOUDFLARE_ROUTE_CONSUMERS = [
  'cloudflare/ordinary-rtdb-notifications.ts',
  'cloudflare/homework-notification.ts',
  'cloudflare/notification-firestore-bridge.ts',
  'cloudflare/external-notifications/connectionService.ts',
  'cloudflare/teacher-schedule-worker.ts',
  'cloudflare/src/upload-worker/book-homework/notification.ts',
  'cloudflare/src/upload-worker/notifications/book-emitter.ts',
  'cloudflare/test/student-agenda-object.test.ts',
].map((rel) => path.resolve(REPO_ROOT, rel));

for (const filePath of CLOUDFLARE_ROUTE_CONSUMERS) {
  if (!fs.existsSync(filePath)) {
    console.error(`[check-cloudflare-route-types] Missing expected consumer file: ${filePath}`);
    process.exit(1);
  }
}

const CONSUMER_SET = new Set(
  CLOUDFLARE_ROUTE_CONSUMERS.map((filePath) => filePath.replaceAll('\\', '/').toLowerCase()),
);

const ROUTE_LINE_PATTERN = /\b(?:buildRoute|ROUTES)\b|constants\/routes/;

function isInsideRouteUsageNode(sourceFile, start) {
  let matched = false;
  function visit(node) {
    if (matched) return;
    if (start < node.getStart(sourceFile) || start > node.getEnd()) {
      return;
    }
    if (
      ts.isCallExpression(node)
      && ts.isIdentifier(node.expression)
      && node.expression.text === 'buildRoute'
    ) {
      matched = true;
      return;
    }
    if (
      ts.isPropertyAccessExpression(node)
      && ts.isIdentifier(node.expression)
      && node.expression.text === 'ROUTES'
    ) {
      matched = true;
      return;
    }
    if (
      ts.isImportDeclaration(node)
      && ts.isStringLiteral(node.moduleSpecifier)
      && node.moduleSpecifier.text.includes('constants/routes')
    ) {
      matched = true;
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return matched;
}

const program = ts.createProgram(CLOUDFLARE_ROUTE_CONSUMERS, {
  strict: true,
  skipLibCheck: true,
  noEmit: true,
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  allowImportingTsExtensions: true,
  lib: ['lib.es2022.d.ts', 'lib.webworker.d.ts'],
});

const diagnostics = ts.getPreEmitDiagnostics(program);
const relevant = [];

for (const diagnostic of diagnostics) {
  if (!diagnostic.file) continue;
  const normalizedFile = path.resolve(diagnostic.file.fileName).replaceAll('\\', '/').toLowerCase();

  if (normalizedFile.startsWith(`${CONSTANTS_DIR}/`)) {
    relevant.push(diagnostic);
    continue;
  }

  if (CONSUMER_SET.has(normalizedFile) && typeof diagnostic.start === 'number') {
    const { line } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
    const lineText = diagnostic.file.text.split(/\r?\n/)[line] ?? '';
    if (ROUTE_LINE_PATTERN.test(lineText) || isInsideRouteUsageNode(diagnostic.file, diagnostic.start)) {
      relevant.push(diagnostic);
    }
  }
}

if (relevant.length > 0) {
  console.error(`[check-cloudflare-route-types] Found ${relevant.length} route type diagnostic(s):`);
  for (const diagnostic of relevant) {
    const rel = diagnostic.file
      ? path.relative(REPO_ROOT, diagnostic.file.fileName).replaceAll('\\', '/')
      : '<unknown>';
    const pos = diagnostic.file && typeof diagnostic.start === 'number'
      ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start)
      : null;
    const loc = pos ? `${rel}:${pos.line + 1}:${pos.character + 1}` : rel;
    const msg = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
    console.error(`  ${loc} - TS${diagnostic.code}: ${msg}`);
  }
  process.exit(1);
}

console.log(
  `[check-cloudflare-route-types] PASS: 0 route diagnostics across ${CLOUDFLARE_ROUTE_CONSUMERS.length} Cloudflare consumers and src/constants/*`,
);
