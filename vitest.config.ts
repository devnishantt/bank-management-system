import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globalSetup: ["tests/setup/global.ts"],
    // Integration tests share one database, so files run one at a time.
    fileParallelism: false,
    maxWorkers: 1,
    testTimeout: 20_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: "test",
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://bank:bank@localhost:5432/bank_test",
      JWT_ACCESS_SECRET: "test-access-secret-0123456789abcdef0123456789",
      BCRYPT_ROUNDS: "4",
    },
  },
});
