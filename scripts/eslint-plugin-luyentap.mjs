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
  if (!callee) return false;
  if (callee.type === 'Identifier' && ['set', 'push', 'update'].includes(callee.name)) return true;
  return false;
}

function refCallMentionsPath(arg, pattern) {
  if (!arg) return false;
  if (arg.type === 'CallExpression' && arg.callee?.type === 'Identifier' && arg.callee.name === 'ref') {
    const pathArg = arg.arguments[1];
    const str = getLiteralString(pathArg);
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
    'no-mantine-imports': {
      meta: {
        type: 'problem',
        docs: { description: 'Ban @mantine/* imports in src/ (Rule 15); existing legacy files are downward-ratcheted.' },
        schema: [],
      },
      create(context) {
        if (isRatcheted('no-mantine-imports', context)) return {};
        const checkSource = (node, source) => {
          if (typeof source === 'string' && source.startsWith('@mantine/')) {
            context.report({
              node,
              message: `Banned @mantine/* import "${source}" (Rule 15). Use native HTML/CSS or shared repo primitives.`,
            });
          }
        };
        return {
          ImportDeclaration(node) { checkSource(node, node.source?.value); },
          ExportNamedDeclaration(node) { checkSource(node, node.source?.value); },
          ExportAllDeclaration(node) { checkSource(node, node.source?.value); },
          ImportExpression(node) { checkSource(node, getLiteralString(node.source)); },
          CallExpression(node) {
            if (node.callee.type === 'Identifier' && node.callee.name === 'require') {
              checkSource(node, getLiteralString(node.arguments[0]));
            }
          },
        };
      },
    },

    'no-dangerously-set-inner-html': {
      meta: {
        type: 'problem',
        docs: { description: 'Ban dangerouslySetInnerHTML outside src/core/components/RichContent.tsx.' },
        schema: [],
      },
      create(context) {
        if (relPathFor(context) === 'src/core/components/RichContent.tsx') return {};
        return {
          JSXAttribute(node) {
            if (node.name?.type === 'JSXIdentifier' && node.name.name === 'dangerouslySetInnerHTML') {
              context.report({
                node,
                message: 'Do not use dangerouslySetInnerHTML directly. Render via <RichContent> from @/core/components/RichContent.',
              });
            }
          },
        };
      },
    },

    'no-duplicate-toast-container': {
      meta: {
        type: 'problem',
        docs: { description: 'Prevent mounting duplicate <ToastContainer> outside src/App.jsx.' },
        schema: [],
      },
      create(context) {
        if (relPathFor(context) === 'src/App.jsx') return {};
        return {
          JSXOpeningElement(node) {
            if (node.name?.type === 'JSXIdentifier' && node.name.name === 'ToastContainer') {
              context.report({
                node,
                message: 'ToastContainer is already mounted globally in src/App.jsx. Use toast.success/error/info/warning instead.',
              });
            }
          },
        };
      },
    },

    'no-browser-dialogs': {
      meta: {
        type: 'problem',
        docs: { description: 'Ban native alert/confirm/prompt dialogs in favor of shared toast or <dialog> primitives.' },
        schema: [],
      },
      create(context) {
        if (isRatcheted('no-browser-dialogs', context)) return {};
        return {
          CallExpression(node) {
            const { callee } = node;
            const isDirect = callee.type === 'Identifier' && ['alert', 'confirm', 'prompt'].includes(callee.name);
            const isWindow = callee.type === 'MemberExpression'
              && !callee.computed
              && callee.object.type === 'Identifier'
              && callee.object.name === 'window'
              && callee.property.type === 'Identifier'
              && ['alert', 'confirm', 'prompt'].includes(callee.property.name);
            if (isDirect || isWindow) {
              context.report({
                node,
                message: 'Do not use native window.alert/confirm/prompt. Use shared toast or a native <dialog> confirmation component.',
              });
            }
          },
        };
      },
    },

    'no-direct-browser-storage': {
      meta: {
        type: 'problem',
        docs: { description: 'Ban direct localStorage/sessionStorage access outside src/core/platform/.' },
        schema: [],
      },
      create(context) {
        const rel = relPathFor(context);
        if (rel.startsWith('src/core/platform/') || isRatcheted('no-direct-browser-storage', context)) return {};
        return {
          Identifier(node) {
            if (node.name !== 'localStorage' && node.name !== 'sessionStorage') return;
            const parent = node.parent;
            if (!parent) return;
            if (parent.type === 'MemberExpression' && parent.property === node && !parent.computed) return;
            if (parent.type === 'Property' && parent.key === node && !parent.computed) return;
            if (parent.type === 'ImportSpecifier' || parent.type === 'ExportSpecifier') return;
            if (parent.type === 'VariableDeclarator' && parent.id === node) return;
            if (parent.type === 'TSPropertySignature' && parent.key === node) return;
            context.report({
              node,
              message: `Do not access ${node.name} directly. Use storage/sessionStore from @/core/platform/storage.`,
            });
          },
        };
      },
    },

    'no-direct-use-navigate': {
      meta: {
        type: 'problem',
        docs: { description: 'Ban direct useNavigate import from react-router-dom outside navigation hooks/context.' },
        schema: [],
      },
      create(context) {
        const rel = relPathFor(context);
        if (
          ['src/hooks/useNavigation.ts', 'src/context/NavigationContext.jsx', 'src/context/NavigationContext.tsx'].includes(rel)
          || isRatcheted('no-direct-use-navigate', context)
        ) {
          return {};
        }
        return {
          ImportDeclaration(node) {
            if (node.source?.value !== 'react-router-dom') return;
            for (const spec of node.specifiers) {
              if (spec.type === 'ImportSpecifier' && spec.imported?.name === 'useNavigate') {
                context.report({
                  node: spec,
                  message: 'Do not import useNavigate directly from react-router-dom. Use useNavigation() from @/hooks/useNavigation.',
                });
              }
            }
          },
        };
      },
    },

    'no-direct-window-size': {
      meta: {
        type: 'problem',
        docs: { description: 'Ban direct window.innerWidth/innerHeight/matchMedia in components and pages; use useScreenSize().' },
        schema: [],
      },
      create(context) {
        const rel = relPathFor(context);
        if (rel && !rel.startsWith('src/components/') && !rel.startsWith('src/pages/')) return {};
        if (isRatcheted('no-direct-window-size', context)) return {};
        return {
          MemberExpression(node) {
            if (
              !node.computed
              && node.object.type === 'Identifier'
              && node.object.name === 'window'
              && node.property.type === 'Identifier'
              && ['innerWidth', 'innerHeight', 'matchMedia'].includes(node.property.name)
            ) {
              context.report({
                node,
                message: `Do not read window.${node.property.name} directly in UI components/pages. Use useScreenSize() from @/core/platform/hooks/useScreenSize or CSS media queries.`,
              });
            }
          },
        };
      },
    },

    'no-hardcoded-feature-id': {
      meta: {
        type: 'problem',
        docs: { description: 'Require FEATURE_IDS.* constants instead of string literals in useFeatureTracking().' },
        schema: [],
      },
      create(context) {
        return {
          CallExpression(node) {
            if (
              node.callee.type === 'Identifier'
              && node.callee.name === 'useFeatureTracking'
              && node.arguments.length > 0
              && (
                (node.arguments[0].type === 'Literal' && typeof node.arguments[0].value === 'string')
                || node.arguments[0].type === 'TemplateLiteral'
              )
            ) {
              context.report({
                node: node.arguments[0],
                message: 'Do not pass hardcoded feature ID strings to useFeatureTracking(). Use FEATURE_IDS.* from src/config/featureRegistry.ts.',
              });
            }
          },
        };
      },
    },

    'no-direct-notifications-rtdb-write': {
      meta: {
        type: 'problem',
        docs: { description: 'Ban direct browser RTDB writes to notifications/; route persistent notices through notifyCommittedEvent().' },
        schema: [],
      },
      create(context) {
        return {
          CallExpression(node) {
            if (!isRtdbWriteCallee(node.callee)) return;
            if (refCallMentionsPath(node.arguments[0], /(?:^|\/)notifications(?:\/|$)/)) {
              context.report({
                node,
                message: 'Do not write directly to RTDB notifications/ from browser code. Use notifyCommittedEvent() in src/services/notificationProducerClient.ts.',
              });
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

    'no-users-teacher-student-done': {
      meta: {
        type: 'problem',
        docs: { description: 'Ban legacy users/{uid}/teacherStudentDone writes; Done state lives in teacher_student_done/{teacherId}.' },
        schema: [],
      },
      create(context) {
        return {
          Literal(node) {
            if (typeof node.value === 'string' && node.value.includes('teacherStudentDone')) {
              context.report({
                node,
                message: 'Never store or reference teacherStudentDone under users/{uid}. Use dedicated teacher_student_done/{teacherId}/{studentId}.',
              });
            }
          },
          TemplateLiteral(node) {
            const text = getLiteralString(node);
            if (text && text.includes('teacherStudentDone')) {
              context.report({
                node,
                message: 'Never store or reference teacherStudentDone under users/{uid}. Use dedicated teacher_student_done/{teacherId}/{studentId}.',
              });
            }
          },
        };
      },
    },

    'no-tailwind-import': {
      meta: {
        type: 'problem',
        docs: { description: 'Ban Tailwind CSS imports in src/; LuyenTap uses scoped vanilla CSS tokens.' },
        schema: [],
      },
      create(context) {
        return {
          ImportDeclaration(node) {
            if (typeof node.source?.value === 'string' && /^tailwindcss(?:\/|$)/.test(node.source.value)) {
              context.report({
                node,
                message: 'Tailwind CSS imports are banned in src/. Use scoped vanilla CSS tokens.',
              });
            }
          },
        };
      },
    },

    'no-legacy-student-shell-imports': {
      meta: {
        type: 'problem',
        docs: { description: 'Ban importing retired student shell modules in new files.' },
        schema: [],
      },
      create(context) {
        if (isRatcheted('no-legacy-student-shell-imports', context)) return {};
        return {
          ImportDeclaration(node) {
            const mod = node.source?.value;
            if (typeof mod === 'string' && /(?:studentLayoutStyles|StudentRightRail|StudentSidebar)\b/.test(mod)) {
              context.report({
                node,
                message: `Retired student shell module "${mod}" is banned in new code. Use StudentLayout, studentWorkspaceTokens, and StudentShellDataProvider.`,
              });
            }
          },
        };
      },
    },

    'prefer-with-restore-guard': {
      meta: {
        type: 'problem',
        docs: { description: 'Require withRestoreGuard(...) middleware instead of manual isRestoreInProgress() checks in new service/UI files.' },
        schema: [],
      },
      create(context) {
        const rel = relPathFor(context);
        if (rel === 'src/services/restoreGuard.ts') return {};
        if (isRatcheted('prefer-with-restore-guard', context)) return {};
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
  },
};

export default luyentapPlugin;
