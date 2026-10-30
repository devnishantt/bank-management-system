import { z } from "zod";

export const openAccountSchema = z.object({
  type: z.enum(["SAVINGS", "CHECKING"]),
});

export const accountIdParams = z.object({
  id: z.string().uuid(),
});

export const statementQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().uuid().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export type StatementQuery = z.infer<typeof statementQuery>;
