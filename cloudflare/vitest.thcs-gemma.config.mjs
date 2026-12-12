import { cloudflareTest } from '@cloudflare/vitest-pool-workers';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest({
      remoteBindings: false,
      wrangler: { configPath: './wrangler.thcs-gemma.jsonc' },
    }),
  ],
  test: {
    include: [
      'test/thcs-gemma-worker.test.ts',
      'test/ai-gateway-*.test.ts',
      'test/ai-quota-ledger*.test.ts',
    ],
    fileParallelism: false,
    maxWorkers: 1,
  },
});
