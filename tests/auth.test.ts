import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { api, PASSWORD, registerUser, resetDb } from "./helpers.js";

const refreshCookie = (cookies: string[]) => cookies.find((c) => c.startsWith("refresh_token="))!.split(";")[0]!;

describe("auth", () => {
  beforeEach(resetDb);
  afterAll(() => prisma.$disconnect());

  it("registers a user and never returns the password hash", async () => {
    const res = await api()
      .post("/api/v1/auth/register")
      .send({ email: "New@Example.com", password: PASSWORD, fullName: "New Person" })
      .expect(201);
    expect(res.body.user.email).toBe("new@example.com");
    expect(res.body.user.role).toBe("CUSTOMER");
    expect(res.body.user).not.toHaveProperty("passwordHash");
    expect(res.body.accessToken).toEqual(expect.any(String));
    expect(res.headers["set-cookie"]?.[0]).toMatch(/refresh_token=.*HttpOnly.*SameSite=Strict/);
  });

  it("rejects weak passwords and duplicate emails", async () => {
    const weak = await api().post("/api/v1/auth/register").send({ email: "a@example.com", password: "short", fullName: "A A" });
    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe("VALIDATION_ERROR");

    const user = await registerUser();
    const dup = await api().post("/api/v1/auth/register").send({ email: user.email, password: PASSWORD, fullName: "Again" });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("EMAIL_TAKEN");
  });

  it("gives the same answer for an unknown email and a wrong password", async () => {
    const user = await registerUser();
    const wrong = await api().post("/api/v1/auth/login").send({ email: user.email, password: "Wrong-Password-1" });
    const unknown = await api().post("/api/v1/auth/login").send({ email: "ghost@example.com", password: PASSWORD });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
  });

  it("protects /me with a bearer token", async () => {
    await api().get("/api/v1/auth/me").expect(401);
    await api().get("/api/v1/auth/me").set("Authorization", "Bearer not-a-jwt").expect(401);
    const user = await registerUser("Me Myself");
    const res = await api().get("/api/v1/auth/me").set("Authorization", `Bearer ${user.token}`).expect(200);
    expect(res.body.user.fullName).toBe("Me Myself");
  });

  it("rotates refresh tokens and revokes the family when an old token is replayed", async () => {
    const user = await registerUser();
    const first = refreshCookie(user.cookie);

    const rotated = await api().post("/api/v1/auth/refresh").set("Cookie", first).expect(200);
    const second = refreshCookie(rotated.headers["set-cookie"] as unknown as string[]);
    expect(second).not.toBe(first);

    // Replaying the first token is treated as theft: it fails and kills the newer token too.
    await api().post("/api/v1/auth/refresh").set("Cookie", first).expect(401);
    const reuse = () => prisma.auditLog.count({ where: { action: "auth.refresh_reuse_detected" } });
    expect(await reuse()).toBe(1);

    // The newer token was revoked with its family, so presenting it is also flagged.
    await api().post("/api/v1/auth/refresh").set("Cookie", second).expect(401);
    expect(await reuse()).toBe(2);
  });

  it("logs out by revoking the refresh token", async () => {
    const user = await registerUser();
    const cookie = refreshCookie(user.cookie);
    await api().post("/api/v1/auth/logout").set("Cookie", cookie).expect(204);
    await api().post("/api/v1/auth/refresh").set("Cookie", cookie).expect(401);
  });
});
