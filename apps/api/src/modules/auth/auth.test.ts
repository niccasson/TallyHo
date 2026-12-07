import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { prisma } from "../../db/client.js";
import { createPool } from "../../db/pool.js";
import { env } from "../../config/env.js";

const pool = createPool(env.database.connectionString);
const app = createApp(pool);
const emails: string[] = [];
const password = "correct-horse-battery";

function nextEmail() {
  const email = `phase3-${randomUUID()}@example.com`;
  emails.push(email);
  return email;
}

function agent() {
  return request.agent(app);
}

afterAll(async () => {
  const users = await prisma.user.findMany({
    where: { email: { in: emails } },
    select: { id: true },
  });
  const ids = users.map((user) => user.id);
  await prisma.account.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
  await pool.end();
});

describe("authentication", () => {
  it("registers, returns the current user, and signs out", async () => {
    const email = nextEmail();
    const client = agent();
    const registered = await client
      .post("/api/auth/register")
      .set("x-tallyho-request", "1")
      .send({ email: email.toUpperCase(), password });

    expect(registered.status).toBe(201);
    expect(registered.body.data.user.email).toBe(email);
    expect(JSON.stringify(registered.body)).not.toContain("passwordHash");
    expect(registered.headers["set-cookie"]?.[0]).toMatch(/HttpOnly/i);
    expect(registered.headers["set-cookie"]?.[0]).toMatch(/SameSite=Lax/i);

    const me = await client.get("/api/auth/me");
    expect(me.status).toBe(200);
    expect(me.body.data.user.email).toBe(email);

    const signedOut = await client.post("/api/auth/logout").set("x-tallyho-request", "1");
    expect(signedOut.status).toBe(200);

    const after = await client.get("/api/auth/me");
    expect(after.status).toBe(401);
  });

  it("rejects a short password, a duplicate email, and a missing CSRF header", async () => {
    const email = nextEmail();
    const short = await request(app)
      .post("/api/auth/register")
      .set("x-tallyho-request", "1")
      .send({ email, password: "short" });
    expect(short.status).toBe(400);
    expect(short.body.error.code).toBe("VALIDATION_ERROR");

    await request(app)
      .post("/api/auth/register")
      .set("x-tallyho-request", "1")
      .send({ email, password })
      .expect(201);

    const duplicate = await request(app)
      .post("/api/auth/register")
      .set("x-tallyho-request", "1")
      .send({ email, password });
    expect(duplicate.status).toBe(409);

    const csrf = await request(app).post("/api/auth/login").send({ email, password });
    expect(csrf.status).toBe(403);
    expect(csrf.body.error.code).toBe("CSRF_REJECTED");
  });

  it("rejects a wrong password and an expired session", async () => {
    const email = nextEmail();
    const client = agent();
    const registered = await client
      .post("/api/auth/register")
      .set("x-tallyho-request", "1")
      .send({ email, password });
    expect(registered.status).toBe(201);

    const wrong = await request(app)
      .post("/api/auth/login")
      .set("x-tallyho-request", "1")
      .send({ email, password: "not-the-right-password" });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.message).toBe("The email or password is incorrect.");

    await prisma.session.updateMany({
      where: { userId: registered.body.data.user.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    const expired = await client.get("/api/auth/me");
    expect(expired.status).toBe(401);
  });

  it("rate limits repeated sign-in attempts", async () => {
    const limited = createApp(pool, { authRateLimit: 2 });
    const body = { email: "nobody@example.com", password: "not-the-right-password" };
    await request(limited).post("/api/auth/login").set("x-tallyho-request", "1").send(body);
    await request(limited).post("/api/auth/login").set("x-tallyho-request", "1").send(body);
    const blocked = await request(limited)
      .post("/api/auth/login")
      .set("x-tallyho-request", "1")
      .send(body);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("RATE_LIMITED");
  });

  it("rejects unauthenticated account requests", async () => {
    const response = await request(app).get("/api/accounts");
    expect(response.status).toBe(401);
  });
});
