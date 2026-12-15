import { cloudflareTest } from '@cloudflare/vitest-pool-workers';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest({
      remoteBindings: false,
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: {
          UPLOAD_GRANT_SECRET: 'TEST_ONLY_NOT_A_SECRET',
        },
        serviceBindings: {
          THCS_GEMMA: async () => Response.json({ error: 'unavailable' }, { status: 503 }),
        },
      },
    }),
  ],
  test: {
    include: ['test/upload-worker-security.test.js'],
  },
});
