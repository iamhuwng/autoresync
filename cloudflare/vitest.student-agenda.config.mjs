import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const dir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: dir,
  test: {
    environment: 'node',
    include: [
      'test/student-agenda-object.test.ts',
      'test/teacher-schedule.test.ts',
      'test/class-schedule-attendance.test.ts',
      'test/student-agenda-rules.test.ts',
      ...(process.env.FIREBASE_DATABASE_EMULATOR_HOST ? ['test/student-agenda-rules.emulator.test.ts'] : []),
    ],
    fileParallelism: false,
    maxWorkers: 1,
  },
  resolve: {
    alias: {
      '@': path.resolve(dir, '../src'),
    },
  },
});
