import type { Account, Role } from "../../generated/prisma/client.js";
import { generateAccountNumber } from "../../lib/accountNumber.js";
import { audit } from "../../lib/audit.js";
import { conflict, forbidden, notFound } from "../../lib/errors.js";
import { money } from "../../lib/money.js";
import { prisma } from "../../lib/prisma.js";
import type { StatementQuery } from "./accounts.schemas.js";

const MAX_ACCOUNTS_PER_USER = 5;

export function presentAccount(a: Account) {
  return {
    id: a.id,
    number: a.number,
    type: a.type,
    status: a.status,
    balance: money(a.balance, a.currency),
    createdAt: a.createdAt,
  };
}

export async function openAccount(userId: string, type: "SAVINGS" | "CHECKING") {
  const count = await prisma.account.count({ where: { userId, status: { not: "CLOSED" } } });
  if (count >= MAX_ACCOUNTS_PER_USER) {
    throw conflict("ACCOUNT_LIMIT", `A customer can hold at most ${MAX_ACCOUNTS_PER_USER} open accounts`);
  }

  // A clash on the 7 random digits is rare; retry a few times instead of failing the request.
  for (let attempt = 0; attempt < 5; attempt++) {
    const number = generateAccountNumber();
    const taken = await prisma.account.findUnique({ where: { number } });
    if (taken) continue;
    const account = await prisma.account.create({ data: { userId, type, number } });
    await audit(prisma, { actorId: userId, action: "account.open", entity: "Account", entityId: account.id, meta: { type } });
    return presentAccount(account);
  }
  throw conflict("ACCOUNT_NUMBER_EXHAUSTED", "Could not allocate an account number, try again");
}

export async function listAccounts(userId: string) {
  const accounts = await prisma.account.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });
  return accounts.map(presentAccount);
}

/** Load an account the caller may see: its owner, or any admin. Others get 404, not 403, so ids do not leak. */
export async function getVisibleAccount(id: string, viewer: { id: string; role: Role }) {
  const account = await prisma.account.findUnique({ where: { id } });
  if (!account || (account.userId !== viewer.id && viewer.role !== "ADMIN")) throw notFound("Account");
  return account;
}

export function assertOwner(account: Account, userId: string) {
  if (account.userId !== userId) throw forbidden("Only the account holder can move money from this account");
}

export async function statement(account: Account, q: StatementQuery) {
  const entries = await prisma.ledgerEntry.findMany({
    where: {
      accountId: account.id,
      ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: q.limit + 1,
    ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    include: { transaction: { select: { id: true, type: true, description: true } } },
  });

  const hasMore = entries.length > q.limit;
  const page = hasMore ? entries.slice(0, q.limit) : entries;
  return {
    account: presentAccount(account),
    entries: page.map((e) => ({
      id: e.id,
      transactionId: e.transaction.id,
      type: e.transaction.type,
      direction: e.direction,
      amount: money(e.amount, account.currency),
      balanceAfter: money(e.balanceAfter, account.currency),
      description: e.transaction.description,
      createdAt: e.createdAt,
    })),
    nextCursor: hasMore ? page[page.length - 1]!.id : null,
  };
}
