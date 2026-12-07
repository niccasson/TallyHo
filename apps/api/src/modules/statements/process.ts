import { readFile } from "node:fs/promises";
import { Prisma, type ProgressStage } from "@prisma/client";
import { env } from "../../config/env.js";
import { prisma } from "../../db/client.js";
import { logger } from "../../lib/logger.js";
import {
  applyDecisions,
  assertFitsContext,
  CategorizeError,
  categorizationPrompt,
  DEFAULT_CONTEXT_TOKENS,
  type AppliedCategory,
  type Categorizer,
  type CategorizeTransaction,
} from "../categorization/categorize.js";
import type { StatementParser } from "./parser.js";
import { statementFilePath } from "./storage.js";
import {
  calendarDate,
  formatCalendarDate,
  normalizeMoney,
  type ParsePdfResult,
  type RowError,
} from "./values.js";

export type StatementRuntime = {
  parser: StatementParser;
  storageDir: string;
  categorizer: Categorizer;
  contextTokenLimit?: number;
};

const running = new Set<string>();
const preparedParses = new Map<string, ParsePdfResult>();

export function enqueueStatement(runtime: StatementRuntime, statementId: string, parsed?: ParsePdfResult) {
  if (parsed) {
    preparedParses.set(statementId, parsed);
  }
  void processStatement(runtime, statementId);
}

export function enqueueReprocess(runtime: StatementRuntime, statementId: string) {
  void reprocessStatement(runtime, statementId);
}

export async function recoverInterruptedImports() {
  const cutoff = new Date(Date.now() - 2 * 60 * 1000);
  const stuck = await prisma.statement.findMany({
    where: { status: "processing", updatedAt: { lt: cutoff } },
    select: { id: true, transactions: { select: { id: true }, take: 1 } },
  });
  for (const statement of stuck) {
    if (statement.transactions.length > 0) {
      await restoreImported(statement.id, "Categorization was interrupted. The previous categories were kept.");
    } else {
      await markFailed(statement.id, 0, "The import was interrupted. Retry it.", []);
    }
  }
}

export async function processStatement(runtime: StatementRuntime, statementId: string) {
  if (running.has(statementId)) {
    return;
  }
  running.add(statementId);
  try {
    await runImport(runtime, statementId);
  } catch (error) {
    logger.error(
      { statementId, message: error instanceof Error ? error.message : "Import failed." },
      "statement import failed",
    );
    await markFailed(statementId, 0, "The import could not be completed.", []).catch(() => undefined);
  } finally {
    running.delete(statementId);
  }
}

