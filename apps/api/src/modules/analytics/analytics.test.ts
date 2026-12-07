import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { env } from "../../config/env.js";
import { prisma } from "../../db/client.js";
import { createPool } from "../../db/pool.js";

const pool = createPool(env.database.connectionString);
let modelCalls = 0;
const app = createApp(pool, {
  now: () => new Date(2026, 11, 1, 12),
  categorizer: {
    categorize: async () => {
      modelCalls += 1;
      throw new Error("The report called the model.");
    },
  },
});
const emails: string[] = [];
const password = "correct-horse-battery";
const groceries = "c1000000-0000-4000-8000-000000000001";
const eatingOut = "c1000000-0000-4000-8000-000000000002";
const alcohol = "c1000000-0000-4000-8000-000000000004";
const gas = "c1000000-0000-4000-8000-000000000005";
const fees = "c1000000-0000-4000-8000-000000000011";
const payment = "c1000000-0000-4000-8000-000000000014";
const transfer = "c1000000-0000-4000-8000-000000000015";

function day(iso: string) {
  return new Date(`${iso}T00:00:00.000Z`);
}

function nextEmail() {
  const email = `phase7-${randomUUID()}@example.com`;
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

async function createAccount(client: request.SuperAgentTest) {
  const response = await client.post("/api/accounts").set("x-tallyho-request", "1").send({
    name: "Rewards Card",
    accountType: "credit_card",
  });
  expect(response.status).toBe(201);
  return response.body.data.account.id as string;
}

async function createStatement(
  userId: string,
  accountId: string,
  input: { label: string; start: string; end: string },
) {
  return prisma.statement.create({
    data: {
      userId,
      accountId,
      originalFilename: `${input.label}.csv`,
      fileType: "csv",
      periodStart: day(input.start),
      periodEnd: day(input.end),
      periodLabel: input.label,
      fileChecksum: randomUUID(),
      status: "imported",
      progressPercent: 100,
      progressStage: "complete",
    },
  });
}

async function addRow(
  userId: string,
  statementId: string,
  input: {
    description: string;
    amount: string;
    date: string;
    categoryId: string;
    direction?: "debit" | "credit";
    merchant?: string;
    subcategory?: string;
    includeInSpending?: boolean;
    categorizationNote?: string;
    isTransfer?: boolean;
  },
) {
  return prisma.transaction.create({
    data: {
      userId,
      statementId,
      transactionDate: day(input.date),
      description: input.description,
      normalizedDescription: input.description,
      merchant: input.merchant ?? null,
      subcategory: input.subcategory ?? null,
      amount: input.amount,
      currency: "CAD",
      direction: input.direction ?? "debit",
      categoryId: input.categoryId,
      includeInSpending: input.includeInSpending ?? true,
      categorizationNote: input.categorizationNote ?? null,
      categorySource: "model",
      isTransfer: input.isTransfer ?? false,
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

describe("analytics report", () => {
  it("matches the fixture to the cent and leaves the model uncalled", async () => {
    const { client, userId } = await signUp();
    const accountId = await createAccount(client);
    const november = await createStatement(userId, accountId, {
      label: "Nov 17",
      start: "2025-10-18",
      end: "2025-11-17",
    });
    const january = await createStatement(userId, accountId, {
      label: "Jan 17",
      start: "2025-12-18",
      end: "2026-01-17",
    });
    const february = await createStatement(userId, accountId, {
      label: "Feb 17",
      start: "2026-01-18",
      end: "2026-02-17",
    });
    const march = await createStatement(userId, accountId, {
      label: "Mar 17",
      start: "2026-02-18",
      end: "2026-03-17",
    });
    const april = await createStatement(userId, accountId, {
      label: "Apr 17",
      start: "2026-03-18",
      end: "2026-04-17",
    });
    const may = await createStatement(userId, accountId, {
      label: "May 18",
      start: "2026-04-18",
      end: "2026-05-18",
    });
    const june = await createStatement(userId, accountId, {
      label: "Jun 17",
      start: "2026-05-18",
      end: "2026-06-17",
    });
    const september = await createStatement(userId, accountId, {
      label: "Sep 17",
      start: "2026-08-18",
      end: "2026-09-17",
    });

    await addRow(userId, may.id, {
      description: "COSTCO",
      amount: "80.0000",
      date: "2026-05-02",
      categoryId: groceries,
      merchant: "Costco",
      subcategory: "Costco",
    });
    await addRow(userId, may.id, {
      description: "CAFE",
      amount: "20.0000",
      date: "2026-05-03",
      categoryId: eatingOut,
      merchant: "Cafe",
    });
    const gasRow = await addRow(userId, may.id, {
      description: "SHELL",
      amount: "4.0000",
      date: "2026-05-04",
      categoryId: gas,
      merchant: "Shell",
      categorizationNote: "Station miscoded.",
    });
    await addRow(userId, may.id, {
      description: "PAYMENT THANK YOU",
      amount: "100.0000",
      date: "2026-05-10",
      categoryId: payment,
      direction: "credit",
      includeInSpending: false,
    });
    await addRow(userId, may.id, {
      description: "TRANSFER TO CHEQUING",
      amount: "50.0000",
      date: "2026-05-11",
      categoryId: transfer,
      includeInSpending: false,
      isTransfer: true,
    });
    await addRow(userId, june.id, {
      description: "COSTCO REFUND",
      amount: "10.0000",
      date: "2026-06-02",
      categoryId: groceries,
      direction: "credit",
      merchant: "Costco",
      subcategory: "Costco",
      categorizationNote: "Returned household item.",
    });
    await addRow(userId, june.id, {
      description: "INTEREST",
      amount: "6.0000",
      date: "2026-06-17",
      categoryId: fees,
    });
    await addRow(userId, june.id, {
      description: "LCBO",
      amount: "2.0000",
      date: "2026-06-04",
      categoryId: alcohol,
      merchant: "LCBO",
    });
    await addRow(userId, january.id, {
      description: "GROCERIES",
      amount: "7.0000",
      date: "2026-01-04",
      categoryId: groceries,
    });
    for (const statement of [february, march, april]) {
      await addRow(userId, statement.id, {
        description: "GROCERIES",
        amount: "3.0000",
        date: statement.periodEnd.toISOString().slice(0, 10),
        categoryId: groceries,
      });
    }
    await addRow(userId, september.id, {
      description: "GROCERIES",
      amount: "10.0000",
      date: "2026-09-04",
      categoryId: groceries,
    });
    await addRow(userId, november.id, {
      description: "GROCERIES",
      amount: "10.0000",
      date: "2025-11-04",
      categoryId: groceries,
    });

    const focused = await client.get(`/api/analytics/report?statementIds=${may.id},${june.id}`);
    expect(focused.status).toBe(200);
    const report = focused.body.data.report;
    expect(report.summary).toEqual({
      netSpending: "102.00",
      averagePerStatement: "51.00",
      largestStatement: { periodLabel: "May 18", amount: "104.00" },
      largestCategory: { name: "Groceries", amount: "70.00" },
    });
    expect(report.statementCount).toBe(2);
    expect(report.periods.map((period: { periodLabel: string; netSpending: string }) => [period.periodLabel, period.netSpending])).toEqual([
      ["May 18", "104.00"],
      ["Jun 17", "-2.00"],
    ]);
    expect(report.categories.map((category: { name: string; total: string; share: string }) => [category.name, category.total, category.share])).toEqual([
      ["Groceries", "70.00", "0.6863"],
      ["Eating out", "20.00", "0.1961"],
      ["Fees and interest", "6.00", "0.0588"],
      ["Gas", "4.00", "0.0392"],
      ["Alcohol", "2.00", "0.0196"],
    ]);
    expect(report.categories.map((category: { name: string }) => category.name)).not.toContain("Payment");
    expect(report.categories.map((category: { name: string }) => category.name)).not.toContain("Transfer");
    const groceryCells = report.categories[0].byStatement;
    expect(groceryCells[may.id]).toBe("80.00");
    expect(groceryCells[june.id]).toBe("-10.00");
    expect(report.categories[1].byStatement[june.id]).toBeNull();
    expect(report.categories[0].subcategories).toEqual([{ name: "Costco", amount: "70.00", share: "1.0000" }]);
    expect(report.chart.map((bar: { name: string; amount: string; miscellaneous: boolean }) => [bar.name, bar.amount, bar.miscellaneous])).toEqual([
      ["Groceries", "70.00", false],
      ["Eating out", "20.00", false],
      ["Fees and interest", "6.00", false],
      ["Miscellaneous", "6.00", true],
    ]);
    expect(report.miscellaneous).toEqual([
      { name: "Gas", amount: "4.00", share: "0.0392" },
      { name: "Alcohol", amount: "2.00", share: "0.0196" },
    ]);
    expect(report.periodNote).toBe(
      "May 18 was the largest period at 104.00. A 10.00 refund on Jun 17 pulled that period below May 18. Returned household item. Jun 17 was the lightest period at -2.00.",
    );
    expect(report.closeCalls).toEqual(["Returned household item.", "Station miscoded."]);
    expect(report.statements).toHaveLength(2);

    const mayOnly = await client.get(`/api/analytics/report?statementIds=${may.id}`);
    expect(mayOnly.body.data.report.statementCount).toBe(1);
    expect(mayOnly.body.data.report.statements).toHaveLength(1);
    expect(mayOnly.body.data.report.summary.netSpending).toBe("104.00");

    const presets = await Promise.all([
      client.get("/api/analytics/report?preset=last_3_months"),
      client.get("/api/analytics/report?preset=ytd"),
      client.get("/api/analytics/report?preset=all_time"),
      client.get("/api/analytics/report?preset=year&year=2025"),
      client.get("/api/analytics/report?preset=last_6_months"),
    ]);
    expect(presets.map((response) => response.body.data.report.summary.netSpending)).toEqual([
      "112.00",
      "128.00",
      "138.00",
      "10.00",
      "121.00",
    ]);
    expect(presets[0]?.body.data.report.statements.map((statement: { periodLabel: string }) => statement.periodLabel)).toEqual([
      "May 18",
      "Jun 17",
      "Sep 17",
    ]);
    expect(presets[3]?.body.data.report.statementCount).toBe(1);

    const empty = await client.get("/api/analytics/report?statementIds=");
    expect(empty.status).toBe(200);
    expect(empty.body.data.report.summary.netSpending).toBe("0.00");
    expect(empty.body.data.report.categories).toEqual([]);

    const edited = await client
      .patch(`/api/transactions/${gasRow.id}`)
      .set("x-tallyho-request", "1")
      .send({ categoryId: groceries });
    expect(edited.status).toBe(200);
    const moved = await client.get(`/api/analytics/report?statementIds=${may.id},${june.id}`);
    expect(moved.body.data.report.summary.netSpending).toBe("102.00");
    expect(moved.body.data.report.categories[0]).toMatchObject({ name: "Groceries", total: "74.00" });
    expect(moved.body.data.report.categories.map((category: { name: string }) => category.name)).not.toContain("Gas");
    expect(moved.body.data.report.miscellaneous).toEqual([{ name: "Alcohol", amount: "2.00", share: "0.0196" }]);

    const other = await signUp();
    const hidden = await other.client.get(`/api/analytics/report?statementIds=${may.id}`);
    expect(hidden.status).toBe(404);
    const theirs = await other.client.get("/api/analytics/report?preset=all_time");
    expect(theirs.body.data.report.summary.netSpending).toBe("0.00");
    expect(theirs.body.data.report.statementCount).toBe(0);
    expect(modelCalls).toBe(0);
  });
});
