import { Prisma, type Account, type EntryDirection, type Role, type TransactionType } from "../../generated/prisma/client.js";
import { audit } from "../../lib/audit.js";
import { badRequest, notFound, unprocessable } from "../../lib/errors.js";
import { hashRequest } from "../../lib/idempotency.js";
import { money } from "../../lib/money.js";
import { prisma, type Tx } from "../../lib/prisma.js";
import type { DepositInput, TransferInput } from "./transactions.schemas.js";

export interface Actor {
  id: string;
  role: Role;
}

export interface MoneyContext {
  actor: Actor;
  idempotencyKey?: string | undefined;
}

interface Movement {
  account: Account;
  direction: EntryDirection;
}

const TX_OPTIONS = { maxWait: 10_000, timeout: 15_000 };

const mask = (number: string) => `XXXXXXXX${number.slice(-4)}`;

/**
 * Lock every account the operation touches with SELECT ... FOR UPDATE, always in
 * id order. Two transfers in opposite directions then queue instead of deadlocking.
 */
async function lockAccounts(tx: Tx, ids: string[]): Promise<Map<string, Account>> {
  const sorted = [...new Set(ids)].sort();
  for (const id of sorted) {
    await tx.$queryRaw`SELECT 1 FROM "Account" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }
  const rows = await tx.account.findMany({ where: { id: { in: sorted } } });
  return new Map(rows.map((a) => [a.id, a]));
}

function assertActive(account: Account) {
  if (account.status !== "ACTIVE") {
    throw unprocessable("ACCOUNT_NOT_ACTIVE", `Account ${mask(account.number)} is ${account.status.toLowerCase()}`);
  }
}

function ownedAccount(accounts: Map<string, Account>, id: string, actor: Actor): Account {
  const account = accounts.get(id);
  if (!account || account.userId !== actor.id) throw notFound("Account");
  return account;
}

/**
 * Write the transaction row first (its unique Idempotency-Key makes a duplicate
 * request fail here), then move the balances and append one ledger entry per account.
 */
async function record(
  tx: Tx,
  ctx: MoneyContext,
  requestHash: string | null,
  type: TransactionType,
  amount: bigint,
  description: string | undefined,
  movements: Movement[],
): Promise<string> {
  const currency = movements[0]!.account.currency;
  const transaction = await tx.transaction.create({
    data: {
      type,
      amount,
      currency,
      description: description ?? null,
      initiatedById: ctx.actor.id,
      idempotencyKey: ctx.idempotencyKey ?? null,
      requestHash,
    },
  });

  for (const { account, direction } of movements) {
    const balanceAfter = direction === "CREDIT" ? account.balance + amount : account.balance - amount;
    if (balanceAfter < 0n) {
      throw unprocessable("INSUFFICIENT_FUNDS", `Account ${mask(account.number)} has insufficient funds`);
    }
    await tx.account.update({ where: { id: account.id }, data: { balance: balanceAfter } });
    await tx.ledgerEntry.create({
      data: { transactionId: transaction.id, accountId: account.id, direction, amount, balanceAfter },
    });
  }

  await audit(tx, {
    actorId: ctx.actor.id,
    action: `transaction.${type.toLowerCase()}`,
    entity: "Transaction",
    entityId: transaction.id,
    meta: { amount: amount.toString(), currency, accounts: movements.map((m) => mask(m.account.number)) },
  });
  return transaction.id;
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

async function priorTransaction(ctx: MoneyContext, requestHash: string | null): Promise<string | null> {
  if (!ctx.idempotencyKey) return null;
  const prior = await prisma.transaction.findFirst({
    where: { initiatedById: ctx.actor.id, idempotencyKey: ctx.idempotencyKey },
    select: { id: true, requestHash: true },
  });
  if (!prior) return null;
  if (prior.requestHash !== requestHash) {
    throw unprocessable("IDEMPOTENCY_KEY_REUSED", "This Idempotency-Key was already used for a different request");
  }
  return prior.id;
}

/** Run a money operation once per Idempotency-Key; a retry gets the original result back. */
async function execute(
  ctx: MoneyContext,
  request: Record<string, unknown>,
  work: (tx: Tx, requestHash: string | null) => Promise<string>,
) {
  const requestHash = ctx.idempotencyKey ? hashRequest(request) : null;
  const prior = await priorTransaction(ctx, requestHash);
  if (prior) return { transaction: await presentTransaction(prior, ctx.actor), replayed: true };

  try {
    const id = await prisma.$transaction((tx) => work(tx, requestHash), TX_OPTIONS);
    return { transaction: await presentTransaction(id, ctx.actor), replayed: false };
  } catch (err) {
    // Two requests with the same key raced; the loser returns the winner's result.
    if (ctx.idempotencyKey && isUniqueViolation(err)) {
      const raced = await priorTransaction(ctx, requestHash);
      if (raced) return { transaction: await presentTransaction(raced, ctx.actor), replayed: true };
    }
    throw err;
  }
}

export function deposit(ctx: MoneyContext, input: DepositInput) {
  return execute(ctx, { op: "DEPOSIT", ...input }, async (tx, requestHash) => {
    const accounts = await lockAccounts(tx, [input.accountId]);
    const account = ownedAccount(accounts, input.accountId, ctx.actor);
    assertActive(account);
    return record(tx, ctx, requestHash, "DEPOSIT", input.amount, input.description, [{ account, direction: "CREDIT" }]);
  });
}

export function withdraw(ctx: MoneyContext, input: DepositInput) {
  return execute(ctx, { op: "WITHDRAWAL", ...input }, async (tx, requestHash) => {
    const accounts = await lockAccounts(tx, [input.accountId]);
    const account = ownedAccount(accounts, input.accountId, ctx.actor);
    assertActive(account);
    return record(tx, ctx, requestHash, "WITHDRAWAL", input.amount, input.description, [{ account, direction: "DEBIT" }]);
  });
}

export function transfer(ctx: MoneyContext, input: TransferInput) {
  return execute(ctx, { op: "TRANSFER", ...input }, async (tx, requestHash) => {
    const destination = await tx.account.findUnique({ where: { number: input.toAccountNumber }, select: { id: true } });
    if (!destination) throw notFound("Destination account");
    if (destination.id === input.fromAccountId) throw badRequest("SAME_ACCOUNT", "Cannot transfer to the same account");

    const accounts = await lockAccounts(tx, [input.fromAccountId, destination.id]);
    const from = ownedAccount(accounts, input.fromAccountId, ctx.actor);
    const to = accounts.get(destination.id)!;
    assertActive(from);
    assertActive(to);
    if (from.currency !== to.currency) {
      throw unprocessable("CURRENCY_MISMATCH", "Transfers between different currencies are not supported");
    }
    return record(tx, ctx, requestHash, "TRANSFER", input.amount, input.description, [
      { account: from, direction: "DEBIT" },
      { account: to, direction: "CREDIT" },
    ]);
  });
}

/**
 * A transaction as the viewer may see it: the entries on their own accounts
 * (all entries for an admin), with the other side of a transfer masked.
 */
export async function presentTransaction(id: string, viewer: Actor) {
  const t = await prisma.transaction.findUnique({
    where: { id },
    include: {
      entries: { include: { account: { select: { id: true, number: true, userId: true } } }, orderBy: { direction: "desc" } },
    },
  });
  if (!t) throw notFound("Transaction");

  const isAdmin = viewer.role === "ADMIN";
  const visible = isAdmin ? t.entries : t.entries.filter((e) => e.account.userId === viewer.id);
  if (visible.length === 0) throw notFound("Transaction");

  return {
    id: t.id,
    type: t.type,
    amount: money(t.amount, t.currency),
    description: t.description,
    createdAt: t.createdAt,
    entries: visible.map((e) => ({
      accountId: e.account.id,
      accountNumber: e.account.number,
      direction: e.direction,
      amount: money(e.amount, t.currency),
      balanceAfter: money(e.balanceAfter, t.currency),
      counterparty: t.entries.filter((o) => o.id !== e.id).map((o) => mask(o.account.number))[0] ?? null,
    })),
  };
}
