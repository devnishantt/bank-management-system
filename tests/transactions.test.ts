import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { api, balanceOf, deposit, openAccount, registerUser, resetDb } from "./helpers.js";

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/** Sum of credits minus debits over the whole ledger must equal the sum of balances. */
async function assertLedgerBalances() {
  const [ledger] = await prisma.$queryRaw<{ net: bigint | null }[]>`
    SELECT SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE -amount END)::bigint AS net FROM "LedgerEntry"`;
  const [accounts] = await prisma.$queryRaw<{ total: bigint | null }[]>`SELECT SUM(balance)::bigint AS total FROM "Account"`;
  expect(ledger?.net ?? 0n).toBe(accounts?.total ?? 0n);
}

describe("transactions", () => {
  beforeEach(resetDb);
  afterAll(() => prisma.$disconnect());

  it("deposits and withdraws using exact minor units", async () => {
    const user = await registerUser();
    const account = await openAccount(user.token);

    const dep = await deposit(user.token, account.id, "1250.75").expect(201);
    expect(dep.body.transaction.type).toBe("DEPOSIT");
    expect(dep.body.transaction.entries[0].balanceAfter).toEqual({ minor: "125075", formatted: "1250.75", currency: "INR" });

    await api()
      .post("/api/v1/transactions/withdraw")
      .set(bearer(user.token))
      .send({ accountId: account.id, amount: "0.75" })
      .expect(201);
    expect(await balanceOf(account.id)).toBe(125000n);
    await assertLedgerBalances();
  });

  it("rejects bad amounts before touching the database", async () => {
    const user = await registerUser();
    const account = await openAccount(user.token);
    for (const amount of ["0", "-5", "1.005", "abc", "1e3"]) {
      const res = await deposit(user.token, account.id, amount);
      expect(res.status, `amount ${amount}`).toBe(400);
    }
    expect(await prisma.transaction.count()).toBe(0);
  });

  it("refuses to overdraw and leaves the balance untouched", async () => {
    const user = await registerUser();
    const account = await openAccount(user.token);
    await deposit(user.token, account.id, "100.00").expect(201);

    const res = await api()
      .post("/api/v1/transactions/withdraw")
      .set(bearer(user.token))
      .send({ accountId: account.id, amount: "100.01" });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("INSUFFICIENT_FUNDS");
    expect(await balanceOf(account.id)).toBe(10000n);
    expect(await prisma.transaction.count()).toBe(1);
  });

  it("transfers between customers and masks the other side", async () => {
    const alice = await registerUser("Alice");
    const bob = await registerUser("Bob");
    const from = await openAccount(alice.token);
    const to = await openAccount(bob.token);
    await deposit(alice.token, from.id, "500.00").expect(201);

    const res = await api()
      .post("/api/v1/transactions/transfer")
      .set(bearer(alice.token))
      .send({ fromAccountId: from.id, toAccountNumber: to.number, amount: "120.50", description: "Dinner" })
      .expect(201);

    expect(res.body.transaction.entries).toHaveLength(1); // Alice only sees her own leg
    expect(res.body.transaction.entries[0].counterparty).toBe(`XXXXXXXX${to.number.slice(-4)}`);
    expect(await balanceOf(from.id)).toBe(37950n);
    expect(await balanceOf(to.id)).toBe(12050n);

    // Bob can read the transfer too, but only his credit leg.
    const seen = await api().get(`/api/v1/transactions/${res.body.transaction.id}`).set(bearer(bob.token)).expect(200);
    expect(seen.body.transaction.entries[0].direction).toBe("CREDIT");
    await assertLedgerBalances();
  });

  it("does not let a customer move money out of someone else's account", async () => {
    const alice = await registerUser("Alice");
    const mallory = await registerUser("Mallory");
    const aliceAccount = await openAccount(alice.token);
    const malloryAccount = await openAccount(mallory.token);
    await deposit(alice.token, aliceAccount.id, "100.00").expect(201);

    const res = await api()
      .post("/api/v1/transactions/transfer")
      .set(bearer(mallory.token))
      .send({ fromAccountId: aliceAccount.id, toAccountNumber: malloryAccount.number, amount: "50.00" });
    expect(res.status).toBe(404);
    expect(await balanceOf(aliceAccount.id)).toBe(10000n);

    const withdraw = await api()
      .post("/api/v1/transactions/withdraw")
      .set(bearer(mallory.token))
      .send({ accountId: aliceAccount.id, amount: "1.00" });
    expect(withdraw.status).toBe(404);
  });

  it("rejects transfers to the same account and to unknown numbers", async () => {
    const user = await registerUser();
    const account = await openAccount(user.token);
    await deposit(user.token, account.id, "10.00").expect(201);

    const same = await api()
      .post("/api/v1/transactions/transfer")
      .set(bearer(user.token))
      .send({ fromAccountId: account.id, toAccountNumber: account.number, amount: "1.00" });
    expect(same.status).toBe(400);
    expect(same.body.error.code).toBe("SAME_ACCOUNT");

    const badLuhn = await api()
      .post("/api/v1/transactions/transfer")
      .set(bearer(user.token))
      .send({ fromAccountId: account.id, toAccountNumber: "100100000000", amount: "1.00" });
    expect(badLuhn.status).toBe(400);
  });

  it("never overdraws under concurrent withdrawals", async () => {
    const user = await registerUser();
    const account = await openAccount(user.token);
    await deposit(user.token, account.id, "100.00").expect(201);

    // Ten parallel withdrawals of 30.00 against 100.00: exactly three can succeed.
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        api().post("/api/v1/transactions/withdraw").set(bearer(user.token)).send({ accountId: account.id, amount: "30.00" }),
      ),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 201)).toHaveLength(3);
    expect(statuses.filter((s) => s === 422)).toHaveLength(7);
    expect(await balanceOf(account.id)).toBe(1000n);
    await assertLedgerBalances();
  });

  it("does not deadlock or lose money when transfers cross in both directions", async () => {
    const alice = await registerUser("Alice");
    const bob = await registerUser("Bob");
    const a = await openAccount(alice.token);
    const b = await openAccount(bob.token);
    await deposit(alice.token, a.id, "1000.00").expect(201);
    await deposit(bob.token, b.id, "1000.00").expect(201);

    const send = (token: string, fromAccountId: string, toAccountNumber: string) =>
      api().post("/api/v1/transactions/transfer").set(bearer(token)).send({ fromAccountId, toAccountNumber, amount: "10.00" });

    const results = await Promise.all(
      Array.from({ length: 16 }, (_, i) => (i % 2 === 0 ? send(alice.token, a.id, b.number) : send(bob.token, b.id, a.number))),
    );
    expect(results.every((r) => r.status === 201)).toBe(true);
    expect((await balanceOf(a.id)) + (await balanceOf(b.id))).toBe(200000n);
    expect(await balanceOf(a.id)).toBe(100000n);
    await assertLedgerBalances();
  });

  describe("Idempotency-Key", () => {
    it("replays the original result instead of moving money twice", async () => {
      const user = await registerUser();
      const account = await openAccount(user.token);
      const send = () =>
        api()
          .post("/api/v1/transactions/deposit")
          .set(bearer(user.token))
          .set("Idempotency-Key", "deposit-key-0001")
          .send({ accountId: account.id, amount: "75.00" });

      const first = await send().expect(201);
      const retry = await send().expect(200);
      expect(retry.headers["idempotent-replayed"]).toBe("true");
      expect(retry.body.transaction.id).toBe(first.body.transaction.id);
      expect(await balanceOf(account.id)).toBe(7500n);
    });

    it("refuses to reuse a key for a different request", async () => {
      const user = await registerUser();
      const account = await openAccount(user.token);
      const send = (amount: string) =>
        api()
          .post("/api/v1/transactions/deposit")
          .set(bearer(user.token))
          .set("Idempotency-Key", "deposit-key-0002")
          .send({ accountId: account.id, amount });

      await send("10.00").expect(201);
      const reused = await send("99.00");
      expect(reused.status).toBe(422);
      expect(reused.body.error.code).toBe("IDEMPOTENCY_KEY_REUSED");
      expect(await balanceOf(account.id)).toBe(1000n);
    });

    it("applies a burst of retries with the same key exactly once", async () => {
      const user = await registerUser();
      const account = await openAccount(user.token);
      const results = await Promise.all(
        Array.from({ length: 6 }, () =>
          api()
            .post("/api/v1/transactions/deposit")
            .set(bearer(user.token))
            .set("Idempotency-Key", "deposit-burst-01")
            .send({ accountId: account.id, amount: "5.00" }),
        ),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(results.filter((r) => r.status === 200)).toHaveLength(5);
      expect(new Set(results.map((r) => r.body.transaction.id)).size).toBe(1);
      expect(await balanceOf(account.id)).toBe(500n);
    });

    it("rejects malformed keys", async () => {
      const user = await registerUser();
      const account = await openAccount(user.token);
      const res = await api()
        .post("/api/v1/transactions/deposit")
        .set(bearer(user.token))
        .set("Idempotency-Key", "bad key!")
        .send({ accountId: account.id, amount: "5.00" });
      expect(res.status).toBe(400);
    });
  });
});
