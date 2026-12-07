import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { env } from "../../config/env.js";
import { prisma } from "../../db/client.js";
import { createPool } from "../../db/pool.js";
import type { StatementParser } from "../statements/parser.js";
import type { ParsePdfResult } from "../statements/values.js";
import {
  applyDecisions,
  CategorizeError,
  createOllamaCategorizer,
  parseCategorizerJson,
  type Categorizer,
  type CategoryDecision,
} from "./categorize.js";

const storageDir = mkdtempSync(join(tmpdir(), "tallyho-categories-"));
const pool = createPool(env.database.connectionString);
const emails: string[] = [];
const password = "correct-horse-battery";
const groceries = "c1000000-0000-4000-8000-000000000001";
const uncategorized = "c1000000-0000-4000-8000-000000000016";
const eatingOut = "c1000000-0000-4000-8000-000000000002";

const grocery = {
  transactionDate: "2026-05-20",
  postedDate: "2026-05-21",
  description: "GROCERY STORE",
  amount: "42.18",
  currency: "CAD",
  direction: "debit" as const,
};

function okResult(): ParsePdfResult {
  return {
    format: "pdf",
    periodStart: "2026-05-18",
    periodEnd: "2026-06-17",
    periodLabel: "Jun 17, 2026",
    transactions: [grocery],
    warnings: [],
    errors: [],
  };
}

let parsePdf: StatementParser["parsePdf"] = async () => okResult();
const parser: StatementParser = { parsePdf: () => parsePdf({ bytes: Buffer.from("%PDF-"), filename: "statement.pdf", currency: "CAD" }) };

let calls = 0;
let categorize: Categorizer["categorize"] = async (input) =>
  input.transactions.map((transaction) => ({
    index: transaction.index,
    category: "Groceries",
    subcategory: "Costco",
    includeInSpending: true,
    exclusionReason: null,
    categorizationNote: "Household trip.",
  }));

const categorizer: Categorizer = {
  categorize: (input) => {
    calls += 1;
    return categorize(input);
  },
};

const app = createApp(pool, { parser, categorizer, storageDir, maxUploadBytes: 128 });

function nextEmail() {
  const email = `phase6-${randomUUID()}@example.com`;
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
  return client;
}

async function createAccount(client: request.SuperAgentTest) {
  const response = await client.post("/api/accounts").set("x-tallyho-request", "1").send({
    name: "BMO CashBack",
    accountType: "credit_card",
  });
  expect(response.status).toBe(201);
  return response.body.data.account.id as string;
}

function upload(client: request.SuperAgentTest, accountId: string, label: string) {
  return client
    .post("/api/statements")
    .set("x-tallyho-request", "1")
    .field("accountId", accountId)
    .attach("files", Buffer.from(`%PDF-1.4\n% ${label}\n`), {
      filename: `${label}.pdf`,
      contentType: "application/pdf",
    });
}

