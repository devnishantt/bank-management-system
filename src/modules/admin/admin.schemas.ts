import { z } from "zod";

export const pageQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const auditQuery = pageQuery.extend({
  action: z.string().max(64).optional(),
  actorId: z.string().uuid().optional(),
});

export const accountIdParams = z.object({ id: z.string().uuid() });

export const statusChangeSchema = z.object({
  reason: z.string().trim().min(3).max(200),
});

export type PageQuery = z.infer<typeof pageQuery>;
export type AuditQuery = z.infer<typeof auditQuery>;
