import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    exclude: ['dist/**', 'node_modules/**'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: { SIM_DATABASE_URL: 'postgresql://cm:cm_dev@localhost:5434/cm_test', NODE_ENV: 'test', LOG_LEVEL: 'silent' },
  },
});
