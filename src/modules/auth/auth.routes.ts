import { Router, type CookieOptions, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { isProduction, isTest } from "../../config/env.js";
import { asyncHandler } from "../../lib/asyncHandler.js";
import { authenticate } from "../../middlewares/auth.js";
import { validate } from "../../middlewares/validate.js";
import { loginSchema, registerSchema } from "./auth.schemas.js";
import * as auth from "./auth.service.js";

export const REFRESH_COOKIE = "refresh_token";
const cookieBase: CookieOptions = {
  httpOnly: true,
  secure: isProduction,
  sameSite: "strict",
  path: "/api/v1/auth",
};

function setRefreshCookie(res: Response, session: auth.Session) {
  res.cookie(REFRESH_COOKIE, session.refreshToken, { ...cookieBase, expires: session.refreshExpiresAt });
}

const credentialLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: isTest ? 1000 : 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "RATE_LIMITED", message: "Too many attempts, try again later" } },
});

export const authRouter = Router();

authRouter.post(
  "/register",
  credentialLimiter,
  validate("body", registerSchema),
  asyncHandler(async (_req, res) => {
    const { user, session } = await auth.register(res.locals.body);
    setRefreshCookie(res, session);
    res.status(201).json({ user, accessToken: session.accessToken });
  }),
);

authRouter.post(
  "/login",
  credentialLimiter,
  validate("body", loginSchema),
  asyncHandler(async (_req, res) => {
    const { user, session } = await auth.login(res.locals.body);
    setRefreshCookie(res, session);
    res.json({ user, accessToken: session.accessToken });
  }),
);

authRouter.post(
  "/refresh",
  asyncHandler(async (req, res) => {
    const session = await auth.refresh(req.cookies?.[REFRESH_COOKIE]);
    setRefreshCookie(res, session);
    res.json({ accessToken: session.accessToken });
  }),
);

authRouter.post(
  "/logout",
  asyncHandler(async (req, res) => {
    await auth.logout(req.cookies?.[REFRESH_COOKIE]);
    res.clearCookie(REFRESH_COOKIE, cookieBase);
    res.status(204).end();
  }),
);

authRouter.get(
  "/me",
  authenticate,
  asyncHandler(async (req, res) => {
    res.json({ user: await auth.me(req.user!.id) });
  }),
);
