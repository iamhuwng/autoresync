import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: [
      'scripts/__tests__/gemini-relay.test.ts',
      'scripts/__tests__/prd0062-ticket20a-override-proxy.test.mjs',
      'scripts/__tests__/purge-retired-materials.test.ts',
      'scripts/__tests__/retired-material-inventory.test.ts',
      'scripts/__tests__/verify-reading-v2-spare-corpus.test.mjs',
    ],
    exclude: ['node_modules', 'dist', '.idea', '.git', '.cache'],
    fileParallelism: false,
    maxWorkers: 1,
    minWorkers: 1,
  },
});
