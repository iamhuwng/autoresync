import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';

const emulatorTestPattern = /[\\/].+\.emulator\.test\.(ts|tsx|js|jsx)$/u;
const isExplicitEmulatorTestRun = process.argv.some((arg) => emulatorTestPattern.test(arg));
const defaultExclude = ['node_modules', 'dist', '.idea', '.git', '.cache'];
const enableFileParallelism = process.env.VITEST_FILE_PARALLELISM !== 'false';
const configuredWorkerCount = Number.parseInt(process.env.VITEST_MAX_WORKERS ?? '2', 10);
const maxWorkers = Number.isFinite(configuredWorkerCount) && configuredWorkerCount > 0
  ? configuredWorkerCount
  : 2;

const jsdomInclude = [
  'src/**/*.{test,spec}.{tsx,jsx}',
  'src/hooks/**/*.{test,spec}.{ts,js}',
  'src/components/**/*.{test,spec}.{ts,js}',
  'src/pages/**/*.{test,spec}.{ts,js}',
  'src/core/platform/**/*.{test,spec}.{ts,js}',
  'src/services/navigation.service.test.ts',
  'src/services/studentResume.service.test.ts',
  'src/services/file-extractor/**/*.test.ts',
  'src/services/r2UploadClient.test.ts',
  'src/services/reportingService.test.ts',
  'src/services/sessionManager.lifecycle.test.ts',
  'src/services/studentHomeLayoutPreference.service.test.ts',
  'src/services/studentViewState.service.test.ts',
  'src/services/courseAnnouncementService.test.ts',
  'src/services/listening-v2/import/listeningV2ImportP2B.test.ts',
  'src/__tests__/services/resultsService.test.ts',
  'src/__tests__/services/sessionAccess.test.ts',
  'src/utils/errorHandling.test.ts',
];

const emulatorExclude = isExplicitEmulatorTestRun
  ? []
  : ['src/**/*.emulator.test.{ts,tsx,js,jsx}'];

const testFirebaseEnv = {
  VITE_FIREBASE_API_KEY: process.env.VITE_FIREBASE_API_KEY || 'test-firebase-api-key',
  VITE_FIREBASE_AUTH_DOMAIN: process.env.VITE_FIREBASE_AUTH_DOMAIN || 'demo.firebaseapp.com',
  VITE_FIREBASE_DATABASE_URL: process.env.VITE_FIREBASE_DATABASE_URL || 'https://demo.firebaseio.com',
  VITE_FIREBASE_PROJECT_ID: process.env.VITE_FIREBASE_PROJECT_ID || 'demo-project',
  VITE_FIREBASE_STORAGE_BUCKET: process.env.VITE_FIREBASE_STORAGE_BUCKET || 'demo.appspot.com',
  VITE_FIREBASE_MESSAGING_SENDER_ID: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '1234567890',
  VITE_FIREBASE_APP_ID: process.env.VITE_FIREBASE_APP_ID || '1:1234567890:web:abc123',
};

const sharedResolve = {
  alias: {
    '@': path.resolve(__dirname, './src'),
    '@components': path.resolve(__dirname, './src/components'),
    '@pages': path.resolve(__dirname, './src/pages'),
    '@services': path.resolve(__dirname, './src/services'),
    '@hooks': path.resolve(__dirname, './src/hooks'),
  },
};

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  test: {
    globals: true,
    testTimeout: 30000,
    hookTimeout: 30000,
    fileParallelism: enableFileParallelism,
    maxWorkers,
    minWorkers: 1,
    env: testFirebaseEnv,
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          css: false,
          include: ['src/**/*.{test,spec}.{ts,js}'],
          exclude: [...defaultExclude, ...emulatorExclude, ...jsdomInclude],
        },
      },
      {
        extends: true,
        test: {
          name: 'jsdom',
          environment: 'jsdom',
          css: true,
          setupFiles: path.join(import.meta.dirname, 'src/__tests__/setup.ts'),
          include: jsdomInclude,
          exclude: [...defaultExclude, ...emulatorExclude],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: [
        'node_modules/',
        'src/__tests__/',
        '**/*.spec.ts',
        '**/*.test.tsx',
        '**/*.config.*',
      ],
    },
  },
  resolve: sharedResolve,
});
