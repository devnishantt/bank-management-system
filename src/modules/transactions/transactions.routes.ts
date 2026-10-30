import { Router, type Request, type Response } from "express";
import { asyncHandler } from "../../lib/asyncHandler.js";
import { authenticate } from "../../middlewares/auth.js";
import { validate } from "../../middlewares/validate.js";
import {
  depositSchema,
  idempotencyKeySchema,
  transactionIdParams,
  transferSchema,
  withdrawSchema,
} from "./transactions.schemas.js";
import * as transactions from "./transactions.service.js";

function context(req: Request): transactions.MoneyContext {
  return { actor: req.user!, idempotencyKey: idempotencyKeySchema.parse(req.get("idempotency-key")) };
}

function send(res: Response, result: { transaction: unknown; replayed: boolean }) {
  if (result.replayed) res.setHeader("Idempotent-Replayed", "true");
  res.status(result.replayed ? 200 : 201).json({ transaction: result.transaction });
}

export const transactionsRouter = Router();
transactionsRouter.use(authenticate);

transactionsRouter.post(
  "/deposit",
  validate("body", depositSchema),
  asyncHandler(async (req, res) => send(res, await transactions.deposit(context(req), res.locals.body))),
);

transactionsRouter.post(
  "/withdraw",
  validate("body", withdrawSchema),
  asyncHandler(async (req, res) => send(res, await transactions.withdraw(context(req), res.locals.body))),
);

transactionsRouter.post(
  "/transfer",
  validate("body", transferSchema),
  asyncHandler(async (req, res) => send(res, await transactions.transfer(context(req), res.locals.body))),
);

transactionsRouter.get(
  "/:id",
  validate("params", transactionIdParams),
  asyncHandler(async (req, res) => {
    res.json({ transaction: await transactions.presentTransaction(res.locals.params.id, req.user!) });
  }),
);
