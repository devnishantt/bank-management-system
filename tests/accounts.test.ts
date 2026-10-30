import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { isValidAccountNumber } from "../src/lib/accountNumber.js";
import { prisma } from "../src/lib/prisma.js";
import { api, deposit, openAccount, registerUser, resetDb } from "./helpers.js";

describe("accounts", () => {
  beforeEach(resetDb);
  afterAll(() => prisma.$disconnect());

  it("opens an account with a valid number and a zero balance", async () => {
    const user = await registerUser();
    const account = await openAccount(user.token, "CHECKING");
    expect(isValidAccountNumber(account.number)).toBe(true);
    expect(account.number.startsWith("1001")).toBe(true);
    expect(account.balance).toEqual({ minor: "0", formatted: "0.00", currency: "INR" });
  });

  it("limits a customer to five open accounts", async () => {
    const user = await registerUser();
    for (let i = 0; i < 5; i++) await openAccount(user.token);
    const res = await api().post("/api/v1/accounts").set("Authorization", `Bearer ${user.token}`).send({ type: "SAVINGS" });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("ACCOUNT_LIMIT");
  });

  it("lists only the caller's accounts and hides other people's behind a 404", async () => {
    const alice = await registerUser("Alice");
    const bob = await registerUser("Bob");
    const aliceAccount = await openAccount(alice.token);
    await openAccount(bob.token);

    const list = await api().get("/api/v1/accounts").set("Authorization", `Bearer ${alice.token}`).expect(200);
    expect(list.body.accounts).toHaveLength(1);

    const peek = await api().get(`/api/v1/accounts/${aliceAccount.id}`).set("Authorization", `Bearer ${bob.token}`);
    expect(peek.status).toBe(404);
  });

  it("pages through the statement newest first with a cursor", async () => {
    const user = await registerUser();
    const account = await openAccount(user.token);
    for (const amount of ["10.00", "20.00", "30.00"]) {
      await deposit(user.token, account.id, amount).expect(201);
    }

    const auth = { Authorization: `Bearer ${user.token}` };
    const page1 = await api().get(`/api/v1/accounts/${account.id}/statement?limit=2`).set(auth).expect(200);
    expect(page1.body.entries.map((e: { amount: { formatted: string } }) => e.amount.formatted)).toEqual(["30.00", "20.00"]);
    expect(page1.body.entries[0].balanceAfter.formatted).toBe("60.00");
    expect(page1.body.nextCursor).toEqual(expect.any(String));

    const page2 = await api()
      .get(`/api/v1/accounts/${account.id}/statement?limit=2&cursor=${page1.body.nextCursor}`)
      .set(auth)
      .expect(200);
    expect(page2.body.entries).toHaveLength(1);
    expect(page2.body.entries[0].amount.formatted).toBe("10.00");
    expect(page2.body.nextCursor).toBeNull();
  });
});
