import { execSync } from "node:child_process";

/** Bring the test database up to the latest migration once, before any test file runs. */
export default function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgresql://bank:bank@localhost:5432/bank_test";
  execSync("npx prisma migrate deploy", {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: url },
  });
}
