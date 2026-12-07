import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { Prisma, type Statement, type Transaction } from "@prisma/client";
import { Router } from "express";
import type { Request, RequestHandler } from "express";
import multer from "multer";
import { z } from "zod";
import { prisma } from "../../db/client.js";
import { HttpError } from "../../lib/http-error.js";
import { logger } from "../../lib/logger.js";
import { parseBody } from "../../lib/validate.js";
import { requireUser } from "../../middleware/require-user.js";
import { enqueueReprocess, enqueueStatement, type StatementRuntime } from "./process.js";
import type { ParsePdfResult } from "./values.js";
import { deleteStatementFile, statementFilePath, writeStatementFile } from "./storage.js";
import {
  calendarDate,
  formatCalendarDate,
  formatMoney,
  MAX_UPLOAD_BYTES,
  normalizeMoney,
  readRowErrors,
  uploadLimitMessage,
} from "./values.js";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a YYYY-MM-DD date.");

const uploadFieldsSchema = z.object({
  accountId: z.string().uuid(),
});

const updateTransactionSchema = z
  .object({
    transactionDate: isoDate.optional(),
    postedDate: isoDate.nullable().optional(),
    description: z.string().trim().min(1).max(500).optional(),
    amount: z.string().trim().optional(),
    direction: z.enum(["debit", "credit"]).optional(),
    notes: z
      .string()
      .trim()
      .max(500)
      .nullable()
      .optional()
      .transform((value) => (value === "" ? null : value)),
  })
  .refine((value) => Object.values(value).some((item) => item !== undefined), {
    message: "Choose a field to update.",
  });

function asyncHandler(handler: RequestHandler): RequestHandler {
  return (request, response, next) => {
    Promise.resolve(handler(request, response, next)).catch(next);
  };
}

function userId(request: Request) {
  if (!request.userId) {
    throw new HttpError(401, "UNAUTHENTICATED", "Sign in required.");
  }
  return request.userId;
}

function parseUuid(value: string, label: string) {
  if (!z.string().uuid().safeParse(value).success) {
    throw new HttpError(404, "NOT_FOUND", `${label} not found.`);
  }
  return value;
}

function assertRealDate(value: string, path: string) {
  try {
    return calendarDate(value);
  } catch {
    throw new HttpError(400, "VALIDATION_ERROR", "The request could not be processed.", [
      { path, message: "Use a real YYYY-MM-DD date." },
    ]);
  }
}

function pdfUpload(maxBytes: number): RequestHandler {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes, files: 12 },
  });
  return (request, response, next) => {
    upload.array("files", 12)(request, response, (error: unknown) => {
      if (isMulterLimit(error)) {
        next(new HttpError(400, "FILE_TOO_LARGE", uploadLimitMessage(maxBytes)));
        return;
      }
      if (error) {
        next(new HttpError(400, "INVALID_FILE", "The file could not be read."));
        return;
      }
      next();
    });
  };
}

function isMulterLimit(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "LIMIT_FILE_SIZE";
}

function toStatement(statement: Statement & { account?: { name: string } | null }) {
  return {
    id: statement.id,
    accountId: statement.accountId,
    accountName: statement.account?.name ?? null,
    originalFilename: statement.originalFilename,
    fileType: statement.fileType,
    periodStart: formatCalendarDate(statement.periodStart),
    periodEnd: formatCalendarDate(statement.periodEnd),
    periodLabel: statement.periodLabel,
    status: statement.status,
    progressPercent: statement.progressPercent,
    progressStage: statement.progressStage,
    errorMessage: statement.errorMessage,
    errorDetails: readRowErrors(statement.errorDetails),
    createdAt: statement.createdAt.toISOString(),
  };
}

function toProgress(statement: Statement) {
  return {
    id: statement.id,
    status: statement.status,
    progressPercent: statement.progressPercent,
    progressStage: statement.progressStage,
    errorMessage: statement.errorMessage,
    errorDetails: readRowErrors(statement.errorDetails),
  };
}

