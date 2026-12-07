import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { env } from "../../config/env.js";
import { prisma } from "../../db/client.js";
import { createPool } from "../../db/pool.js";

const pool = createPool(env.database.connectionString);
const app = createApp(pool);
const emails: string[] = [];
const password = "correct-horse-battery";

function nextEmail() {
  const email = `phase3-accounts-${randomUUID()}@example.com`;
  emails.push(email);
  return email;
}

async function signUp() {
  const client = request.agent(app);
  const email = nextEmail();
  const response = await client
    .post("/api/auth/register")
    .set("x-tallyho-request", "1")
    .send({ email, password });
  expect(response.status).toBe(201);
  return client;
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

describe("accounts", () => {
  it("creates, edits, and archives accounts for the signed-in user", async () => {
    const client = await signUp();
    const created = await client.post("/api/accounts").set("x-tallyho-request", "1").send({
      name: "BMO CashBack",
      institutionName: "BMO",
      accountType: "credit_card",
    });
    expect(created.status).toBe(201);
    expect(created.body.data.account.currency).toBe("CAD");
    const accountId = created.body.data.account.id as string;

    const second = await client.post("/api/accounts").set("x-tallyho-request", "1").send({
      name: "Chequing",
      accountType: "chequing",
      currency: "cad",
    });
    expect(second.status).toBe(201);
    expect(second.body.data.account.currency).toBe("CAD");

    const renamed = await client
      .patch(`/api/accounts/${accountId}`)
      .set("x-tallyho-request", "1")
      .send({ name: "BMO World Elite" });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data.account.name).toBe("BMO World Elite");

    const listed = await client.get("/api/accounts");
    expect(listed.body.data.accounts).toHaveLength(2);

    const archived = await client.delete(`/api/accounts/${accountId}`).set("x-tallyho-request", "1");
    expect(archived.status).toBe(200);
    expect(archived.body.data.account.archivedAt).toEqual(expect.any(String));

    const active = await client.get("/api/accounts");
    expect(active.body.data.accounts.map((account: { name: string }) => account.name)).toEqual([
      "Chequing",
    ]);

    const withArchived = await client.get("/api/accounts?includeArchived=true");
    expect(withArchived.body.data.accounts).toHaveLength(2);

    const restored = await client
      .patch(`/api/accounts/${accountId}`)
      .set("x-tallyho-request", "1")
      .send({ archived: false });
    expect(restored.body.data.account.archivedAt).toBeNull();
  });

  it("hides another user's account", async () => {
    const owner = await signUp();
    const other = await signUp();
    const created = await owner.post("/api/accounts").set("x-tallyho-request", "1").send({
      name: "Private card",
      accountType: "credit_card",
    });
    const accountId = created.body.data.account.id as string;

    const read = await other.get(`/api/accounts/${accountId}`);
    expect(read.status).toBe(404);

    const update = await other
      .patch(`/api/accounts/${accountId}`)
      .set("x-tallyho-request", "1")
      .send({ name: "Stolen" });
    expect(update.status).toBe(404);

    const remove = await other.delete(`/api/accounts/${accountId}`).set("x-tallyho-request", "1");
    expect(remove.status).toBe(404);

    const ownerList = await owner.get("/api/accounts");
    expect(ownerList.body.data.accounts[0].name).toBe("Private card");
  });
});
