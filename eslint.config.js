import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'
import luyentapPlugin from './scripts/eslint-plugin-luyentap.mjs'

const sharedGlobals = {
  ...globals.browser,
  ...globals.node,
  ...globals.serviceworker,
  ...globals.es2021,
  ...globals.vitest,
}

const parserOptions = {
  ecmaVersion: 'latest',
  ecmaFeatures: { jsx: true },
  sourceType: 'module',
}

const baselineRules = {
  '@typescript-eslint/no-unused-vars': 'off',
  'no-async-promise-executor': 'off',
  'no-case-declarations': 'off',
  'no-constant-binary-expression': 'off',
  'no-control-regex': 'off',
  'no-empty': 'off',
  'no-empty-pattern': 'off',
  'no-extra-boolean-cast': 'off',
  'no-irregular-whitespace': 'off',
  'no-misleading-character-class': 'off',
  'no-prototype-builtins': 'off',
  'no-redeclare': 'off',
  'no-regex-spaces': 'off',
  'no-undef': 'off',
  'no-unexpected-multiline': 'off',
  'no-unused-vars': 'off',
  'no-unreachable': 'off',
  'no-useless-escape': 'off',
  'react-hooks/exhaustive-deps': 'off',
  'react-hooks/rules-of-hooks': 'off',
  'react-refresh/only-export-components': 'off',
}

const plugins = {
  '@typescript-eslint': tseslint.plugin,
  'react-hooks': reactHooks,
  'react-refresh': reactRefresh,
}

export default defineConfig([
  globalIgnores([
    'artifacts/**',
    'book-pdf-preview/**',
    'cloudflare/.wrangler/**',
    'coverage/**',
    'dist/**',
    'dist-spare/**',
    'dist-zalo/**',
    'functions/lib/**',
    'logs/**',
    'node_modules/**',
    'output/**',
    'tmp/**',
    '**/*.backup.*',
  ]),
  {
    linterOptions: {
      reportUnusedDisableDirectives: 'off',
    },
  },
  {
    files: ['**/*.{js,jsx,cjs,mjs}'],
    extends: [
      js.configs.recommended,
    ],
    plugins,
    languageOptions: {
      ecmaVersion: 2020,
      globals: sharedGlobals,
      parserOptions,
    },
    rules: baselineRules,
  },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
    ],
    plugins,
    languageOptions: {
      ecmaVersion: 2020,
      globals: sharedGlobals,
      parser: tseslint.parser,
      parserOptions,
    },
    rules: {
      ...baselineRules,
    },
  },

  {
    files: ['src/**/listening-v2/**/*.{ts,tsx}', 'cloudflare/src/upload-worker/listening-v2-*.ts'],
    ignores: ['**/*.test.*', '**/*.spec.*', '**/__tests__/**'],
    rules: {
      'max-lines': ['warn', { max: 550, skipBlankLines: true, skipComments: true }],
      'max-lines-per-function': ['warn', { max: 120, skipBlankLines: true, skipComments: true }],
    },
  },
  {
    files: ['src/**/*.{js,jsx,ts,tsx}'],
    ignores: ['**/*.test.*', '**/*.spec.*', '**/__tests__/**', 'src/test/**'],
    plugins: {
      luyentap: luyentapPlugin,
    },
    rules: {
      'luyentap/no-mantine-imports': 'error',
      'luyentap/no-dangerously-set-inner-html': 'error',
      'luyentap/no-duplicate-toast-container': 'error',
      'luyentap/no-browser-dialogs': 'error',
      'luyentap/no-direct-browser-storage': 'error',
      'luyentap/no-direct-use-navigate': 'error',
      'luyentap/no-direct-window-size': 'error',
      'luyentap/no-hardcoded-feature-id': 'error',
      'luyentap/no-direct-notifications-rtdb-write': 'error',
      'luyentap/no-raw-student-session-route': 'error',
      'luyentap/no-users-teacher-student-done': 'error',
      'luyentap/no-tailwind-import': 'error',
      'luyentap/no-legacy-student-shell-imports': 'error',
      'luyentap/prefer-with-restore-guard': 'error',
    },
  },
])
