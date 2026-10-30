import { randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import { env } from "../../config/env.js";
import type { Role } from "../../generated/prisma/client.js";
import { audit } from "../../lib/audit.js";
import { conflict, unauthorized } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { hashToken, newRefreshToken, signAccessToken } from "../../lib/tokens.js";
import type { LoginInput, RegisterInput } from "./auth.schemas.js";

const DAY_MS = 24 * 60 * 60 * 1000;
// Compared against when the email is unknown, so a miss costs as much as a wrong password.
const DUMMY_HASH = bcrypt.hashSync("timing-equaliser-password", 10);

export interface Session {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

export function publicUser(user: { id: string; email: string; fullName: string; role: Role; createdAt: Date }) {
  return { id: user.id, email: user.email, fullName: user.fullName, role: user.role, createdAt: user.createdAt };
}

async function issueSession(user: { id: string; role: Role }, family: string = randomUUID()) {
  const { token, hash } = newRefreshToken();
  const refreshExpiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * DAY_MS);
  const row = await prisma.refreshToken.create({
    data: { userId: user.id, tokenHash: hash, family, expiresAt: refreshExpiresAt },
  });
  return {
    accessToken: signAccessToken({ sub: user.id, role: user.role }),
    refreshToken: token,
    refreshExpiresAt,
    tokenId: row.id,
  };
}

async function revokeFamily(family: string) {
  await prisma.refreshToken.updateMany({ where: { family, revokedAt: null }, data: { revokedAt: new Date() } });
}

export async function register(input: RegisterInput) {
  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) throw conflict("EMAIL_TAKEN", "An account with this email already exists");

  const passwordHash = await bcrypt.hash(input.password, env.BCRYPT_ROUNDS);
  const user = await prisma.user.create({ data: { email: input.email, fullName: input.fullName, passwordHash } });
  await audit(prisma, { actorId: user.id, action: "user.register", entity: "User", entityId: user.id });
  const session = await issueSession(user);
  return { user: publicUser(user), session };
}

export async function login(input: LoginInput) {
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  const ok = await bcrypt.compare(input.password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) throw unauthorized("Email or password is incorrect");

  await audit(prisma, { actorId: user.id, action: "user.login", entity: "User", entityId: user.id });
  const session = await issueSession(user);
  return { user: publicUser(user), session };
}

/**
 * Rotate a refresh token. A token that was already rotated or revoked and is
 * presented again means it leaked, so the whole family is revoked.
 */
export async function refresh(presented: string | undefined): Promise<Session> {
  if (!presented) throw unauthorized("Refresh token missing");
  const row = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashToken(presented) },
    include: { user: true },
  });
  if (!row) throw unauthorized("Refresh token is invalid");

  if (row.revokedAt) {
    await revokeFamily(row.family);
    await audit(prisma, { actorId: row.userId, action: "auth.refresh_reuse_detected", entity: "User", entityId: row.userId });
    throw unauthorized("Refresh token was already used; please sign in again");
  }
  if (row.expiresAt <= new Date()) throw unauthorized("Refresh token expired");

  const next = await issueSession(row.user, row.family);
  // Only one concurrent rotation of the same token may win.
  const { count } = await prisma.refreshToken.updateMany({
    where: { id: row.id, revokedAt: null },
    data: { revokedAt: new Date(), replacedById: next.tokenId },
  });
  if (count === 0) {
    await revokeFamily(row.family);
    throw unauthorized("Refresh token was already used; please sign in again");
  }
  return { accessToken: next.accessToken, refreshToken: next.refreshToken, refreshExpiresAt: next.refreshExpiresAt };
}

export async function logout(presented: string | undefined): Promise<void> {
  if (!presented) return;
  const row = await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(presented) } });
  if (row) await revokeFamily(row.family);
}

export async function me(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw unauthorized();
  return publicUser(user);
}
