import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import ts from 'typescript';

const SOURCE_FILE_PATTERN = /^src\/.+\.(?:js|jsx|ts|tsx)$/u;
const CSS_FILE_PATTERN = /^src\/.+\.css$/u;
const PACKAGE_JSON_FILE = 'package.json';
const POSTCSS_CONFIG_FILE = 'postcss.config.cjs';
const DEPENDENCY_SECTIONS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
];
const BANNED_PACKAGE_PATTERN = /^(?:@mantine\/|postcss-preset-mantine$|postcss-simple-vars$)/u;
const BANNED_POSTCSS_PLUGINS = new Set([
  'postcss-preset-mantine',
  'postcss-simple-vars',
]);
const CSS_MANTINE_TOKEN_PATTERN = /(?:\.mantine-|--mantine-|@mantine\/)/gu;

const normalizePath = (file) => file.trim().replaceAll('\\', '/');

export const selectRelevantSourceFiles = (files) =>
  [...new Set(files
    .map(normalizePath)
    .filter((file) => SOURCE_FILE_PATTERN.test(file)))]
    .sort();

export const selectRelevantCssFiles = (files) =>
  [...new Set(files
    .map(normalizePath)
    .filter((file) => CSS_FILE_PATTERN.test(file)))]
    .sort();

export const findMantineImports = (source, fileName) => {
  const scriptKind = fileName.endsWith('.tsx')
    ? ts.ScriptKind.TSX
    : fileName.endsWith('.jsx')
      ? ts.ScriptKind.JSX
      : fileName.endsWith('.ts')
        ? ts.ScriptKind.TS
        : ts.ScriptKind.JS;
  const sourceFile = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );
  const imports = [];

  const visit = (node) => {
    let moduleSpecifier;

    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      moduleSpecifier = node.moduleSpecifier.text;
    } else if (
      ts.isCallExpression(node) &&
      node.arguments.length === 1 &&
      ts.isStringLiteral(node.arguments[0]) &&
      (
        node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require')
      )
    ) {
      moduleSpecifier = node.arguments[0].text;
    }

    if (moduleSpecifier?.startsWith('@mantine/')) {
      imports.push({
        line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
        module: moduleSpecifier,
      });
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return imports;
};

export const findMantineCssReferences = (source) => {
  // Strip block comments while preserving line breaks so line numbers remain exact.
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//gu, (comment) =>
    comment.replace(/[^\n]/gu, ' '));
  const lines = withoutComments.split(/\r?\n/u);
  const matches = [];

  lines.forEach((lineText, index) => {
    CSS_MANTINE_TOKEN_PATTERN.lastIndex = 0;
    let match;
    while ((match = CSS_MANTINE_TOKEN_PATTERN.exec(lineText)) !== null) {
      matches.push({
        line: index + 1,
        token: match[0],
      });
    }
  });

  return matches;
};

export const findBannedPackageDependencies = (packageJsonSource) => {
  const parsed = JSON.parse(packageJsonSource);
  const findings = [];

  for (const section of DEPENDENCY_SECTIONS) {
    const deps = parsed?.[section];
    if (!deps || typeof deps !== 'object') {
      continue;
    }
    for (const pkg of Object.keys(deps).sort()) {
      if (BANNED_PACKAGE_PATTERN.test(pkg)) {
        findings.push({ section, pkg });
      }
    }
  }

  return findings;
};

export const findBannedPostcssPlugins = (source, fileName = POSTCSS_CONFIG_FILE) => {
  const sourceFile = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );
  const findings = [];

  const visit = (node) => {
    let text;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      text = node.text;
    } else if (ts.isIdentifier(node)) {
      text = node.text;
    }

    if (text && BANNED_POSTCSS_PLUGINS.has(text)) {
      findings.push({
        line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
        plugin: text,
      });
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return findings;
};

const walkSrcFiles = (rootDir) => {
  const srcRoot = path.join(rootDir, 'src');
  if (!existsSync(srcRoot)) {
    return [];
  }

  const results = [];
  const stack = [srcRoot];

  while (stack.length > 0) {
    const current = stack.pop();
    const entries = readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile()) {
        results.push(normalizePath(path.relative(rootDir, fullPath)));
      }
    }
  }

  return results.sort();
};

const runGit = (args, cwd) => {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || `git ${args.join(' ')} failed`);
  }
  return result.stdout.split(/\r?\n/u).filter(Boolean);
};

const collectChangedFiles = (base, rootDir) => {
  if (base) {
    return runGit(['diff', '--name-only', '--diff-filter=ACMR', `${base}...HEAD`], rootDir);
  }

  return [
    ...runGit(['diff', '--name-only', '--diff-filter=ACMR', 'HEAD'], rootDir),
    ...runGit(['ls-files', '--others', '--exclude-standard'], rootDir),
  ];
};

