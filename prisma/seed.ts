/**
 * Development seed: one admin and two demo customers with a little history.
 * Safe to run more than once — users are upserted and every money movement
 * goes through the real service with a fixed Idempotency-Key, so a rerun
 * replays instead of moving money twice.
 */
import bcrypt from "bcrypt";
import { env, isProduction } from "../src/config/env.js";
import type { Role } from "../src/generated/prisma/client.js";
import { parseAmount } from "../src/lib/money.js";
import { prisma } from "../src/lib/prisma.js";
import { openAccount } from "../src/modules/accounts/accounts.service.js";
import { deposit, transfer, withdraw } from "../src/modules/transactions/transactions.service.js";

if (isProduction) {
  throw new Error("Refusing to seed demo data in production");
}

const adminPassword = process.env.SEED_ADMIN_PASSWORD;
if (!adminPassword || adminPassword.length < 12) {
  throw new Error("Set SEED_ADMIN_PASSWORD (at least 12 characters) before seeding");
}
const demoPassword = process.env.SEED_DEMO_PASSWORD ?? "Demo-Password-123";

async function upsertUser(email: string, fullName: string, password: string, role: Role) {
  const passwordHash = await bcrypt.hash(password, env.BCRYPT_ROUNDS);
  return prisma.user.upsert({
    where: { email },
    update: { fullName, role },
    create: { email, fullName, passwordHash, role },
  });
}

async function firstAccount(userId: string, type: "SAVINGS" | "CHECKING") {
  const existing = await prisma.account.findFirst({ where: { userId, type }, orderBy: { createdAt: "asc" } });
  if (existing) return existing;
  const opened = await openAccount(userId, type);
  return prisma.account.findUniqueOrThrow({ where: { id: opened.id } });
}

const rupees = (value: string) => parseAmount(value)!;

async function main() {
  const admin = await upsertUser("admin@bank.local", "Bank Administrator", adminPassword!, "ADMIN");
  const alice = await upsertUser("alice@bank.local", "Alice Sharma", demoPassword, "CUSTOMER");
  const bob = await upsertUser("bob@bank.local", "Bob Verma", demoPassword, "CUSTOMER");

  const aliceSavings = await firstAccount(alice.id, "SAVINGS");
  const aliceChecking = await firstAccount(alice.id, "CHECKING");
  const bobSavings = await firstAccount(bob.id, "SAVINGS");

  const asAlice = (key: string) => ({ actor: { id: alice.id, role: alice.role }, idempotencyKey: `seed-${key}` });
  const asBob = (key: string) => ({ actor: { id: bob.id, role: bob.role }, idempotencyKey: `seed-${key}` });

  await deposit(asAlice("alice-salary"), { accountId: aliceSavings.id, amount: rupees("85000.00"), description: "Salary" });
  await deposit(asBob("bob-opening"), { accountId: bobSavings.id, amount: rupees("12000.00"), description: "Opening deposit" });
  await transfer(asAlice("alice-to-checking"), {
    fromAccountId: aliceSavings.id,
    toAccountNumber: aliceChecking.number,
    amount: rupees("15000.00"),
    description: "Monthly budget",
  });
  await transfer(asAlice("alice-to-bob-rent"), {
    fromAccountId: aliceChecking.id,
    toAccountNumber: bobSavings.number,
    amount: rupees("9500.50"),
    description: "Rent share",
  });
  await withdraw(asBob("bob-atm"), { accountId: bobSavings.id, amount: rupees("2000.00"), description: "ATM" });

  console.log("Seeded:");
  console.log(`  admin  admin@bank.local  (password from SEED_ADMIN_PASSWORD)  id=${admin.id}`);
  console.log(`  alice  alice@bank.local  savings ${aliceSavings.number}, checking ${aliceChecking.number}`);
  console.log(`  bob    bob@bank.local    savings ${bobSavings.number}`);
  console.log(`  demo customer password: ${process.env.SEED_DEMO_PASSWORD ? "(from SEED_DEMO_PASSWORD)" : demoPassword}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
