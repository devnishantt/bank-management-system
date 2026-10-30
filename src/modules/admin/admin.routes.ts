import { Router } from "express";
import { asyncHandler } from "../../lib/asyncHandler.js";
import { authenticate, requireRole } from "../../middlewares/auth.js";
import { validate } from "../../middlewares/validate.js";
import { accountIdParams, auditQuery, pageQuery, statusChangeSchema } from "./admin.schemas.js";
import * as admin from "./admin.service.js";

export const adminRouter = Router();
adminRouter.use(authenticate, requireRole("ADMIN"));

adminRouter.get(
  "/users",
  validate("query", pageQuery),
  asyncHandler(async (_req, res) => {
    res.json(await admin.listUsers(res.locals.query));
  }),
);

for (const action of ["freeze", "unfreeze"] as const) {
  adminRouter.post(
    `/accounts/:id/${action}`,
    validate("params", accountIdParams),
    validate("body", statusChangeSchema),
    asyncHandler(async (req, res) => {
      const account = await admin.changeStatus(req.user!.id, res.locals.params.id, action, res.locals.body.reason);
      res.json({ account });
    }),
  );
}

adminRouter.get(
  "/audit-logs",
  validate("query", auditQuery),
  asyncHandler(async (_req, res) => {
    res.json(await admin.listAuditLogs(res.locals.query));
  }),
);
