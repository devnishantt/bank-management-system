import { z } from "zod";
import { env } from "../../config/env.js";
import { isValidAccountNumber } from "../../lib/accountNumber.js";
import { parseAmount } from "../../lib/money.js";

/** Accepts "1250.50" (preferred) or 1250.5 and returns minor units as BigInt. */
const amount = z.union([z.string(), z.number()]).transform((raw, ctx) => {
  const value = parseAmount(typeof raw === "number" ? String(raw) : raw);
  if (value === null) {
    ctx.addIssue({ code: "custom", message: "Amount must be a number with at most 2 decimal places" });
    return z.NEVER;
  }
  if (value <= 0n) {
    ctx.addIssue({ code: "custom", message: "Amount must be greater than zero" });
    return z.NEVER;
  }
  if (value > BigInt(env.MAX_TRANSACTION_AMOUNT)) {
    ctx.addIssue({ code: "custom", message: "Amount is above the single-transaction limit" });
    return z.NEVER;
  }
  return value;
});

const description = z.string().trim().min(1).max(140).optional();

export const depositSchema = z.object({ accountId: z.string().uuid(), amount, description });
export const withdrawSchema = depositSchema;

export const transferSchema = z.object({
  fromAccountId: z.string().uuid(),
  toAccountNumber: z.string().trim().refine(isValidAccountNumber, "Not a valid account number"),
  amount,
  description,
});

export const idempotencyKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{8,64}$/, "Idempotency-Key must be 8-64 letters, digits, '-' or '_'")
  .optional();

export const transactionIdParams = z.object({ id: z.string().uuid() });

export type DepositInput = z.infer<typeof depositSchema>;
export type TransferInput = z.infer<typeof transferSchema>;