async function runImport(runtime: StatementRuntime, statementId: string) {
  const statement = await prisma.statement.findUnique({
    where: { id: statementId },
    include: { account: true },
  });
  if (!statement || statement.status !== "processing") {
    return;
  }

  await updateProgress(statementId, "received", 10);
  await updateProgress(statementId, "parsing", 20);

  const prepared = preparedParses.get(statementId);
  preparedParses.delete(statementId);

  let parsed: ParsePdfResult;
  if (prepared) {
    parsed = prepared;
  } else {
    try {
      const bytes = await readFile(statementFilePath(runtime.storageDir, statement.userId, statement.id));
      parsed = await runtime.parser.parsePdf({
        bytes,
        filename: statement.originalFilename,
        currency: statement.account.currency.trim(),
      });
    } catch {
      await markFailed(statementId, 20, "The parser could not read this file.", []);
      return;
    }
  }

  await updateProgress(statementId, "normalizing", 50);
  if (parsed.errors.length > 0) {
    const fileError = parsed.errors.find((error) => error.row === null);
    await markFailed(
      statementId,
      50,
      fileError?.message ?? "Some rows could not be read. No transactions were saved.",
      parsed.errors,
    );
    return;
  }
  if (parsed.transactions.length === 0) {
    await markFailed(statementId, 50, "The file has no transactions.", []);
    return;
  }

  let rows;
  try {
    rows = parsed.transactions.map((transaction) => ({
      userId: statement.userId,
      statementId: statement.id,
      transactionDate: calendarDate(transaction.transactionDate),
      postedDate: transaction.postedDate ? calendarDate(transaction.postedDate) : null,
      description: requiredText(transaction.description, 500),
      normalizedDescription: requiredText(transaction.description, 500),
      amount: normalizeMoney(transaction.amount),
      currency: requiredCurrency(transaction.currency),
      direction: transaction.direction,
      includeInSpending: true,
    }));
  } catch {
    await markFailed(statementId, 50, "The parser returned a row that could not be saved.", []);
    return;
  }

  let categorized;
  try {
    categorized = await categorizeStatement(runtime, statement, rows);
  } catch (error) {
    await markFailed(statementId, 50, categorizeMessage(error), []);
    return;
  }

  await updateProgress(statementId, "saving", 90);
  const categorizedAt = new Date();
  try {
    await prisma.$transaction(async (tx) => {
      await tx.transaction.deleteMany({ where: { statementId } });
      await tx.categorizationRun.deleteMany({ where: { statementId } });
      await tx.transaction.createMany({
        data: rows.map((row, index) => ({
          ...row,
          ...categorized[index],
        })),
      });
      await tx.categorizationRun.create({
        data: {
          statementId,
          model: env.OLLAMA_MODEL,
          status: "succeeded",
          completedAt: categorizedAt,
        },
      });
      await tx.statement.update({
        where: { id: statementId },
        data: {
          status: "imported",
          progressPercent: 100,
          progressStage: "complete",
          errorMessage: null,
          errorDetails: Prisma.DbNull,
          categorizationModel: env.OLLAMA_MODEL,
          categorizedAt,
        },
      });
    });
  } catch {
    await markFailed(statementId, 90, "The transactions could not be saved.", []);
  }
}

export async function reprocessStatement(runtime: StatementRuntime, statementId: string) {
  if (running.has(statementId)) {
    return;
  }
  running.add(statementId);
  try {
    const statement = await prisma.statement.findUnique({
      where: { id: statementId },
      include: { account: true },
    });
    if (!statement || statement.status !== "processing") {
      return;
    }
    const stored = await prisma.transaction.findMany({
      where: { statementId, userId: statement.userId },
      orderBy: [{ transactionDate: "asc" }, { id: "asc" }],
    });
    if (stored.length === 0) {
      await restoreImported(statementId, "This statement has no transactions to categorize.");
      return;
    }
    const rows = stored.map((transaction) => ({
      id: transaction.id,
      transactionDate: formatCalendarDate(transaction.transactionDate),
      description: transaction.normalizedDescription ?? transaction.description,
      amount: transaction.amount.toString(),
      currency: transaction.currency.trim(),
      direction: transaction.direction,
    }));
    const categorized = await categorizeStatement(runtime, statement, rows);
    const categorizedAt = new Date();
    await updateProgress(statementId, "saving", 90);
    await prisma.$transaction(async (tx) => {
      for (let index = 0; index < stored.length; index += 1) {
        const row = stored[index];
        const applied = categorized[index];
        if (!row || !applied) {
          throw new CategorizeError("llama3.1 did not return a category for every row.");
        }
        await tx.transaction.update({
          where: { id: row.id },
          data: applied,
        });
      }
      await tx.categorizationRun.upsert({
        where: { statementId },
        create: {
          statementId,
          model: env.OLLAMA_MODEL,
          status: "succeeded",
          completedAt: categorizedAt,
        },
        update: {
          model: env.OLLAMA_MODEL,
          status: "succeeded",
          requestedAt: categorizedAt,
          completedAt: categorizedAt,
        },
      });
      await tx.statement.update({
        where: { id: statementId },
        data: {
          status: "imported",
          progressPercent: 100,
          progressStage: "complete",
          errorMessage: null,
          errorDetails: Prisma.DbNull,
          categorizationModel: env.OLLAMA_MODEL,
          categorizedAt,
        },
      });
    });
  } catch (error) {
    logger.error(
      { statementId, message: error instanceof Error ? error.message : "Categorization failed." },
      "statement reprocess failed",
    );
    await restoreImported(statementId, categorizeMessage(error)).catch(() => undefined);
  } finally {
    running.delete(statementId);
  }
}