async function waitFor(client: request.SuperAgentTest, id: string, status: string) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const response = await client.get(`/api/statements/${id}/progress`);
    if (response.body.data?.progress?.status === status) {
      return response;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${status}`);
}

beforeEach(() => {
  calls = 0;
  parsePdf = async () => okResult();
  categorize = async (input) =>
    input.transactions.map((transaction) => ({
      index: transaction.index,
      category: "Groceries",
      subcategory: "Costco",
      includeInSpending: true,
      exclusionReason: null,
      categorizationNote: "Household trip.",
    }));
});

afterAll(async () => {
  const users = await prisma.user.findMany({
    where: { email: { in: emails } },
    select: { id: true },
  });
  const ids = users.map((user) => user.id);
  await prisma.transaction.deleteMany({ where: { userId: { in: ids } } });
  await prisma.categorizationRun.deleteMany({ where: { statement: { userId: { in: ids } } } });
  await prisma.category.deleteMany({ where: { userId: { in: ids } } });
  await prisma.statement.deleteMany({ where: { userId: { in: ids } } });
  await prisma.account.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
  await pool.end();
  rmSync(storageDir, { recursive: true, force: true });
});

describe("categorizer parsing", () => {
  it("reads a JSON category list and keeps an unknown name as Uncategorized", () => {
    const decisions = parseCategorizerJson(
      '{"transactions":[{"index":0,"category":"Not real","subcategory":null,"includeInSpending":true,"exclusionReason":null,"categorizationNote":"Close call."}]}',
    );
    const applied = applyDecisions(1, decisions, [
      { id: groceries, name: "Groceries" },
      { id: uncategorized, name: "Uncategorized" },
    ]);
    expect(applied[0]).toMatchObject({
      categoryId: uncategorized,
      categorizationNote: 'Close call. Model returned "Not real".',
      categorySource: "model",
      includeInSpending: true,
    });
  });

  it("keeps a failed model response free of the statement line", async () => {
    const secret = "SECRET-GROCERY-LINE";
    const client = createOllamaCategorizer({
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
        expect(body.messages[1]?.content).toContain(secret);
        return new Response(`upstream ${secret}`, { status: 500 });
      },
    });
    await expect(
      client.categorize({
        transactions: [
          {
            index: 0,
            transactionDate: "2026-05-20",
            description: secret,
            amount: "1.00",
            currency: "CAD",
            direction: "debit",
          },
        ],
        categories: ["Groceries"],
      }),
    ).rejects.toThrow(new CategorizeError("llama3.1 did not return categories."));
  });

  it("assembles a streamed llama3.1 reply into one decision per row", async () => {
    const payload = JSON.stringify({
      transactions: [
        {
          index: 0,
          category: "Groceries",
          subcategory: "Costco",
          includeInSpending: true,
          exclusionReason: null,
          categorizationNote: null,
        },
      ],
    });
    const stream = new ReadableStream({
      start(controller) {
        const encoder = new TextEncoder();
        controller.enqueue(encoder.encode(`${JSON.stringify({ message: { content: payload.slice(0, 20) } })}\n`));
        controller.enqueue(encoder.encode(`${JSON.stringify({ message: { content: payload.slice(20) }, done: true })}\n`));
        controller.close();
      },
    });
    const client = createOllamaCategorizer({
      fetchImpl: async () => new Response(stream, { status: 200 }),
    });
    const decisions = await client.categorize({
      transactions: [
        {
          index: 0,
          transactionDate: "2026-05-20",
          description: "COSTCO",
          amount: "42.18",
          currency: "CAD",
          direction: "debit",
        },
      ],
      categories: ["Groceries"],
    });
    expect(decisions).toEqual<CategoryDecision[]>([
      {
        index: 0,
        category: "Groceries",
        subcategory: "Costco",
        includeInSpending: true,
        exclusionReason: null,
        categorizationNote: null,
      },
    ]);
  });
});

describe("statement categorization", () => {
  it("stores one model pass and does not call the model again for reads or a manual edit", async () => {
    const client = await signUp();
    const accountId = await createAccount(client);
    const created = await upload(client, accountId, "May 18");
    expect(created.status).toBe(202);
    const statementId = created.body.data.statement.id as string;
    await waitFor(client, statementId, "imported");
    expect(calls).toBe(1);

    const detail = await client.get(`/api/statements/${statementId}`);
    expect(detail.body.data.transactions[0]).toMatchObject({
      categoryName: "Groceries",
      subcategory: "Costco",
      includeInSpending: true,
      categorizationNote: "Household trip.",
      categorySource: "model",
    });
    const run = await prisma.categorizationRun.findUniqueOrThrow({ where: { statementId } });
    expect(run.status).toBe("succeeded");
    expect(run.model).toBe("llama3.1");

    await client.get("/api/statements");
    await client.get("/api/transactions");
    expect(calls).toBe(1);

    const transactionId = detail.body.data.transactions[0].id as string;
    const edited = await client
      .patch(`/api/transactions/${transactionId}`)
      .set("x-tallyho-request", "1")
      .send({ categoryId: eatingOut, notes: "lunch" });
    expect(edited.status).toBe(200);
    expect(edited.body.data.transaction.categorySource).toBe("manual");
    expect(edited.body.data.transaction.category.name).toBe("Eating out");
    expect(calls).toBe(1);

    const again = await client.post(`/api/statements/${statementId}/reprocess`).set("x-tallyho-request", "1");
    expect(again.status).toBe(202);
    await waitFor(client, statementId, "imported");
    expect(calls).toBe(2);
    const replaced = await client.get(`/api/transactions/${transactionId}`);
    expect(replaced.body.data.transaction.category.name).toBe("Groceries");
    expect(replaced.body.data.transaction.categorySource).toBe("model");
    expect(replaced.body.data.transaction.notes).toBe("lunch");
    expect(await prisma.categorizationRun.count({ where: { statementId } })).toBe(1);
  });

  it("moves the bar through categorizing and reaches 100 only after the save", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    categorize = async (input) => {
      input.onProgress?.(0.2);
      await gate;
      return input.transactions.map((transaction) => ({
        index: transaction.index,
        category: "Groceries",
        subcategory: null,
        includeInSpending: true,
        exclusionReason: null,
        categorizationNote: null,
      }));
    };

    const client = await signUp();
    const accountId = await createAccount(client);
    try {
      const created = await upload(client, accountId, "Slow model");
      const statementId = created.body.data.statement.id as string;
      let progressPercent = 0;
      for (let attempt = 0; attempt < 40 && progressPercent < 51; attempt += 1) {
        const progress = await client.get(`/api/statements/${statementId}/progress`);
        progressPercent = progress.body.data.progress.progressPercent as number;
        if (progress.body.data.progress.progressStage === "categorizing" && progressPercent >= 51) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      const running = await client.get(`/api/statements/${statementId}/progress`);
      expect(running.body.data.progress.progressStage).toBe("categorizing");
      expect(running.body.data.progress.progressPercent).toBeGreaterThan(50);
      expect(running.body.data.progress.progressPercent).toBeLessThan(90);
      expect(await prisma.transaction.count({ where: { statementId } })).toBe(0);

      release();
      const done = await waitFor(client, statementId, "imported");
      expect(done.body.data.progress.progressPercent).toBe(100);
      expect(done.body.data.progress.progressStage).toBe("complete");
    } finally {
      release();
    }
  });

  it("fails the import with no rows when the model call fails or the file cannot fit", async () => {
    categorize = async () => {
      throw new CategorizeError("llama3.1 did not return categories.");
    };
    const client = await signUp();
    const accountId = await createAccount(client);
    const failed = await upload(client, accountId, "Model down");
    const failedId = failed.body.data.statement.id as string;
    const progress = await waitFor(client, failedId, "failed");
    expect(progress.body.data.progress.errorMessage).toBe("llama3.1 did not return categories.");
    expect(await prisma.transaction.count({ where: { statementId: failedId } })).toBe(0);
    expect(await prisma.categorizationRun.count({ where: { statementId: failedId } })).toBe(0);

    const tight = createApp(pool, {
      parser,
      categorizer,
      storageDir,
      maxUploadBytes: 128,
      contextTokenLimit: 64,
    });
    const tightClient = request.agent(tight);
    const registered = await tightClient
      .post("/api/auth/register")
      .set("x-tallyho-request", "1")
      .send({ email: nextEmail(), password });
    expect(registered.status).toBe(201);
    const before = calls;
    const account = await tightClient.post("/api/accounts").set("x-tallyho-request", "1").send({
      name: "Overflow",
      accountType: "credit_card",
    });
    const overflow = await upload(tightClient, account.body.data.account.id as string, "Too big");
    const overflowId = overflow.body.data.statement.id as string;
    const overflowProgress = await waitFor(tightClient, overflowId, "failed");
    expect(overflowProgress.body.data.progress.errorMessage).toContain("too large for one llama3.1 request");
    expect(calls).toBe(before);
    expect(await prisma.transaction.count({ where: { statementId: overflowId } })).toBe(0);
  });

  it("stores an unrecognized model category as Uncategorized and keeps the note", async () => {
    categorize = async (input) =>
      input.transactions.map((transaction) => ({
        index: transaction.index,
        category: "Bonus misc",
        subcategory: null,
        includeInSpending: true,
        exclusionReason: null,
        categorizationNote: "Close call.",
      }));
    const client = await signUp();
    const accountId = await createAccount(client);
    const created = await upload(client, accountId, "Unknown");
    const statementId = created.body.data.statement.id as string;
    await waitFor(client, statementId, "imported");
    const detail = await client.get(`/api/statements/${statementId}`);
    expect(detail.body.data.transactions[0].categoryName).toBe("Uncategorized");
    expect(detail.body.data.transactions[0].categorizationNote).toBe('Close call. Model returned "Bonus misc".');
  });

  it("keeps the previous categories when a second model call fails", async () => {
    const client = await signUp();
    const accountId = await createAccount(client);
    const created = await upload(client, accountId, "Keep");
    const statementId = created.body.data.statement.id as string;
    await waitFor(client, statementId, "imported");
    categorize = async () => {
      throw new CategorizeError("llama3.1 did not return categories.");
    };
    const again = await client.post(`/api/statements/${statementId}/reprocess`).set("x-tallyho-request", "1");
    expect(again.status).toBe(202);
    const progress = await waitFor(client, statementId, "imported");
    expect(progress.body.data.progress.errorMessage).toBe("llama3.1 did not return categories.");
    const detail = await client.get(`/api/statements/${statementId}`);
    expect(detail.body.data.transactions[0].categoryName).toBe("Groceries");
    expect(await prisma.transaction.count({ where: { statementId } })).toBe(1);
  });
});
