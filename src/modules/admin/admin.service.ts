import type { AccountStatus } from "../../generated/prisma/client.js";
import { audit } from "../../lib/audit.js";
import { conflict, notFound } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { presentAccount } from "../accounts/accounts.service.js";
import type { AuditQuery, PageQuery } from "./admin.schemas.js";

export async function listUsers({ limit, offset }: PageQuery) {
  const [total, users] = await prisma.$transaction([
    prisma.user.count(),
    prisma.user.findMany({
      orderBy: { createdAt: "asc" },
      skip: offset,
      take: limit,
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        createdAt: true,
        _count: { select: { accounts: true } },
      },
    }),
  ]);
  return {
    total,
    users: users.map(({ _count, ...u }) => ({ ...u, accountCount: _count.accounts })),
  };
}

type StatusAction = "freeze" | "unfreeze";

const transitions: Record<StatusAction, { from: AccountStatus; to: AccountStatus; verb: string }> = {
  freeze: { from: "ACTIVE", to: "FROZEN", verb: "frozen" },
  unfreeze: { from: "FROZEN", to: "ACTIVE", verb: "unfrozen" },
};

/**
 * Freeze or unfreeze an account. The row is locked so the status change cannot interleave
 * with a transfer that has already checked the account is active.
 */
export async function changeStatus(actorId: string, accountId: string, action: StatusAction, reason: string) {
  const { from, to, verb } = transitions[action];
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ status: AccountStatus }[]>`
      SELECT status FROM "Account" WHERE id = ${accountId}::uuid FOR UPDATE`;
    const current = rows[0];
    if (!current) throw notFound("Account");
    if (current.status !== from) {
      throw conflict("INVALID_STATUS", `Account is ${current.status}; only ${from} accounts can be ${verb}`);
    }
    const account = await tx.account.update({ where: { id: accountId }, data: { status: to } });
    await audit(tx, { actorId, action: `account.${action}`, entity: "Account", entityId: accountId, meta: { reason } });
    return presentAccount(account);
  });
}

export async function listAuditLogs({ limit, offset, action, actorId }: AuditQuery) {
  const where = { ...(action ? { action } : {}), ...(actorId ? { actorId } : {}) };
  const [total, logs] = await prisma.$transaction([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: offset, take: limit }),
  ]);
  return { total, logs };
}
