import { cloudflareTest } from '@cloudflare/vitest-pool-workers';
import { configDefaults, defineConfig } from 'vitest/config';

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
    include: ['__tests__/**/*.test.js', 'test/**/*.test.ts', 'src/upload-worker/**/*.test.ts'],
    exclude: [
      ...configDefaults.exclude,
      'test/**/*.emulator.test.ts',
      'test/thcs-gemma-worker.test.ts',
      'test/ai-gateway-*.test.ts',
      'test/ai-quota-ledger*.test.ts',
      'test/external-notifications*.test.ts',
      'test/student-agenda-*.test.ts',
      'test/teacher-schedule.test.ts',
      'test/class-schedule-attendance.test.ts',
      'test/result-handles-worker.test.ts',
    ],
    deps: {
      optimizer: {
        ssr: {
          enabled: true,
          include: ['pdf-lib', 'pako', '@pdf-lib/standard-fonts', '@pdf-lib/upng'],
        },
      },
    },
  },
});