function toTransaction(
  transaction: Transaction & { category?: { name: string } | null },
) {
  return {
    id: transaction.id,
    transactionDate: formatCalendarDate(transaction.transactionDate),
    postedDate: transaction.postedDate ? formatCalendarDate(transaction.postedDate) : null,
    description: transaction.description,
    amount: formatMoney(transaction.amount),
    currency: transaction.currency.trim(),
    direction: transaction.direction,
    notes: transaction.notes,
    categoryName: transaction.category?.name ?? null,
    subcategory: transaction.subcategory,
    includeInSpending: transaction.includeInSpending,
    categorizationNote: transaction.categorizationNote,
    categorySource: transaction.categorySource,
  };
}

async function ownedStatement(ownerId: string, statementId: string) {
  const id = parseUuid(statementId, "Statement");
  const statement = await prisma.statement.findFirst({
    where: { id, userId: ownerId },
    include: { account: { select: { name: true } } },
  });
  if (!statement) {
    throw new HttpError(404, "NOT_FOUND", "Statement not found.");
  }
  return statement;
}

export function statementsRouter(runtime: StatementRuntime, maxUploadBytes = MAX_UPLOAD_BYTES) {
  const router = Router();
  router.use(requireUser);
  router.get("/", asyncHandler(listStatements));
  router.post("/", pdfUpload(maxUploadBytes), asyncHandler((request, response) => createStatements(runtime, request, response)));
  router.get("/:id/progress", asyncHandler(statementProgress));
  router.post("/:id/retry", asyncHandler((request, response) => retryStatement(runtime, request, response)));
  router.post("/:id/reprocess", asyncHandler((request, response) => reprocessImported(runtime, request, response)));
  router.get("/:id", asyncHandler(getStatement));
  router.delete("/:id", asyncHandler((request, response) => removeStatement(runtime, request, response)));
  router.patch("/:id/transactions/:transactionId", asyncHandler(updateTransaction));
  return router;
}

async function listStatements(request: Request, response: Parameters<RequestHandler>[1]) {
  const ownerId = userId(request);
  const query = readListQuery(request);
  if (query.accountId) {
    const account = await prisma.account.findFirst({
      where: { id: query.accountId, userId: ownerId },
      select: { id: true },
    });
    if (!account) {
      throw new HttpError(404, "NOT_FOUND", "Account not found.");
    }
  }

  const periodEnd: { gte?: Date; lte?: Date } = {};
  if (query.year) {
    periodEnd.gte = calendarDate(`${query.year}-01-01`);
    periodEnd.lte = calendarDate(`${query.year}-12-31`);
  }
  if (query.from) {
    const from = assertRealDate(query.from, "from");
    periodEnd.gte = periodEnd.gte && periodEnd.gte > from ? periodEnd.gte : from;
  }
  if (query.year) {
    periodEnd.lte = calendarDate(`${query.year}-12-31`);
  }

  const statements = await prisma.statement.findMany({
    where: {
      userId: ownerId,
      ...(query.accountId ? { accountId: query.accountId } : {}),
      ...(query.search
        ? {
            OR: [
              { originalFilename: { contains: query.search, mode: "insensitive" } },
              { periodLabel: { contains: query.search, mode: "insensitive" } },
              { account: { name: { contains: query.search, mode: "insensitive" } } },
            ],
          }
        : {}),
      ...(periodEnd.gte || periodEnd.lte ? { periodEnd } : {}),
      ...(query.to ? { periodStart: { lte: assertRealDate(query.to, "to") } } : {}),
    },
    include: { account: { select: { name: true } } },
    orderBy: [{ periodEnd: "desc" }, { createdAt: "desc" }],
  });

  response.json({
    data: { statements: statements.map(toStatement) },
    meta: { count: statements.length },
  });
}

