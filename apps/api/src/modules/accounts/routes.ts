import type { Account } from "@prisma/client";
import { Router } from "express";
import type { RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../../db/client.js";
import { HttpError } from "../../lib/http-error.js";
import { parseBody } from "../../lib/validate.js";
import { requireUser } from "../../middleware/require-user.js";

const accountTypeSchema = z.enum(["chequing", "savings", "credit_card", "other"]);

const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "Use a 3-letter currency code.");

const createAccountSchema = z.object({
  name: z.string().trim().min(1).max(80),
  institutionName: z.string().trim().max(80).nullable().optional(),
  accountType: accountTypeSchema,
  currency: currencySchema.optional().default("CAD"),
});

const updateAccountSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  institutionName: z.string().trim().max(80).nullable().optional(),
  accountType: accountTypeSchema.optional(),
  currency: currencySchema.optional(),
  archived: z.boolean().optional(),
});

function asyncHandler(handler: RequestHandler): RequestHandler {
  return (request, response, next) => {
    Promise.resolve(handler(request, response, next)).catch(next);
  };
}

function userId(request: Parameters<RequestHandler>[0]) {
  if (!request.userId) {
    throw new HttpError(401, "UNAUTHENTICATED", "Sign in required.");
  }
  return request.userId;
}

function blankToNull(value: string | null | undefined) {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

export function toAccount(account: Account) {
  return {
    id: account.id,
    name: account.name,
    institutionName: account.institutionName,
    accountType: account.accountType,
    currency: account.currency.trim(),
    archivedAt: account.archivedAt?.toISOString() ?? null,
    createdAt: account.createdAt.toISOString(),
    updatedAt: account.updatedAt.toISOString(),
  };
}

async function ownedAccount(ownerId: string, accountId: string) {
  if (!z.string().uuid().safeParse(accountId).success) {
    throw new HttpError(404, "NOT_FOUND", "Account not found.");
  }
  const account = await prisma.account.findFirst({
    where: { id: accountId, userId: ownerId },
  });
  if (!account) {
    throw new HttpError(404, "NOT_FOUND", "Account not found.");
  }
  return account;
}

export function accountsRouter() {
  const router = Router();
  router.use(requireUser);
  router.get("/", asyncHandler(listAccounts));
  router.get("/:id", asyncHandler(getAccount));
  router.post("/", asyncHandler(createAccount));
  router.patch("/:id", asyncHandler(updateAccount));
  router.delete("/:id", asyncHandler(archiveAccount));
  return router;
}

async function listAccounts(request: Parameters<RequestHandler>[0], response: Parameters<RequestHandler>[1]) {
  const includeArchived = request.query.includeArchived === "true";
  const accounts = await prisma.account.findMany({
    where: {
      userId: userId(request),
      ...(includeArchived ? {} : { archivedAt: null }),
    },
    orderBy: [{ name: "asc" }, { createdAt: "asc" }],
  });
  response.json({
    data: { accounts: accounts.map(toAccount) },
    meta: { count: accounts.length },
  });
}

async function getAccount(request: Parameters<RequestHandler>[0], response: Parameters<RequestHandler>[1]) {
  const account = await ownedAccount(userId(request), String(request.params.id));
  response.json({ data: { account: toAccount(account) }, meta: {} });
}

async function createAccount(request: Parameters<RequestHandler>[0], response: Parameters<RequestHandler>[1]) {
  const body = parseBody(createAccountSchema, request.body);
  const account = await prisma.account.create({
    data: {
      userId: userId(request),
      name: body.name,
      institutionName: blankToNull(body.institutionName),
      accountType: body.accountType,
      currency: body.currency,
    },
  });
  response.status(201).json({ data: { account: toAccount(account) }, meta: {} });
}

async function updateAccount(request: Parameters<RequestHandler>[0], response: Parameters<RequestHandler>[1]) {
  const ownerId = userId(request);
  const existing = await ownedAccount(ownerId, String(request.params.id));
  const body = parseBody(updateAccountSchema, request.body);
  const account = await prisma.account.update({
    where: { id: existing.id },
    data: {
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.institutionName !== undefined
        ? { institutionName: blankToNull(body.institutionName) }
        : {}),
      ...(body.accountType !== undefined ? { accountType: body.accountType } : {}),
      ...(body.currency !== undefined ? { currency: body.currency } : {}),
      ...(body.archived === true ? { archivedAt: existing.archivedAt ?? new Date() } : {}),
      ...(body.archived === false ? { archivedAt: null } : {}),
    },
  });
  response.json({ data: { account: toAccount(account) }, meta: {} });
}

async function archiveAccount(request: Parameters<RequestHandler>[0], response: Parameters<RequestHandler>[1]) {
  const existing = await ownedAccount(userId(request), String(request.params.id));
  const account = await prisma.account.update({
    where: { id: existing.id },
    data: { archivedAt: existing.archivedAt ?? new Date() },
  });
  response.json({ data: { account: toAccount(account) }, meta: {} });
}