async function categorizeStatement(
  runtime: StatementRuntime,
  statement: { id: string; userId: string },
  rows: Array<{
    transactionDate: Date | string;
    description: string;
    amount: string | Prisma.Decimal;
    currency: string;
    direction: "debit" | "credit";
  }>,
): Promise<AppliedCategory[]> {
  const categories = await prisma.category.findMany({
    where: { OR: [{ isSystem: true, userId: null }, { userId: statement.userId }] },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  const transactions: CategorizeTransaction[] = rows.map((row, index) => ({
    index,
    transactionDate: row.transactionDate instanceof Date ? formatCalendarDate(row.transactionDate) : row.transactionDate,
    description: row.description,
    amount: typeof row.amount === "string" ? row.amount : row.amount.toString(),
    currency: row.currency.trim(),
    direction: row.direction,
  }));
  const prompt = categorizationPrompt(
    transactions,
    categories.map((category) => category.name),
  );
  assertFitsContext(`${prompt.system}\n${prompt.user}`, runtime.contextTokenLimit ?? DEFAULT_CONTEXT_TOKENS);

  await updateProgress(statement.id, "categorizing", 50);
  const stopTicker = startCategorizingTicker(statement.id);
  try {
    const decisions = await runtime.categorizer.categorize({
      transactions,
      categories: categories.map((category) => category.name),
      onProgress: (fraction) => {
        void bumpCategorizing(statement.id, 50 + Math.floor(Math.min(1, fraction) * 39));
      },
    });
    return applyDecisions(rows.length, decisions, categories);
  } finally {
    stopTicker();
  }
}

function startCategorizingTicker(statementId: string) {
  const started = Date.now();
  const expectedMs = 22 * 60 * 1000;
  const timer = setInterval(() => {
    const elapsed = Date.now() - started;
    const percent = Math.min(89, 50 + Math.floor((elapsed / expectedMs) * 39));
    void bumpCategorizing(statementId, percent);
  }, 200);
  return () => clearInterval(timer);
}

async function bumpCategorizing(statementId: string, progressPercent: number) {
  await prisma.statement.updateMany({
    where: {
      id: statementId,
      status: "processing",
      progressStage: "categorizing",
      progressPercent: { lt: progressPercent },
    },
    data: { progressPercent },
  });
}

function categorizeMessage(error: unknown) {
  if (error instanceof CategorizeError) {
    return error.message;
  }
  return "llama3.1 did not return categories.";
}

async function restoreImported(statementId: string, message: string) {
  await prisma.statement.updateMany({
    where: { id: statementId, status: "processing" },
    data: {
      status: "imported",
      progressStage: "complete",
      progressPercent: 100,
      errorMessage: message.slice(0, 2000),
    },
  });
}

async function updateProgress(statementId: string, progressStage: ProgressStage, progressPercent: number) {
  await prisma.statement.updateMany({
    where: { id: statementId, status: "processing" },
    data: { progressStage, progressPercent },
  });
}

async function markFailed(
  statementId: string,
  progressPercent: number,
  message: string,
  errors: RowError[],
) {
  await prisma.statement.updateMany({
    where: { id: statementId, status: "processing" },
    data: {
      status: "failed",
      progressStage: "failed",
      progressPercent,
      errorMessage: message.slice(0, 2000),
      errorDetails: errors.length > 0 ? errors.slice(0, 50) : Prisma.DbNull,
    },
  });
}

function requiredText(value: string, max: number) {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) {
    throw new Error("Invalid text.");
  }
  return trimmed;
}

function requiredCurrency(value: string) {
  const currency = value.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new Error("Invalid currency.");
  }
  return currency;
}