function readListQuery(request: Request) {
  const first = (value: unknown) => (Array.isArray(value) ? value[0] : value);
  const blank = (value: unknown) => {
    const text = typeof value === "string" ? value.trim() : "";
    return text.length > 0 ? text : undefined;
  };
  const parsed = z
    .object({
      search: z.string().trim().max(80).optional(),
      accountId: z.string().uuid().optional(),
      year: z
        .string()
        .regex(/^\d{4}$/)
        .optional()
        .transform((value) => (value ? Number(value) : undefined))
        .refine((value) => value === undefined || (value >= 1900 && value <= 2200)),
      from: isoDate.optional(),
      to: isoDate.optional(),
    })
    .safeParse({
      search: blank(first(request.query.search)),
      accountId: blank(first(request.query.accountId)),
      year: blank(first(request.query.year)),
      from: blank(first(request.query.from)),
      to: blank(first(request.query.to)),
    });
  if (!parsed.success) {
    throw new HttpError(
      400,
      "VALIDATION_ERROR",
      "The request could not be processed.",
      parsed.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    );
  }
  if (parsed.data.from && parsed.data.to && parsed.data.from > parsed.data.to) {
    throw new HttpError(400, "VALIDATION_ERROR", "The request could not be processed.", [
      { path: "to", message: "The end date must be on or after the start." },
    ]);
  }
  return parsed.data;
}

async function createStatements(
  runtime: StatementRuntime,
  request: Request,
  response: Parameters<RequestHandler>[1],
) {
  const ownerId = userId(request);
  const files = Array.isArray(request.files) ? request.files : [];
  if (files.length === 0) {
    throw new HttpError(400, "FILE_REQUIRED", "Choose a PDF file.");
  }
  const fields = parseBody(uploadFieldsSchema, request.body);
  const account = await prisma.account.findFirst({
    where: { id: fields.accountId, userId: ownerId },
  });
  if (!account) {
    throw new HttpError(404, "NOT_FOUND", "Account not found.");
  }
  if (account.archivedAt) {
    throw new HttpError(400, "ACCOUNT_ARCHIVED", "Choose an account that is not archived.");
  }

  const statements = [];
  const failures: Array<{ filename: string; message: string }> = [];
  for (const file of files) {
    try {
      const statement = await importPdf(runtime, ownerId, account.id, file);
      statements.push(toStatement({ ...statement, account }));
    } catch (error) {
      if (files.length === 1) {
        throw error;
      }
      failures.push({
        filename: displayFilename(file.originalname),
        message: error instanceof HttpError ? error.message : "The file could not be imported.",
      });
    }
  }
  if (statements.length === 0) {
    throw new HttpError(400, "INVALID_FILE", failures[0]?.message ?? "Choose a PDF file.");
  }
  response.status(202).json({
    data: { statement: statements[0], statements, failures },
    meta: { count: statements.length },
  });
}

