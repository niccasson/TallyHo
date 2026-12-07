import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { env } from "../../config/env.js";
import { prisma } from "../../db/client.js";
import { createPool } from "../../db/pool.js";
import type { Categorizer } from "../categorization/categorize.js";
import type { StatementParser } from "./parser.js";
import { statementFilePath } from "./storage.js";
import { MAX_UPLOAD_BYTES, type ParsePdfResult } from "./values.js";

const storageDir = mkdtempSync(join(tmpdir(), "tallyho-statements-"));
const pool = createPool(env.database.connectionString);
const emails: string[] = [];
const password = "correct-horse-battery";

const grocery = {
  transactionDate: "2026-05-20",
  postedDate: "2026-05-21",
  description: "GROCERY STORE",
  amount: "42.18",
  currency: "CAD",
  direction: "debit" as const,
};

function okResult(filename = ""): ParsePdfResult {
  const november = filename.toLowerCase().includes("nov");
  return {
    format: "pdf",
    periodStart: november ? "2025-11-18" : "2026-05-18",
    periodEnd: november ? "2025-12-17" : "2026-06-17",
    periodLabel: november ? "Nov 17, 2025" : "Jun 17, 2026",
    transactions: [{ ...grocery, description: filename === "RECOVERED" ? "RECOVERED" : "GROCERY STORE" }],
    warnings: [],
    errors: [],
  };
}

let parsePdf: StatementParser["parsePdf"] = async (input) => okResult(input.filename);
const parser: StatementParser = {
  parsePdf: (input) => parsePdf(input),
};
const groceryDecision = (request: Parameters<Categorizer["categorize"]>[0]) =>
  request.transactions.map((transaction) => ({
    index: transaction.index,
    category: "Groceries",
    subcategory: null,
    includeInSpending: true,
    exclusionReason: null,
    categorizationNote: null,
  }));
let categorize: Categorizer["categorize"] = groceryDecision;
const categorizer: Categorizer = {
  categorize: (request) => categorize(request),
};
const app = createApp(pool, { parser, categorizer, storageDir, maxUploadBytes: 128 });