export const parseArguments = (args) => {
  const allFlag = args.includes('--all');
  const baseIndex = args.indexOf('--base');
  const filesIndex = args.indexOf('--files');

  if (allFlag) {
    return { mode: 'all' };
  }
  if (baseIndex >= 0) {
    const base = args[baseIndex + 1];
    if (!base) {
      throw new Error('--base requires a Git revision.');
    }
    return { mode: 'base', base };
  }
  if (filesIndex >= 0) {
    return { mode: 'files', files: args.slice(filesIndex + 1) };
  }
  return { mode: 'all' };
};

export const checkMantineBoundary = ({
  rootDir = process.cwd(),
  mode = 'all',
  base,
  files,
} = {}) => {
  let candidateFiles;
  let checkPackageManifest = false;
  let checkPostcssManifest = false;

  if (mode === 'all') {
    candidateFiles = walkSrcFiles(rootDir);
    checkPackageManifest = true;
    checkPostcssManifest = true;
  } else {
    const rawFiles = mode === 'files'
      ? (files ?? [])
      : collectChangedFiles(base, rootDir);
    const normalizedSet = new Set(rawFiles.map(normalizePath));
    candidateFiles = [...normalizedSet];
    checkPackageManifest = normalizedSet.has(PACKAGE_JSON_FILE);
    checkPostcssManifest = normalizedSet.has(POSTCSS_CONFIG_FILE);
  }

  const sourceFiles = selectRelevantSourceFiles(candidateFiles)
    .filter((file) => existsSync(path.join(rootDir, file)));
  const cssFiles = selectRelevantCssFiles(candidateFiles)
    .filter((file) => existsSync(path.join(rootDir, file)));

  const violations = [];

  for (const file of sourceFiles) {
    const content = readFileSync(path.join(rootDir, file), 'utf8');
    for (const entry of findMantineImports(content, file)) {
      violations.push({
        kind: 'import',
        file,
        line: entry.line,
        detail: `imports ${entry.module}`,
      });
    }
  }

  for (const file of cssFiles) {
    const content = readFileSync(path.join(rootDir, file), 'utf8');
    for (const entry of findMantineCssReferences(content)) {
      violations.push({
        kind: 'css',
        file,
        line: entry.line,
        detail: `references banned Mantine CSS token "${entry.token}"`,
      });
    }
  }

  let checkedConfigs = 0;

  if (checkPackageManifest) {
    const packageJsonPath = path.join(rootDir, PACKAGE_JSON_FILE);
    if (existsSync(packageJsonPath)) {
      checkedConfigs += 1;
      const findings = findBannedPackageDependencies(readFileSync(packageJsonPath, 'utf8'));
      for (const { section, pkg } of findings) {
        violations.push({
          kind: 'package',
          file: PACKAGE_JSON_FILE,
          line: null,
          detail: `${section} contains banned package "${pkg}"`,
        });
      }
    }
  }

  if (checkPostcssManifest) {
    const postcssPath = path.join(rootDir, POSTCSS_CONFIG_FILE);
    if (existsSync(postcssPath)) {
      checkedConfigs += 1;
      const findings = findBannedPostcssPlugins(readFileSync(postcssPath, 'utf8'), POSTCSS_CONFIG_FILE);
      for (const { line, plugin } of findings) {
        violations.push({
          kind: 'postcss',
          file: POSTCSS_CONFIG_FILE,
          line,
          detail: `references banned PostCSS plugin "${plugin}"`,
        });
      }
    }
  }

  return {
    mode,
    violations,
    checkedSourceFiles: sourceFiles.length,
    checkedCssFiles: cssFiles.length,
    checkedConfigs,
  };
};

const main = () => {
  const options = parseArguments(process.argv.slice(2));
  const result = checkMantineBoundary(options);

  if (result.violations.length > 0) {
    console.error('Mantine boundary failed: Mantine is fully retired and banned across the repository.');
    result.violations.forEach(({ file, line, detail }) => {
      const location = line ? `${file}:${line}` : file;
      console.error(`- ${location} ${detail}`);
    });
    process.exitCode = 1;
    return;
  }

  const scopeLabel = result.mode === 'all' ? 'repo-wide' : 'scoped';
  console.log(
    `Mantine boundary passed (${scopeLabel}): ${result.checkedSourceFiles} source file(s), ` +
    `${result.checkedCssFiles} CSS file(s), and ${result.checkedConfigs} config file(s) checked.`,
  );
};

const isDirectRun = process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main();
}