async function importPdf(
  runtime: StatementRuntime,
  ownerId: string,
  accountId: string,
  file: Express.Multer.File,
) {
  if (file.size === 0) {
    throw new HttpError(400, "FILE_EMPTY", "The file is empty.");
  }
  const filename = file.originalname.trim();
  if (!filename.toLowerCase().endsWith(".pdf")) {
    throw new HttpError(400, "INVALID_FILE", "Upload a PDF file.");
  }
  const mime = file.mimetype.split(";")[0]?.trim().toLowerCase() ?? "";
  if (mime && !["application/pdf", "application/octet-stream"].includes(mime)) {
    throw new HttpError(400, "INVALID_FILE", "Upload a PDF file.");
  }
  if (!file.buffer.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
    throw new HttpError(400, "INVALID_FILE", "Upload a PDF file.");
  }

  const account = await prisma.account.findFirst({ where: { id: accountId, userId: ownerId } });
  if (!account) {
    throw new HttpError(404, "NOT_FOUND", "Account not found.");
  }
  let parsed: ParsePdfResult;
  try {
    parsed = await runtime.parser.parsePdf({
      bytes: file.buffer,
      filename,
      currency: account.currency.trim(),
    });
  } catch {
    throw new HttpError(400, "PARSE_FAILED", "The parser could not read this file.");
  }
  if (!parsed.periodStart || !parsed.periodEnd || !parsed.periodLabel) {
    throw new HttpError(
      400,
      "PERIOD_UNREADABLE",
      parsed.errors[0]?.message ?? "The statement period could not be read from this PDF.",
    );
  }
  const periodStart = assertRealDate(parsed.periodStart, "periodStart");
  const periodEnd = assertRealDate(parsed.periodEnd, "periodEnd");
  if (periodStart > periodEnd) {
    throw new HttpError(400, "PERIOD_UNREADABLE", "The statement period could not be read from this PDF.");
  }

  const fileChecksum = createHash("sha256").update(file.buffer).digest("hex");
  const existing = await prisma.statement.findFirst({
    where: { userId: ownerId, fileChecksum },
  });
  if (existing) {
    throw new HttpError(409, "DUPLICATE_FILE", duplicateMessage(existing.status, existing.periodLabel), [
      { path: "statementId", message: existing.id },
    ]);
  }

  let statement: Statement;
  try {
    statement = await prisma.statement.create({
      data: {
        userId: ownerId,
        accountId,
        originalFilename: safeFilename(filename),
        fileType: "pdf",
        periodStart,
        periodEnd,
        periodLabel: parsed.periodLabel.slice(0, 40),
        fileChecksum,
        status: "processing",
        progressPercent: 0,
        progressStage: "received",
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new HttpError(409, "DUPLICATE_FILE", "That file was already imported.");
    }
    throw error;
  }

  try {
    await writeStatementFile(runtime.storageDir, ownerId, statement.id, file.buffer);
  } catch {
    await prisma.statement.delete({ where: { id: statement.id } }).catch(() => undefined);
    throw new HttpError(500, "STORAGE_FAILED", "The file could not be stored.");
  }

  enqueueStatement(runtime, statement.id, parsed);
  return statement;
}

function displayFilename(filename: string) {
  const base = filename.split(/[/\\]/).pop()?.replace(/[^\w.\- ()]+/g, "").slice(0, 180) ?? "";
  return base || "statement.pdf";
}

function safeFilename(filename: string) {
  const base = displayFilename(filename);
  return base.toLowerCase().endsWith(".pdf") ? base : "statement.pdf";
}

function duplicateMessage(status: Statement["status"], periodLabel: string) {
  if (status === "failed") {
    return `That file already failed to import (${periodLabel}). Open it and retry.`;
  }
  if (status === "processing") {
    return `That file is already being imported (${periodLabel}).`;
  }
  return `That file was already imported (${periodLabel}).`;
}

async function statementProgress(request: Request, response: Parameters<RequestHandler>[1]) {
  const statement = await ownedStatement(userId(request), String(request.params.id));
  response.json({ data: { progress: toProgress(statement) }, meta: {} });
}

async function getStatement(request: Request, response: Parameters<RequestHandler>[1]) {
  const statement = await ownedStatement(userId(request), String(request.params.id));
  const transactions = await prisma.transaction.findMany({
    where: { statementId: statement.id, userId: statement.userId },
    orderBy: [{ transactionDate: "asc" }, { description: "asc" }],
    include: { category: { select: { name: true } } },
  });
  response.json({
    data: {
      statement: toStatement(statement),
      transactions: transactions.map(toTransaction),
    },
    meta: { count: transactions.length },
  });
}

async function retryStatement(
  runtime: StatementRuntime,
  request: Request,
  response: Parameters<RequestHandler>[1],
) {
  const ownerId = userId(request);
  const statement = await ownedStatement(ownerId, String(request.params.id));
  if (statement.status !== "failed") {
    throw new HttpError(409, "IMPORT_NOT_FAILED", "Only a failed import can be retried.");
  }
  if (!existsSync(statementFilePath(runtime.storageDir, ownerId, statement.id))) {
    throw new HttpError(400, "FILE_MISSING", "The original file is no longer available.");
  }

  const updated = await prisma.statement.update({
    where: { id: statement.id },
    data: {
      status: "processing",
      progressPercent: 0,
      progressStage: "received",
      errorMessage: null,
      errorDetails: Prisma.DbNull,
    },
    include: { account: { select: { name: true } } },
  });
  enqueueStatement(runtime, updated.id);
  response.status(202).json({ data: { statement: toStatement(updated) }, meta: {} });
}

async function reprocessImported(
  runtime: StatementRuntime,
  request: Request,
  response: Parameters<RequestHandler>[1],
) {
  const statement = await ownedStatement(userId(request), String(request.params.id));
  if (statement.status === "processing") {
    throw new HttpError(409, "IMPORT_IN_PROGRESS", "This statement is already being processed.");
  }
  if (statement.status !== "imported") {
    throw new HttpError(409, "IMPORT_NOT_READY", "Only an imported statement can be categorized again.");
  }
  const updated = await prisma.statement.update({
    where: { id: statement.id },
    data: {
      status: "processing",
      progressPercent: 50,
      progressStage: "categorizing",
      errorMessage: null,
      errorDetails: Prisma.DbNull,
    },
    include: { account: { select: { name: true } } },
  });
  enqueueReprocess(runtime, updated.id);
  response.status(202).json({ data: { statement: toStatement(updated) }, meta: {} });
}

async function removeStatement(
  runtime: StatementRuntime,
  request: Request,
  response: Parameters<RequestHandler>[1],
) {
  const ownerId = userId(request);
  const statement = await ownedStatement(ownerId, String(request.params.id));
  if (statement.status === "processing") {
    throw new HttpError(409, "IMPORT_IN_PROGRESS", "This import is still running.");
  }

  await prisma.$transaction([
    prisma.categorizationRun.deleteMany({ where: { statementId: statement.id } }),
    prisma.transaction.deleteMany({ where: { statementId: statement.id, userId: ownerId } }),
    prisma.statement.delete({ where: { id: statement.id } }),
  ]);
  await deleteStatementFile(runtime.storageDir, ownerId, statement.id).catch((error: unknown) => {
    logger.warn(
      { statementId: statement.id, message: error instanceof Error ? error.message : "Delete failed." },
      "statement file delete failed",
    );
  });
  response.json({ data: { deleted: true }, meta: {} });
}

async function updateTransaction(request: Request, response: Parameters<RequestHandler>[1]) {
  const ownerId = userId(request);
  const statement = await ownedStatement(ownerId, String(request.params.id));
  if (statement.status !== "imported") {
    throw new HttpError(409, "IMPORT_NOT_READY", "This statement is not ready to edit.");
  }
  const transactionId = parseUuid(String(request.params.transactionId), "Transaction");
  const existing = await prisma.transaction.findFirst({
    where: { id: transactionId, statementId: statement.id, userId: ownerId },
  });
  if (!existing) {
    throw new HttpError(404, "NOT_FOUND", "Transaction not found.");
  }

  const body = parseBody(updateTransactionSchema, request.body);
  let amount: string | undefined;
  if (body.amount !== undefined) {
    try {
      amount = normalizeMoney(body.amount);
    } catch (error) {
      throw new HttpError(400, "VALIDATION_ERROR", "The request could not be processed.", [
        { path: "amount", message: error instanceof Error ? error.message : "Amount must be a positive number." },
      ]);
    }
  }

  const updated = await prisma.transaction.update({
    where: { id: existing.id },
    data: {
      ...(body.transactionDate ? { transactionDate: assertRealDate(body.transactionDate, "transactionDate") } : {}),
      ...(body.postedDate !== undefined
        ? { postedDate: body.postedDate ? assertRealDate(body.postedDate, "postedDate") : null }
        : {}),
      ...(body.description ? { description: body.description } : {}),
      ...(amount ? { amount } : {}),
      ...(body.direction ? { direction: body.direction } : {}),
      ...(body.notes !== undefined ? { notes: body.notes } : {}),
    },
  });
  response.json({ data: { transaction: toTransaction(updated) }, meta: {} });
}