function nextEmail() {
  const email = `phase4-${randomUUID()}@example.com`;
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

async function createAccount(client: request.SuperAgentTest, name: string) {
  const response = await client.post("/api/accounts").set("x-tallyho-request", "1").send({
    name,
    accountType: "credit_card",
  });
  expect(response.status).toBe(201);
  return response.body.data.account.id as string;
}

function pdfBytes(label: string) {
  return Buffer.from(`%PDF-1.4\n% ${label}\n`);
}

function upload(
  client: request.SuperAgentTest,
  accountId: string,
  label: string,
  options: { filename?: string; bytes?: Buffer } = {},
) {
  const filename = options.filename ?? `${label}.pdf`;
  return client
    .post("/api/statements")
    .set("x-tallyho-request", "1")
    .field("accountId", accountId)
    .attach("files", options.bytes ?? pdfBytes(filename), {
      filename,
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
  parsePdf = async (input) => okResult(input.filename);
  categorize = groceryDecision;
});

afterAll(async () => {
  const users = await prisma.user.findMany({
    where: { email: { in: emails } },
    select: { id: true },
  });
  const ids = users.map((user) => user.id);
  await prisma.transaction.deleteMany({ where: { userId: { in: ids } } });
  await prisma.categorizationRun.deleteMany({ where: { statement: { userId: { in: ids } } } });
  await prisma.statement.deleteMany({ where: { userId: { in: ids } } });
  await prisma.account.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
  await pool.end();
  rmSync(storageDir, { recursive: true, force: true });
});

describe("statements", () => {
  it("stores a parsed PDF and reports 100% when the import finishes", async () => {
    let release: (rows: Awaited<ReturnType<Categorizer["categorize"]>>) => void = () => undefined;
    const gate = new Promise<Awaited<ReturnType<Categorizer["categorize"]>>>((resolve) => {
      release = resolve;
    });
    categorize = async () => gate;

    const client = await signUp();
    const accountId = await createAccount(client, "BMO CashBack");
    try {
      const created = await upload(client, accountId, "May 18", { filename: "slow.pdf" });
      expect(created.status).toBe(202);
      expect(created.body.data.statement.periodStart).toBe("2026-05-18");
      expect(created.body.data.statement.periodEnd).toBe("2026-06-17");
      expect(created.body.data.statement.periodLabel).toBe("Jun 17, 2026");
      expect(JSON.stringify(created.body)).not.toContain("passwordHash");
      const statementId = created.body.data.statement.id as string;

      let stage = "";
      for (let attempt = 0; attempt < 50 && stage !== "categorizing"; attempt += 1) {
        const running = await client.get(`/api/statements/${statementId}/progress`);
        stage = running.body.data?.progress?.progressStage ?? "";
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(stage).toBe("categorizing");

      release(groceryDecision({ transactions: [{ index: 0, transactionDate: "2026-05-20", description: "GROCERY STORE", amount: "42.18", currency: "CAD", direction: "debit" }], categories: ["Groceries"] }));
      const done = await waitFor(client, statementId, "imported");
      expect(done.body.data.progress).toMatchObject({
        status: "imported",
        progressStage: "complete",
        progressPercent: 100,
      });

      const detail = await client.get(`/api/statements/${statementId}`);
      expect(detail.body.data.transactions).toEqual([
        expect.objectContaining({ description: "GROCERY STORE", amount: "42.18", direction: "debit" }),
      ]);
      const stored = await prisma.statement.findUniqueOrThrow({ where: { id: statementId } });
      expect(existsSync(statementFilePath(storageDir, stored.userId, statementId))).toBe(true);

      const edited = await client
        .patch(`/api/statements/${statementId}/transactions/${detail.body.data.transactions[0].id}`)
        .set("x-tallyho-request", "1")
        .send({ description: "Market", amount: "40.00" });
      expect(edited.status).toBe(200);
      expect(edited.body.data.transaction.description).toBe("Market");
      expect(edited.body.data.transaction.amount).toBe("40.00");
      const original = await prisma.transaction.findUniqueOrThrow({
        where: { id: detail.body.data.transactions[0].id as string },
      });
      expect(original.normalizedDescription).toBe("GROCERY STORE");
    } finally {
      release([]);
    }
  });

  it("rejects a repeated file, a bad row set, and another user's statement", async () => {
    const client = await signUp();
    const accountId = await createAccount(client, "Chequing");
    const bytes = pdfBytes("same-bytes");
    const first = await upload(client, accountId, "May card", { bytes, filename: "may.pdf" });
    expect(first.status).toBe(202);
    const statementId = first.body.data.statement.id as string;
    await waitFor(client, statementId, "imported");

    const duplicate = await upload(client, accountId, "May card again", { bytes, filename: "copy.pdf" });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe("DUPLICATE_FILE");

    parsePdf = async () => ({
      format: "pdf",
      periodStart: "2026-05-18",
      periodEnd: "2026-06-17",
      periodLabel: "Jun 17, 2026",
      transactions: [grocery],
      warnings: [],
      errors: [{ row: 2, field: "amount", message: "Amount must be greater than zero." }],
    });
    const failed = await upload(client, accountId, "Broken", { filename: "broken.pdf" });
    expect(failed.status).toBe(202);
    const failedId = failed.body.data.statement.id as string;
    const progress = await waitFor(client, failedId, "failed");
    expect(progress.body.data.progress.progressStage).toBe("failed");
    expect(progress.body.data.progress.errorDetails).toEqual([
      { row: 2, field: "amount", message: "Amount must be greater than zero." },
    ]);
    expect(await prisma.transaction.count({ where: { statementId: failedId } })).toBe(0);

    parsePdf = async () => okResult("RECOVERED");
    const retried = await client.post(`/api/statements/${failedId}/retry`).set("x-tallyho-request", "1");
    expect(retried.status).toBe(202);
    await waitFor(client, failedId, "imported");
    const recovered = await client.get(`/api/statements/${failedId}`);
    expect(recovered.body.data.transactions[0].description).toBe("RECOVERED");

    const other = await signUp();
    const hidden = await other.get(`/api/statements/${statementId}`);
    expect(hidden.status).toBe(404);
    const removed = await other.delete(`/api/statements/${statementId}`).set("x-tallyho-request", "1");
    expect(removed.status).toBe(404);
    const stillThere = await client.get(`/api/statements/${statementId}`);
    expect(stillThere.status).toBe(200);

    const deleted = await client.delete(`/api/statements/${statementId}`).set("x-tallyho-request", "1");
    expect(deleted.status).toBe(200);
    const owner = await prisma.statement.findUnique({ where: { id: statementId } });
    expect(owner).toBeNull();
    expect(await prisma.transaction.count({ where: { statementId } })).toBe(0);
  });

  it("searches and filters the signed-in user's statements", async () => {
    const client = await signUp();
    const cardId = await createAccount(client, "Rewards Card");
    const bankId = await createAccount(client, "Everyday Chequing");
    const may = await upload(client, cardId, "May card", { filename: "may-card.pdf" });
    const november = await upload(client, bankId, "Nov chequing", { filename: "nov-chequing.pdf" });
    expect(may.status).toBe(202);
    expect(november.status).toBe(202);
    await waitFor(client, may.body.data.statement.id as string, "imported");
    await waitFor(client, november.body.data.statement.id as string, "imported");

    const byLabel = await client.get("/api/statements").query({ search: "nov" });
    expect(byLabel.body.data.statements.map((statement: { periodLabel: string }) => statement.periodLabel)).toEqual([
      "Nov 17, 2025",
    ]);

    const byAccount = await client.get("/api/statements").query({ search: "rewards" });
    expect(byAccount.body.data.statements).toHaveLength(1);
    expect(byAccount.body.data.statements[0].accountName).toBe("Rewards Card");

    const byFile = await client.get("/api/statements").query({ search: "may-card.pdf" });
    expect(byFile.body.data.statements).toHaveLength(1);

    const byAccountId = await client.get("/api/statements").query({ accountId: bankId });
    expect(byAccountId.body.data.statements).toHaveLength(1);

    const year = await client.get("/api/statements").query({ year: "2025" });
    expect(year.body.data.statements.map((statement: { periodLabel: string }) => statement.periodLabel)).toEqual([
      "Nov 17, 2025",
    ]);

    const range = await client.get("/api/statements").query({ from: "2026-06-01", to: "2026-06-30" });
    expect(range.body.data.statements.map((statement: { periodLabel: string }) => statement.periodLabel)).toEqual([
      "Jun 17, 2026",
    ]);

    const other = await signUp();
    const isolated = await other.get("/api/statements");
    expect(isolated.body.data.statements).toEqual([]);
  });

  it("imports several PDFs and reports a file that is not a PDF", async () => {
    const client = await signUp();
    const accountId = await createAccount(client, "BMO CashBack");
    const response = await client
      .post("/api/statements")
      .set("x-tallyho-request", "1")
      .field("accountId", accountId)
      .attach("files", pdfBytes("may-card.pdf"), {
        filename: "may-card.pdf",
        contentType: "application/pdf",
      })
      .attach("files", pdfBytes("nov-chequing.pdf"), {
        filename: "nov-chequing.pdf",
        contentType: "application/pdf",
      })
      .attach("files", Buffer.from("hello"), { filename: "notes.txt", contentType: "text/plain" });

    expect(response.status).toBe(202);
    expect(response.body.data.failures).toEqual([{ filename: "notes.txt", message: "Upload a PDF file." }]);
    expect(
      response.body.data.statements
        .map((statement: { periodLabel: string }) => statement.periodLabel)
        .sort(),
    ).toEqual(["Jun 17, 2026", "Nov 17, 2025"]);
  });

  it("rejects unauthenticated, unsafe, and invalid uploads", async () => {
    const anonymous = await request(app).get("/api/statements");
    expect(anonymous.status).toBe(401);

    const client = await signUp();
    const accountId = await createAccount(client, "Savings");
    const noCsrf = await client.post("/api/statements").field("accountId", accountId).attach("files", Buffer.from("x"), {
      filename: "x.pdf",
      contentType: "application/pdf",
    });
    expect(noCsrf.status).toBe(403);

    const wrongType = await client
      .post("/api/statements")
      .set("x-tallyho-request", "1")
      .field("accountId", accountId)
      .attach("files", Buffer.from("hello"), { filename: "notes.txt", contentType: "text/plain" });
    expect(wrongType.status).toBe(400);

    const tooBig = await client
      .post("/api/statements")
      .set("x-tallyho-request", "1")
      .field("accountId", accountId)
      .attach("files", Buffer.alloc(129, 97), { filename: "big.pdf", contentType: "application/pdf" });
    expect(tooBig.status).toBe(400);
    expect(tooBig.body.error.message).toContain("128 bytes");
    expect(MAX_UPLOAD_BYTES).toBe(5 * 1024 * 1024);
  });
});
