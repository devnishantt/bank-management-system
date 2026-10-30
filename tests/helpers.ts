import request from "supertest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";

export const app = createApp();
export const api = () => request(app);

export const PASSWORD = "Correct-Horse-42";

/** Wipe every table between tests; CASCADE handles the foreign keys. */
export async function resetDb() {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "LedgerEntry", "Transaction", "Account", "RefreshToken", "AuditLog", "User" RESTART IDENTITY CASCADE',
  );
}

let counter = 0;

export async function registerUser(name = "Test User") {
  const email = `user${++counter}-${Date.now()}@example.com`;
  const res = await api().post("/api/v1/auth/register").send({ email, password: PASSWORD, fullName: name }).expect(201);
  return {
    id: res.body.user.id as string,
    email,
    token: res.body.accessToken as string,
    cookie: res.headers["set-cookie"] as unknown as string[],
  };
}

export async function makeAdmin(user: { id: string; email: string }) {
  await prisma.user.update({ where: { id: user.id }, data: { role: "ADMIN" } });
  const res = await api().post("/api/v1/auth/login").send({ email: user.email, password: PASSWORD }).expect(200);
  return res.body.accessToken as string;
}

export async function openAccount(token: string, type: "SAVINGS" | "CHECKING" = "SAVINGS") {
  const res = await api().post("/api/v1/accounts").set("Authorization", `Bearer ${token}`).send({ type }).expect(201);
  return res.body.account as { id: string; number: string; balance: { minor: string } };
}

export function deposit(token: string, accountId: string, amount: string) {
  return api().post("/api/v1/transactions/deposit").set("Authorization", `Bearer ${token}`).send({ accountId, amount });
}

export async function balanceOf(accountId: string): Promise<bigint> {
  const account = await prisma.account.findUniqueOrThrow({ where: { id: accountId } });
  return account.balance;
}
