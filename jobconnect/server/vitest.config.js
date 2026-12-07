import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    environment: 'node',
    fileParallelism: false,
    testTimeout: 20000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL || 'postgres://jobconnect:jobconnect@127.0.0.1:5433/jobconnect_test',
      UPLOAD_DIR: './storage/test-resumes',
    },
  },
});
