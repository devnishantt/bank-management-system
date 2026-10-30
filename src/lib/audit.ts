import type { Prisma } from "../generated/prisma/client.js";
import { prisma, type Tx } from "./prisma.js";

type Db = Tx | typeof prisma;

export interface AuditEntry {
  actorId?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  meta?: Prisma.InputJsonValue;
}

/** Append one row to the audit log, inside the caller's transaction when one is given. */
export async function audit(db: Db, entry: AuditEntry): Promise<void> {
  await db.auditLog.create({
    data: {
      actorId: entry.actorId ?? null,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId ?? null,
      ...(entry.meta !== undefined ? { meta: entry.meta } : {}),
    },
  });
}
