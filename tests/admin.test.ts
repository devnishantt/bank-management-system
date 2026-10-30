import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { api, deposit, makeAdmin, openAccount, registerUser, resetDb } from "./helpers.js";

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

describe("admin", () => {
  beforeEach(resetDb);
  afterAll(() => prisma.$disconnect());

  it("is closed to customers", async () => {
    const customer = await registerUser();
    await api().get("/api/v1/admin/users").expect(401);
    const res = await api().get("/api/v1/admin/users").set(bearer(customer.token));
    expect(res.status).toBe(403);
  });

  it("lists users with their account counts", async () => {
    const adminUser = await registerUser("Admin");
    const adminToken = await makeAdmin(adminUser);
    const customer = await registerUser("Customer");
    await openAccount(customer.token);
    await openAccount(customer.token);

    const res = await api().get("/api/v1/admin/users?limit=10").set(bearer(adminToken)).expect(200);
    expect(res.body.total).toBe(2);
    const row = res.body.users.find((u: { id: string }) => u.id === customer.id);
    expect(row.accountCount).toBe(2);
    expect(row).not.toHaveProperty("passwordHash");
  });

  it("freezes an account so no money moves, then unfreezes it", async () => {
    const adminToken = await makeAdmin(await registerUser("Admin"));
    const customer = await registerUser("Customer");
    const account = await openAccount(customer.token);
    await deposit(customer.token, account.id, "50.00").expect(201);

    const frozen = await api()
      .post(`/api/v1/admin/accounts/${account.id}/freeze`)
      .set(bearer(adminToken))
      .send({ reason: "Suspicious activity" })
      .expect(200);
    expect(frozen.body.account.status).toBe("FROZEN");

    const blocked = await api()
      .post("/api/v1/transactions/withdraw")
      .set(bearer(customer.token))
      .send({ accountId: account.id, amount: "10.00" });
    expect(blocked.status).toBe(422);
    expect(blocked.body.error.code).toBe("ACCOUNT_NOT_ACTIVE");

    const again = await api()
      .post(`/api/v1/admin/accounts/${account.id}/freeze`)
      .set(bearer(adminToken))
      .send({ reason: "Twice" });
    expect(again.status).toBe(409);

    await api()
      .post(`/api/v1/admin/accounts/${account.id}/unfreeze`)
      .set(bearer(adminToken))
      .send({ reason: "Cleared by review" })
      .expect(200);
    await api()
      .post("/api/v1/transactions/withdraw")
      .set(bearer(customer.token))
      .send({ accountId: account.id, amount: "10.00" })
      .expect(201);
  });

  it("records every action in the audit log and lets admins filter it", async () => {
    const adminToken = await makeAdmin(await registerUser("Admin"));
    const customer = await registerUser("Customer");
    const account = await openAccount(customer.token);
    await api()
      .post(`/api/v1/admin/accounts/${account.id}/freeze`)
      .set(bearer(adminToken))
      .send({ reason: "Audit check" })
      .expect(200);

    const res = await api().get("/api/v1/admin/audit-logs?action=account.freeze").set(bearer(adminToken)).expect(200);
    expect(res.body.total).toBe(1);
    expect(res.body.logs[0]).toMatchObject({ entity: "Account", entityId: account.id, meta: { reason: "Audit check" } });
  });

  it("lets an admin view any account", async () => {
    const adminToken = await makeAdmin(await registerUser("Admin"));
    const customer = await registerUser("Customer");
    const account = await openAccount(customer.token);
    await api().get(`/api/v1/accounts/${account.id}`).set(bearer(adminToken)).expect(200);
  });
});
