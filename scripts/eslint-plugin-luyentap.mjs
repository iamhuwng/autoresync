import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROUTE_TOP_LEVEL_SEGMENTS } from '../src/constants/routeManifest.ts';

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

const HARDCODED_ROUTE_EXEMPT_FILES = new Set([
  'src/constants/routeManifest.ts',
  'src/constants/routes.ts',
  'src/config/routeSecurity.ts',
  'src/config/featureRegistry.ts',
  'src/services/telemetryRedaction.ts',
  'src/config/adminCapabilityRegistry.ts',
]);

function escapeRegexLiteral(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const NON_APP_PREFIX_PATTERN = /^\/(?:api|v1|assets|fonts|__smoke)(?:\/|\?|#|$)/;
const INTERNAL_ROUTE_PREFIX_BRANCHES = [
  ...ROUTE_TOP_LEVEL_SEGMENTS.map(escapeRegexLiteral),
  'courses',
  'teacher-[a-z0-9-]+',
  'student-[a-z0-9-]+',
  'material-[a-z0-9-]+',
  'guest-[a-z0-9-]+',
];
const INTERNAL_APP_ROUTE_PATTERN = new RegExp(
  `^\\/(?:${INTERNAL_ROUTE_PREFIX_BRANCHES.join('|')})(?:\\/|\\?|#|$)`,
);

function isHardcodedRouteExemptFile(rel) {
  if (!rel) return false;
  if (HARDCODED_ROUTE_EXEMPT_FILES.has(rel)) return true;
  if (rel.startsWith('src/routes/') || rel.startsWith('src/test/')) return true;
  if (/(?:^|\/)__tests__\//.test(rel)) return true;
  if (/\.(?:test|spec|typecheck)\.[^/]+$/.test(rel)) return true;
  return false;
}

function isHardcodedAppRoute(raw, allowExactRoot) {
  if (typeof raw !== 'string') return false;
  if (!raw.startsWith('/') || raw.startsWith('//')) return false;
  if (NON_APP_PREFIX_PATTERN.test(raw)) return false;
  if (raw === '/') return Boolean(allowExactRoot);
  return INTERNAL_APP_ROUTE_PATTERN.test(raw);
}

function isGlobalRoot(node) {
  return Boolean(node && node.type === 'Identifier' && (node.name === 'window' || node.name === 'globalThis'));
}

function isLocationObject(node) {
  if (!node) return false;
  if (node.type === 'Identifier' && node.name === 'location') return true;
  if (
    node.type === 'MemberExpression'
    && !node.computed
    && isGlobalRoot(node.object)
    && node.property?.type === 'Identifier'
    && node.property.name === 'location'
  ) {
    return true;
  }
  return false;
}

function isLocationHrefTarget(node) {
  return Boolean(
    node
    && node.type === 'MemberExpression'
    && !node.computed
    && node.property?.type === 'Identifier'
    && node.property.name === 'href'
    && isLocationObject(node.object),
  );
}

function isLocationMethodCall(callee) {
  return Boolean(
    callee
    && callee.type === 'MemberExpression'
    && !callee.computed
    && callee.property?.type === 'Identifier'
    && (callee.property.name === 'assign' || callee.property.name === 'replace')
    && isLocationObject(callee.object),
  );
}

function isWindowOpenCall(callee) {
  return Boolean(
    callee
    && callee.type === 'MemberExpression'
    && !callee.computed
    && callee.property?.type === 'Identifier'
    && callee.property.name === 'open'
    && isGlobalRoot(callee.object),
  );
}

function isPathnameProperty(prop) {
  if (!prop || prop.type !== 'Property' || prop.computed) return false;
  if (prop.key?.type === 'Identifier' && prop.key.name === 'pathname') return true;
  if (prop.key?.type === 'Literal' && prop.key.value === 'pathname') return true;
  return false;
}

const TS_EXPRESSION_WRAPPERS = new Set([
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
  'TSTypeAssertion',
]);

const LEGACY_NAV_TARGETS = new Set([
  'src/hooks/useNavigation',
  'src/services/navigation.service',
]);

const LEGACY_NAV_SELF_EXEMPT = new Set([
  'src/hooks/useNavigation.ts',
  'src/services/navigation.service.ts',
]);

function extractStaticImportSpecifier(rawNode) {
  let node = rawNode;
  while (node && TS_EXPRESSION_WRAPPERS.has(node.type)) {
    node = node.expression;
  }
  if (!node) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TSLiteralType') return extractStaticImportSpecifier(node.literal);
  if (
    node.type === 'TemplateLiteral'
    && node.expressions.length === 0
    && node.quasis.length === 1
  ) {
    return node.quasis[0].value.cooked ?? node.quasis[0].value.raw ?? null;
  }
  return null;
}

function resolveLegacyNavigationTarget(relFile, rawSpecifier) {
  if (!relFile || typeof rawSpecifier !== 'string') return null;
  const clean = rawSpecifier.split(/[?#]/, 1)[0];
  let abs = null;
  if (clean.startsWith('./') || clean.startsWith('../')) {
    abs = path.resolve(REPO_ROOT, path.dirname(relFile), clean);
  } else if (clean.startsWith('@/')) {
    abs = path.resolve(REPO_ROOT, 'src', clean.slice(2));
  } else if (clean.startsWith('@hooks/')) {
    abs = path.resolve(REPO_ROOT, 'src/hooks', clean.slice('@hooks/'.length));
  } else if (clean.startsWith('@services/')) {
    abs = path.resolve(REPO_ROOT, 'src/services', clean.slice('@services/'.length));
  } else if (clean.startsWith('src/')) {
    abs = path.resolve(REPO_ROOT, clean);
  } else if (clean.startsWith('/src/')) {
    abs = path.resolve(REPO_ROOT, clean.slice(1));
  } else {
    return null;
  }
  return path
    .relative(REPO_ROOT, abs)
    .replaceAll('\\', '/')
    .replace(/\.(?:[cm]?[jt]sx?)$/, '');
}

function isLegacyNavigationExemptFile(rel) {
  if (!rel) return false;
  if (LEGACY_NAV_SELF_EXEMPT.has(rel)) return true;
  if (rel.startsWith('src/test/')) return true;
  if (/(?:^|\/)__tests__\//.test(rel)) return true;
  if (/\.(?:test|spec|typecheck)\.[^/]+$/.test(rel)) return true;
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

    'no-hardcoded-route-path': {
      meta: {
        type: 'problem',
        docs: {
          description: 'Require ROUTES.* or buildRoute(...) from src/constants/routes instead of hardcoded internal route strings in navigation sinks.',
        },
        schema: [],
      },
      create(context) {
        const rel = relPathFor(context);
        if (isHardcodedRouteExemptFile(rel)) return {};

        const linkComponentNames = new Set(['Link', 'NavLink', 'Navigate']);
        const appLinkComponentNames = new Set(['AppLink']);
        const useNavigateAliases = new Set(['useNavigate']);
        const useAppNavigateAliases = new Set(['useAppNavigate']);
        const navigateVarNames = new Set(['navigate']);
        const appNavigateFnNames = new Set();
        const appNavigateObjectNames = new Set();
        const routesObjectNames = new Set(['ROUTES']);
        const buildRouteFnNames = new Set(['buildRoute']);
        const reportedNodes = new Set();

        const reportHardcoded = (node, routeText) => {
          if (reportedNodes.has(node)) return;
          reportedNodes.add(node);
          context.report({
            node,
            message: `Avoid hardcoded internal route "${routeText}". Use ROUTES.* or buildRoute(...) from src/constants/routes instead.`,
          });
        };

        const reportRouteNameMisuse = (node, message) => {
          if (reportedNodes.has(node)) return;
          reportedNodes.add(node);
          context.report({ node, message });
        };

        const checkRouteNameExpr = (expr) => {
          if (!expr) return;
          if (expr.type === 'JSXExpressionContainer') {
            checkRouteNameExpr(expr.expression);
            return;
          }
          if (TS_EXPRESSION_WRAPPERS.has(expr.type)) {
            checkRouteNameExpr(expr.expression);
            return;
          }
          if (expr.type === 'Literal' && typeof expr.value === 'string') {
            if (isHardcodedAppRoute(expr.value, true)) {
              reportRouteNameMisuse(
                expr,
                `Avoid passing hardcoded path "${expr.value}" to AppLink/useAppNavigate. Pass a RouteName key (e.g. "LOGIN_PAGE") instead.`,
              );
            }
            return;
          }
          if (expr.type === 'TemplateLiteral') {
            for (let i = 0; i < expr.quasis.length; i += 1) {
              const quasi = expr.quasis[i];
              const text = quasi.value?.cooked ?? quasi.value?.raw ?? '';
              if (isHardcodedAppRoute(text, i === 0)) {
                reportRouteNameMisuse(
                  expr,
                  `Avoid passing hardcoded path template "${text}" to AppLink/useAppNavigate. Pass a RouteName key (e.g. "LOGIN_PAGE") instead.`,
                );
                return;
              }
            }
            return;
          }
          if (
            expr.type === 'MemberExpression'
            && !expr.computed
            && expr.object?.type === 'Identifier'
            && routesObjectNames.has(expr.object.name)
            && expr.property?.type === 'Identifier'
          ) {
            reportRouteNameMisuse(
              expr,
              `Pass the RouteName key "${expr.property.name}" instead of ${expr.object.name}.${expr.property.name} to AppLink/useAppNavigate.`,
            );
            return;
          }
          if (
            expr.type === 'CallExpression'
            && expr.callee?.type === 'Identifier'
            && buildRouteFnNames.has(expr.callee.name)
          ) {
            reportRouteNameMisuse(
              expr,
              'Do not pass buildRoute(...) to AppLink/useAppNavigate. Pass the RouteName key and params/options directly instead.',
            );
            return;
          }
          if (expr.type === 'ConditionalExpression') {
            checkRouteNameExpr(expr.consequent);
            checkRouteNameExpr(expr.alternate);
            return;
          }
          if (expr.type === 'LogicalExpression') {
            checkRouteNameExpr(expr.left);
            checkRouteNameExpr(expr.right);
            return;
          }
          if (expr.type === 'BinaryExpression' && expr.operator === '+') {
            checkRouteNameExpr(expr.left);
            checkRouteNameExpr(expr.right);
          }
        };

        const checkExpr = (expr, allowExactRoot) => {
          if (!expr) return;
          if (expr.type === 'JSXExpressionContainer') {
            checkExpr(expr.expression, allowExactRoot);
            return;
          }
          if (TS_EXPRESSION_WRAPPERS.has(expr.type)) {
            checkExpr(expr.expression, allowExactRoot);
            return;
          }
          if (expr.type === 'Literal' && typeof expr.value === 'string') {
            if (isHardcodedAppRoute(expr.value, allowExactRoot)) {
              reportHardcoded(expr, expr.value);
            }
            return;
          }
          if (expr.type === 'TemplateLiteral') {
            for (let i = 0; i < expr.quasis.length; i += 1) {
              const quasi = expr.quasis[i];
              const text = quasi.value?.cooked ?? quasi.value?.raw ?? '';
              if (isHardcodedAppRoute(text, i === 0 ? allowExactRoot : false)) {
                reportHardcoded(expr, text);
                return;
              }
            }
            return;
          }
          if (expr.type === 'ConditionalExpression') {
            checkExpr(expr.consequent, allowExactRoot);
            checkExpr(expr.alternate, allowExactRoot);
            return;
          }
          if (expr.type === 'LogicalExpression') {
            checkExpr(expr.left, allowExactRoot);
            checkExpr(expr.right, allowExactRoot);
            return;
          }
          if (expr.type === 'BinaryExpression' && expr.operator === '+') {
            checkExpr(expr.left, allowExactRoot);
            checkExpr(expr.right, false);
            return;
          }
          if (expr.type === 'ObjectExpression') {
            for (const prop of expr.properties) {
              if (isPathnameProperty(prop)) {
                checkExpr(prop.value, true);
              }
            }
          }
        };

        return {
          ImportDeclaration(node) {
            const source = typeof node.source?.value === 'string' ? node.source.value : '';
            if (source === 'react-router-dom') {
              for (const specifier of node.specifiers) {
                if (specifier.type !== 'ImportSpecifier') continue;
                const importedName = specifier.imported?.name;
                const localName = specifier.local?.name;
                if (!importedName || !localName) continue;
                if (importedName === 'Link' || importedName === 'NavLink' || importedName === 'Navigate') {
                  linkComponentNames.add(localName);
                } else if (importedName === 'useNavigate') {
                  useNavigateAliases.add(localName);
                }
              }
              return;
            }

            const isLocalOrAlias = source.startsWith('./') || source.startsWith('../') || source.startsWith('@/');
            if (!isLocalOrAlias) return;

            if (/\/AppLink(?:\.tsx?)?$/.test(source)) {
              for (const specifier of node.specifiers) {
                const localName = specifier.local?.name;
                if (!localName) continue;
                if (
                  specifier.type === 'ImportDefaultSpecifier'
                  || (specifier.type === 'ImportSpecifier' && specifier.imported?.name === 'AppLink')
                ) {
                  appLinkComponentNames.add(localName);
                }
              }
              return;
            }

            if (/\/useAppNavigate(?:\.ts)?$/.test(source)) {
              for (const specifier of node.specifiers) {
                const localName = specifier.local?.name;
                if (!localName) continue;
                if (
                  specifier.type === 'ImportDefaultSpecifier'
                  || (specifier.type === 'ImportSpecifier' && specifier.imported?.name === 'useAppNavigate')
                ) {
                  useAppNavigateAliases.add(localName);
                }
              }
              return;
            }

            if (/\/constants\/routes(?:\.ts)?$/.test(source)) {
              for (const specifier of node.specifiers) {
                if (specifier.type !== 'ImportSpecifier') continue;
                const importedName = specifier.imported?.name;
                const localName = specifier.local?.name;
                if (!importedName || !localName) continue;
                if (importedName === 'ROUTES') {
                  routesObjectNames.add(localName);
                } else if (importedName === 'buildRoute') {
                  buildRouteFnNames.add(localName);
                }
              }
            }
          },

          VariableDeclarator(node) {
            if (
              node.init?.type === 'CallExpression'
              && node.init.callee?.type === 'Identifier'
            ) {
              const calleeName = node.init.callee.name;
              if (node.id?.type === 'Identifier' && useNavigateAliases.has(calleeName)) {
                navigateVarNames.add(node.id.name);
                return;
              }
              if (useAppNavigateAliases.has(calleeName)) {
                if (node.id?.type === 'Identifier') {
                  appNavigateObjectNames.add(node.id.name);
                  return;
                }
                if (node.id?.type === 'ObjectPattern') {
                  for (const prop of node.id.properties) {
                    if (prop.type !== 'Property' || prop.computed) continue;
                    const keyName = prop.key?.type === 'Identifier'
                      ? prop.key.name
                      : prop.key?.type === 'Literal'
                        ? prop.key.value
                        : null;
                    if (
                      (keyName === 'navigateTo' || keyName === 'goBack')
                      && prop.value?.type === 'Identifier'
                    ) {
                      appNavigateFnNames.add(prop.value.name);
                    }
                  }
                }
              }
            }
          },

          CallExpression(node) {
            if (node.callee?.type === 'Identifier' && navigateVarNames.has(node.callee.name)) {
              checkExpr(node.arguments[0], true);
              return;
            }
            if (node.callee?.type === 'Identifier' && appNavigateFnNames.has(node.callee.name)) {
              checkRouteNameExpr(node.arguments[0]);
              return;
            }
            if (
              node.callee?.type === 'MemberExpression'
              && !node.callee.computed
              && node.callee.object?.type === 'Identifier'
              && appNavigateObjectNames.has(node.callee.object.name)
              && node.callee.property?.type === 'Identifier'
              && (node.callee.property.name === 'navigateTo' || node.callee.property.name === 'goBack')
            ) {
              checkRouteNameExpr(node.arguments[0]);
              return;
            }
            if (isLocationMethodCall(node.callee) || isWindowOpenCall(node.callee)) {
              checkExpr(node.arguments[0], true);
            }
          },

          JSXAttribute(node) {
            if (node.name?.type !== 'JSXIdentifier' || node.name.name !== 'to') return;
            const opening = node.parent;
            if (opening?.type !== 'JSXOpeningElement' || opening.name?.type !== 'JSXIdentifier') {
              return;
            }
            if (linkComponentNames.has(opening.name.name)) {
              checkExpr(node.value, true);
            } else if (appLinkComponentNames.has(opening.name.name)) {
              checkRouteNameExpr(node.value);
            }
          },

          AssignmentExpression(node) {
            if (isLocationHrefTarget(node.left)) {
              checkExpr(node.right, true);
            }
          },
        };
      },
    },

    'no-legacy-use-navigation': {
      meta: {
        type: 'problem',
        docs: {
          description: 'Forbid new imports of legacy useNavigation or navigation.service outside the downward-only ratchet allowlist.',
        },
        schema: [
          {
            type: 'object',
            properties: {
              ignoreRatchet: { type: 'boolean' },
            },
            additionalProperties: false,
          },
        ],
      },
      create(context) {
        const rel = relPathFor(context);
        if (isLegacyNavigationExemptFile(rel)) return {};
        const ignoreRatchet = context.options[0]?.ignoreRatchet === true;
        if (!ignoreRatchet && isRatcheted('no-legacy-use-navigation', context)) return {};

        const checkSourceNode = (sourceNode) => {
          const specifier = extractStaticImportSpecifier(sourceNode);
          if (!specifier) return;
          const target = resolveLegacyNavigationTarget(rel, specifier);
          if (!target || !LEGACY_NAV_TARGETS.has(target)) return;
          context.report({
            node: sourceNode,
            message:
              'Legacy navigation import ({{target}}) is forbidden in non-ratcheted files. Use useAppNavigate() from @/hooks/useAppNavigate or <AppLink> from @/components/navigation/AppLink.',
            data: { target },
          });
        };

        return {
          ImportDeclaration(node) {
            checkSourceNode(node.source);
          },
          ExportNamedDeclaration(node) {
            if (node.source) checkSourceNode(node.source);
          },
          ExportAllDeclaration(node) {
            checkSourceNode(node.source);
          },
          ImportExpression(node) {
            checkSourceNode(node.source);
          },
          TSImportType(node) {
            checkSourceNode(node.source ?? node.argument);
          },
          TSImportEqualsDeclaration(node) {
            if (node.moduleReference?.type === 'TSExternalModuleReference') {
              checkSourceNode(node.moduleReference.expression);
            }
          },
          CallExpression(node) {
            if (
              node.callee?.type === 'Identifier'
              && node.callee.name === 'require'
              && node.arguments.length === 1
            ) {
              checkSourceNode(node.arguments[0]);
            }
          },
        };
      },
    },
  },
};

export default luyentapPlugin;
