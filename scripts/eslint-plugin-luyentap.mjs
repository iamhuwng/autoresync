import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RATCHET_PATH = path.join(REPO_ROOT, 'config/eslint-legacy-ratchet.json');

function loadRatchet() {
  const raw = JSON.parse(fs.readFileSync(RATCHET_PATH, 'utf8'));
  const sets = {};
  for (const [ruleId, files] of Object.entries(raw)) {
    if (Array.isArray(files)) {
      sets[ruleId] = new Set(files.map((f) => f.replaceAll('\\', '/')));
    }
  }
  return sets;
}

const RATCHET_SETS = loadRatchet();

function relPathFor(context) {
  const filename = context.filename ?? context.getFilename?.() ?? '';
  if (!filename || filename === '<input>') return '';
  const normalized = path.isAbsolute(filename)
    ? path.relative(REPO_ROOT, filename)
    : filename;
  return normalized.replaceAll('\\', '/').replace(/^\.\//, '');
}

function isRatcheted(ruleId, context) {
  const rel = relPathFor(context);
  return Boolean(rel && RATCHET_SETS[ruleId]?.has(rel));
}

function getLiteralString(node) {
  if (!node) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral') {
    return node.quasis.map((q) => q.value.cooked ?? q.value.raw ?? '').join('${}');
  }
  return null;
}

function isRtdbWriteCallee(callee) {
  return Boolean(callee && callee.type === 'Identifier' && ['set', 'push', 'update'].includes(callee.name));
}

function refCallMentionsPath(arg, pattern) {
  if (!arg) return false;
  if (arg.type === 'CallExpression' && arg.callee?.type === 'Identifier' && arg.callee.name === 'ref') {
    const str = getLiteralString(arg.arguments[1]);
    return Boolean(str && pattern.test(str));
  }
  return false;
}

export const luyentapPlugin = {
  meta: {
    name: 'eslint-plugin-luyentap',
    version: '1.0.0',
  },
  rules: {
    'no-dangerously-set-inner-html': {
      meta: {
        type: 'problem',
        docs: { description: 'Ban dangerouslySetInnerHTML outside src/core/components/RichContent.tsx (DOMPurify XSS boundary).' },
        schema: [],
      },
      create(context) {
        if (relPathFor(context) === 'src/core/components/RichContent.tsx') return {};
        return {
          JSXAttribute(node) {
            if (node.name?.type === 'JSXIdentifier' && node.name.name === 'dangerouslySetInnerHTML') {
              context.report({
                node,
                message: 'Do not use dangerouslySetInnerHTML directly. Render sanitized HTML via <RichContent> from @/core/components/RichContent.',
              });
            }
          },
        };
      },
    },

    'no-direct-notifications-rtdb-write': {
      meta: {
        type: 'problem',
        docs: { description: 'Ban direct browser RTDB writes to notifications/; database.rules.json rejects them at runtime.' },
        schema: [],
      },
      create(context) {
        return {
          CallExpression(node) {
            if (!isRtdbWriteCallee(node.callee)) return;
            if (refCallMentionsPath(node.arguments[0], /(?:^|\/)notifications(?:\/|$)/)) {
              context.report({
                node,
                message: 'Do not write directly to RTDB notifications/ from browser code (blocked by database.rules.json). Use notifyCommittedEvent() in src/services/notificationProducerClient.ts.',
              });
            }
          },
        };
      },
    },

    'no-users-teacher-student-done': {
      meta: {
        type: 'problem',
        docs: { description: 'Ban legacy users/{uid}/teacherStudentDone writes; Done state lives in teacher_student_done/{teacherId}.' },
        schema: [],
      },
      create(context) {
        const message = 'Never store or reference teacherStudentDone under users/{uid}. Use dedicated teacher_student_done/{teacherId}/{studentId}.';
        return {
          Literal(node) {
            if (typeof node.value === 'string' && node.value.includes('teacherStudentDone')) {
              context.report({ node, message });
            }
          },
          TemplateLiteral(node) {
            const text = getLiteralString(node);
            if (text && text.includes('teacherStudentDone')) {
              context.report({ node, message });
            }
          },
        };
      },
    },

    'no-raw-student-session-route': {
      meta: {
        type: 'problem',
        docs: { description: 'Ban unregistered /student/join and hardcoded /student-test/ or /student-wait/ strings; use buildRoute().' },
        schema: [],
      },
      create(context) {
        const rel = relPathFor(context);
        if (
          [
            'src/constants/routes.ts',
            'src/config/routeSecurity.ts',
            'src/config/featureRegistry.ts',
            'src/config/breadcrumbConfig.ts',
            'src/routes/studentRoutes.tsx',
          ].includes(rel)
          || isRatcheted('no-raw-student-session-route', context)
        ) {
          return {};
        }
        const check = (node, str) => {
          if (!str) return;
          if (str.includes('/student/join')) {
            context.report({
              node,
              message: 'Unregistered route "/student/join" causes a blank page. Use buildRoute("STUDENT_TEST" | "STUDENT_WAITING", ...).',
            });
          } else if (/^\/student-(?:test|wait)\//.test(str)) {
            context.report({
              node,
              message: `Do not hardcode "${str}". Use buildRoute("STUDENT_TEST" | "STUDENT_WAITING", ...) from src/constants/routes.ts.`,
            });
          }
        };
        return {
          Literal(node) { if (typeof node.value === 'string') check(node, node.value); },
          TemplateLiteral(node) { check(node, getLiteralString(node)); },
        };
      },
    },

    'prefer-with-restore-guard': {
      meta: {
        type: 'problem',
        docs: { description: 'Require withRestoreGuard(...) middleware instead of manual isRestoreInProgress() checks in new files.' },
        schema: [],
      },
      create(context) {
        const rel = relPathFor(context);
        if (rel === 'src/services/restoreGuard.ts' || isRatcheted('prefer-with-restore-guard', context)) return {};
        const message = 'Wrap side-effect writes with withRestoreGuard(serviceName, safeReturn) from restoreGuard instead of manual isRestoreInProgress() checks.';
        return {
          ImportSpecifier(node) {
            if (node.imported?.name === 'isRestoreInProgress') {
              context.report({ node, message });
            }
          },
          CallExpression(node) {
            if (node.callee?.type === 'Identifier' && node.callee.name === 'isRestoreInProgress') {
              context.report({ node, message });
            }
          },
        };
      },
    },

    'no-aliased-import-meta': {
      meta: {
        type: 'problem',
        docs: {
          description: 'Ban aliasing, destructuring, or passing bare import.meta (breaks Vite compile-time import.meta.env replacement in production builds).',
        },
        schema: [],
      },
      create(context) {
        const typeWrappers = new Set([
          'TSAsExpression',
          'TSSatisfiesExpression',
          'TSNonNullExpression',
          'TSTypeAssertion',
        ]);
        return {
          MetaProperty(node) {
            if (node.meta?.name !== 'import' || node.property?.name !== 'meta') return;
            let current = node;
            let parent = node.parent;
            while (parent && typeWrappers.has(parent.type)) {
              current = parent;
              parent = parent.parent;
            }
            if (parent?.type === 'MemberExpression' && parent.object === current) {
              return;
            }
            context.report({
              node,
              message: 'Do not alias, destructure, or pass bare import.meta. Access import.meta.env.<KEY> (or import.meta.url / import.meta.hot) directly so Vite statically replaces env values in production builds.',
            });
          },
        };
      },
    },
  },
};

export default luyentapPlugin;
