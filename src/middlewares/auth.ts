import type { RequestHandler } from "express";
import type { Role } from "../generated/prisma/client.js";
import { forbidden, unauthorized } from "../lib/errors.js";
import { verifyAccessToken } from "../lib/tokens.js";

export const authenticate: RequestHandler = (req, _res, next) => {
  const header = req.get("authorization");
  if (!header?.startsWith("Bearer ")) {
    next(unauthorized());
    return;
  }
  try {
    const claims = verifyAccessToken(header.slice("Bearer ".length).trim());
    req.user = { id: claims.sub, role: claims.role };
    next();
  } catch {
    next(unauthorized("Access token is invalid or expired"));
  }
};

export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) {
      next(unauthorized());
      return;
    }
    if (!roles.includes(req.user.role)) {
      next(forbidden());
      return;
    }
    next();
  };
}
