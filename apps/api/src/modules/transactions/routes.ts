import { Prisma, type Category, type Transaction } from "@prisma/client";
import { Router } from "express";
import type { Request, RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../../db/client.js";
import { HttpError } from "../../lib/http-error.js";
import { parseBody } from "../../lib/validate.js";
import { requireUser } from "../../middleware/require-user.js";
import { calendarDate, formatCalendarDate, formatMoney, normalizeMoney } from "../statements/values.js";

const PAGE_SIZE_DEFAULT = 50;
const PAGE_SIZE_MAX = 100;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a YYYY-MM-DD date.");

const updateSchema = z
  .object({
    transactionDate: isoDate.optional(),
    postedDate: isoDate.nullable().optional(),
    description: z.string().trim().min(1).max(500).optional(),
    merchant: z
      .string()
      .trim()
      .max(120)
      .nullable()
      .optional()
      .transform((value) => (value === "" ? null : value)),
    amount: z.string().trim().optional(),
    direction: z.enum(["debit", "credit"]).optional(),
    notes: z
      .string()
      .trim()
      .max(500)
      .nullable()
      .optional()
      .transform((value) => (value === "" ? null : value)),
    categoryId: z.string().uuid().nullable().optional(),
    isTransfer: z.boolean().optional(),
  })
  .refine((value) => Object.values(value).some((item) => item !== undefined), {
    message: "Choose a field to update.",
  });

type TransactionRow = Transaction & {
  category: Pick<Category, "id" | "name" | "color"> | null;
  statement: {
    id: string;
    periodLabel: string;
    account: { id: string; name: string };
  };
};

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

function parseUuid(value: string) {
  if (!z.string().uuid().safeParse(value).success) {
    throw new HttpError(404, "NOT_FOUND", "Transaction not found.");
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

function toTransaction(transaction: TransactionRow) {
  return {
    id: transaction.id,
    transactionDate: formatCalendarDate(transaction.transactionDate),
    postedDate: transaction.postedDate ? formatCalendarDate(transaction.postedDate) : null,
    description: transaction.description,
    importedDescription: transaction.normalizedDescription,
    merchant: transaction.merchant,
    amount: formatMoney(transaction.amount),
    currency: transaction.currency.trim(),
    direction: transaction.direction,
    notes: transaction.notes,
    isTransfer: transaction.isTransfer,
    includeInSpending: transaction.includeInSpending,
    categorySource: transaction.categorySource,
    subcategory: transaction.subcategory,
    exclusionReason: transaction.exclusionReason,
    categorizationNote: transaction.categorizationNote,
    category: transaction.category
      ? { id: transaction.category.id, name: transaction.category.name, color: transaction.category.color }
      : null,
    account: { id: transaction.statement.account.id, name: transaction.statement.account.name },
    statement: { id: transaction.statement.id, periodLabel: transaction.statement.periodLabel },
  };
}

const include = {
  category: { select: { id: true, name: true, color: true } },
  statement: {
    select: {
      id: true,
      periodLabel: true,
      account: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.TransactionInclude;

export function transactionsRouter() {
  const router = Router();
  router.use(requireUser);
  router.get("/", asyncHandler(listTransactions));
  router.get("/:id", asyncHandler(getTransaction));
  router.patch("/:id", asyncHandler(updateTransaction));
  router.delete("/:id", asyncHandler(deleteTransaction));
  return router;
}

async function listTransactions(request: Request, response: Parameters<RequestHandler>[1]) {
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
  if (query.statementId) {
    const statement = await prisma.statement.findFirst({
      where: { id: query.statementId, userId: ownerId },
      select: { id: true },
    });
    if (!statement) {
      throw new HttpError(404, "NOT_FOUND", "Statement not found.");
    }
  }

  const where: Prisma.TransactionWhereInput = {
    userId: ownerId,
    ...(query.statementId ? { statementId: query.statementId } : {}),
    ...(query.accountId ? { statement: { accountId: query.accountId } } : {}),
    ...(query.direction ? { direction: query.direction } : {}),
    ...(query.categoryId === "uncategorized"
      ? { categoryId: null }
      : query.categoryId
        ? { categoryId: query.categoryId }
        : {}),
    ...(query.from || query.to
      ? {
          transactionDate: {
            ...(query.from ? { gte: assertRealDate(query.from, "from") } : {}),
            ...(query.to ? { lte: assertRealDate(query.to, "to") } : {}),
          },
        }
      : {}),
    ...(query.search
      ? {
          OR: [
            { description: { contains: query.search, mode: "insensitive" } },
            { merchant: { contains: query.search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const orderBy: Prisma.TransactionOrderByWithRelationInput[] =
    query.sort === "amount"
      ? [{ amount: query.order }, { transactionDate: "desc" }, { id: "asc" }]
      : [{ transactionDate: query.order }, { id: "asc" }];

  const [count, transactions] = await Promise.all([
    prisma.transaction.count({ where }),
    prisma.transaction.findMany({
      where,
      include,
      orderBy,
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
  ]);

  const pageCount = Math.max(1, Math.ceil(count / query.pageSize));
  response.json({
    data: {
      transactions: transactions.map(toTransaction),
      count,
      page: query.page,
      pageSize: query.pageSize,
      pageCount,
    },
    meta: {
      count,
      page: query.page,
      pageSize: query.pageSize,
      pageCount,
    },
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
      statementId: z.string().uuid().optional(),
      categoryId: z.union([z.string().uuid(), z.literal("uncategorized")]).optional(),
      direction: z.enum(["debit", "credit"]).optional(),
      from: isoDate.optional(),
      to: isoDate.optional(),
      sort: z.enum(["date", "amount"]).optional(),
      order: z.enum(["asc", "desc"]).optional(),
      page: z.string().regex(/^[1-9]\d*$/).optional(),
      pageSize: z.string().regex(/^[1-9]\d*$/).optional(),
    })
    .safeParse({
      search: blank(first(request.query.search)),
      accountId: blank(first(request.query.accountId)),
      statementId: blank(first(request.query.statementId)),
      categoryId: blank(first(request.query.categoryId)),
      direction: blank(first(request.query.direction)),
      from: blank(first(request.query.from)),
      to: blank(first(request.query.to)),
      sort: blank(first(request.query.sort)),
      order: blank(first(request.query.order)),
      page: blank(first(request.query.page)),
      pageSize: blank(first(request.query.pageSize)),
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
  const pageSize = parsed.data.pageSize ? Number(parsed.data.pageSize) : PAGE_SIZE_DEFAULT;
  if (pageSize > PAGE_SIZE_MAX) {
    throw new HttpError(400, "VALIDATION_ERROR", "The request could not be processed.", [
      { path: "pageSize", message: `Use a page size of ${PAGE_SIZE_MAX} or less.` },
    ]);
  }
  return {
    ...parsed.data,
    sort: parsed.data.sort ?? "date",
    order: parsed.data.order ?? "desc",
    page: parsed.data.page ? Number(parsed.data.page) : 1,
    pageSize,
  };
}

async function getTransaction(request: Request, response: Parameters<RequestHandler>[1]) {
  const transaction = await ownedTransaction(userId(request), String(request.params.id));
  response.json({ data: { transaction: toTransaction(transaction) }, meta: {} });
}

async function updateTransaction(request: Request, response: Parameters<RequestHandler>[1]) {
  const ownerId = userId(request);
  const existing = await ownedTransaction(ownerId, String(request.params.id));
  const body = parseBody(updateSchema, request.body);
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

  let categoryName = existing.category?.name ?? null;
  const data: Prisma.TransactionUpdateInput = {
    ...(body.transactionDate ? { transactionDate: assertRealDate(body.transactionDate, "transactionDate") } : {}),
    ...(body.postedDate !== undefined
      ? { postedDate: body.postedDate ? assertRealDate(body.postedDate, "postedDate") : null }
      : {}),
    ...(body.description ? { description: body.description } : {}),
    ...(body.merchant !== undefined ? { merchant: body.merchant } : {}),
    ...(amount ? { amount } : {}),
    ...(body.direction ? { direction: body.direction } : {}),
    ...(body.notes !== undefined ? { notes: body.notes } : {}),
  };

  if (body.categoryId !== undefined) {
    const category = await availableCategory(ownerId, body.categoryId);
    categoryName = category?.name ?? null;
    if (category) {
      data.category = { connect: { id: category.id } };
      data.categorySource = "manual";
    } else if (existing.category) {
      data.category = { disconnect: true };
      data.categorySource = null;
    }
    if (category?.name === "Transfer") {
      data.isTransfer = true;
      data.includeInSpending = false;
    } else if (category?.name === "Payment") {
      data.includeInSpending = false;
    } else if (category) {
      data.isTransfer = false;
      data.includeInSpending = true;
    }
  }

  if (body.isTransfer !== undefined) {
    data.isTransfer = body.isTransfer;
    if (body.isTransfer) {
      data.includeInSpending = false;
    } else if (categoryName !== "Payment" && categoryName !== "Transfer") {
      data.includeInSpending = true;
    }
  }

  const updated = await prisma.transaction.update({
    where: { id: existing.id },
    data,
    include,
  });
  response.json({ data: { transaction: toTransaction(updated) }, meta: {} });
}

async function deleteTransaction(request: Request, response: Parameters<RequestHandler>[1]) {
  const existing = await ownedTransaction(userId(request), String(request.params.id));
  await prisma.transaction.delete({ where: { id: existing.id } });
  response.json({ data: { deleted: true }, meta: {} });
}

async function ownedTransaction(ownerId: string, transactionId: string) {
  const id = parseUuid(transactionId);
  const transaction = await prisma.transaction.findFirst({
    where: { id, userId: ownerId },
    include,
  });
  if (!transaction) {
    throw new HttpError(404, "NOT_FOUND", "Transaction not found.");
  }
  return transaction;
}

async function availableCategory(ownerId: string, categoryId: string | null) {
  if (categoryId === null) {
    return null;
  }
  const category = await prisma.category.findFirst({
    where: {
      id: categoryId,
      OR: [{ isSystem: true, userId: null }, { userId: ownerId }],
    },
  });
  if (!category) {
    throw new HttpError(404, "NOT_FOUND", "Category not found.");
  }
  return category;
}
