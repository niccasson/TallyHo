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
const groceriesId = "c1000000-0000-4000-8000-000000000001";

function day(iso: string) {
  return new Date(`${iso}T00:00:00.000Z`);
}

function nextEmail() {
  const email = `phase5-${randomUUID()}@example.com`;
  emails.push(email);
  return email;
}

async function signUp() {
  const client = request.agent(app);
  const response = await client
    .post("/api/auth/register")
    .set("x-tallyho-request", "1")
    .send({ email: nextEmail(), password });
  expect(response.status).toBe(201);
  const me = await client.get("/api/auth/me");
  return { client, userId: me.body.data.user.id as string };
}

async function createAccount(client: request.SuperAgentTest, name: string) {
  const response = await client.post("/api/accounts").set("x-tallyho-request", "1").send({
    name,
    accountType: "credit_card",
  });
  expect(response.status).toBe(201);
  return response.body.data.account.id as string;
}

async function createStatement(userId: string, accountId: string, periodLabel: string) {
  return prisma.statement.create({
    data: {
      userId,
      accountId,
      originalFilename: `${periodLabel}.csv`,
      fileType: "csv",
      periodStart: day("2026-05-18"),
      periodEnd: day("2026-06-17"),
      periodLabel,
      fileChecksum: randomUUID(),
      status: "imported",
      progressPercent: 100,
      progressStage: "complete",
    },
  });
}

async function createTransaction(
  userId: string,
  statementId: string,
  input: { description: string; merchant?: string; amount: string; date: string; direction?: "debit" | "credit" },
) {
  return prisma.transaction.create({
    data: {
      userId,
      statementId,
      transactionDate: day(input.date),
      description: input.description,
      normalizedDescription: input.description,
      merchant: input.merchant ?? null,
      amount: input.amount,
      currency: "CAD",
      direction: input.direction ?? "debit",
    },
  });
}

afterAll(async () => {
  const users = await prisma.user.findMany({
    where: { email: { in: emails } },
    select: { id: true },
  });
  const ids = users.map((user) => user.id);
  await prisma.transaction.deleteMany({ where: { userId: { in: ids } } });
  await prisma.statement.deleteMany({ where: { userId: { in: ids } } });
  await prisma.account.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
  await pool.end();
});

describe("transactions", () => {
  it("searches, filters, sorts, and pages the signed-in user's transactions", async () => {
    const { client, userId } = await signUp();
    const cardId = await createAccount(client, "Rewards Card");
    const bankId = await createAccount(client, "Everyday Chequing");
    const may = await createStatement(userId, cardId, "May 18");
    const june = await createStatement(userId, bankId, "June 17");
    await createTransaction(userId, may.id, {
      description: "GROCERY STORE",
      merchant: "Costco",
      amount: "42.1800",
      date: "2026-05-20",
    });
    await createTransaction(userId, may.id, {
      description: "COFFEE",
      merchant: "Cafe",
      amount: "3.5000",
      date: "2026-05-22",
    });
    await createTransaction(userId, june.id, {
      description: "PAYCHECK",
      amount: "2000.0000",
      date: "2026-06-01",
      direction: "credit",
    });

    const searched = await client.get("/api/transactions").query({ search: "costco" });
    expect(searched.status).toBe(200);
    expect(searched.body.data.transactions.map((row: { description: string }) => row.description)).toEqual([
      "GROCERY STORE",
    ]);

    const combined = await client.get("/api/transactions").query({
      accountId: cardId,
      statementId: may.id,
      direction: "debit",
      from: "2026-05-21",
      to: "2026-05-31",
      search: "coffee",
    });
    expect(combined.body.data.transactions).toHaveLength(1);
    expect(combined.body.data.transactions[0].description).toBe("COFFEE");

    const byAmount = await client.get("/api/transactions").query({ sort: "amount", order: "asc", accountId: cardId });
    expect(byAmount.body.data.transactions.map((row: { amount: string }) => row.amount)).toEqual(["3.50", "42.18"]);

    const page = await client.get("/api/transactions").query({ pageSize: "2", page: "2", sort: "date", order: "asc" });
    expect(page.body.meta).toMatchObject({ count: 3, page: 2, pageSize: 2, pageCount: 2 });
    expect(page.body.data.transactions).toHaveLength(1);
    expect(page.body.data.transactions[0].description).toBe("PAYCHECK");

    const other = await signUp();
    const hidden = await other.client.get("/api/transactions");
    expect(hidden.body.data.transactions).toEqual([]);
  });

  it("edits category, transfer, and description without replacing the imported text", async () => {
    const { client, userId } = await signUp();
    const accountId = await createAccount(client, "CashBack");
    const statement = await createStatement(userId, accountId, "May card");
    const created = await createTransaction(userId, statement.id, {
      description: "GROCERY STORE",
      amount: "42.1800",
      date: "2026-05-20",
    });

    const renamed = await client
      .patch(`/api/transactions/${created.id}`)
      .set("x-tallyho-request", "1")
      .send({ description: "Market", merchant: "Loblaws", notes: "weekly shop" });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data.transaction.description).toBe("Market");
    expect(renamed.body.data.transaction.importedDescription).toBe("GROCERY STORE");
    expect(renamed.body.data.transaction.merchant).toBe("Loblaws");

    const categorized = await client
      .patch(`/api/transactions/${created.id}`)
      .set("x-tallyho-request", "1")
      .send({ categoryId: groceriesId });
    expect(categorized.body.data.transaction.category.name).toBe("Groceries");
    expect(categorized.body.data.transaction.categorySource).toBe("manual");
    expect(categorized.body.data.transaction.includeInSpending).toBe(true);

    const transfer = await client
      .patch(`/api/transactions/${created.id}`)
      .set("x-tallyho-request", "1")
      .send({ isTransfer: true });
    expect(transfer.body.data.transaction.isTransfer).toBe(true);
    expect(transfer.body.data.transaction.includeInSpending).toBe(false);

    const detail = await client.get(`/api/transactions/${created.id}`);
    expect(detail.body.data.transaction.description).toBe("Market");

    const other = await signUp();
    expect((await other.client.get(`/api/transactions/${created.id}`)).status).toBe(404);
    expect(
      (await other.client.patch(`/api/transactions/${created.id}`).set("x-tallyho-request", "1").send({ notes: "no" }))
        .status,
    ).toBe(404);
    expect((await other.client.delete(`/api/transactions/${created.id}`).set("x-tallyho-request", "1")).status).toBe(
      404,
    );

    const removed = await client.delete(`/api/transactions/${created.id}`).set("x-tallyho-request", "1");
    expect(removed.status).toBe(200);
    expect(await prisma.transaction.findUnique({ where: { id: created.id } })).toBeNull();
    expect((await client.get("/api/transactions")).status).toBe(200);
    expect((await request(app).get("/api/transactions")).status).toBe(401);
  });
});
