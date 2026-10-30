import { Router } from "express";
import { asyncHandler } from "../../lib/asyncHandler.js";
import { authenticate } from "../../middlewares/auth.js";
import { validate } from "../../middlewares/validate.js";
import { accountIdParams, openAccountSchema, statementQuery } from "./accounts.schemas.js";
import * as accounts from "./accounts.service.js";

export const accountsRouter = Router();
accountsRouter.use(authenticate);

accountsRouter.post(
  "/",
  validate("body", openAccountSchema),
  asyncHandler(async (req, res) => {
    res.status(201).json({ account: await accounts.openAccount(req.user!.id, res.locals.body.type) });
  }),
);

accountsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    res.json({ accounts: await accounts.listAccounts(req.user!.id) });
  }),
);

accountsRouter.get(
  "/:id",
  validate("params", accountIdParams),
  asyncHandler(async (req, res) => {
    const account = await accounts.getVisibleAccount(res.locals.params.id, req.user!);
    res.json({ account: accounts.presentAccount(account) });
  }),
);

accountsRouter.get(
  "/:id/statement",
  validate("params", accountIdParams),
  validate("query", statementQuery),
  asyncHandler(async (req, res) => {
    const account = await accounts.getVisibleAccount(res.locals.params.id, req.user!);
    res.json(await accounts.statement(account, res.locals.query));
  }),
);
