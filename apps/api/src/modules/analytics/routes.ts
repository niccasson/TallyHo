import { Prisma } from "@prisma/client";
import { Router } from "express";
import type { Request, RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../../db/client.js";
import { HttpError } from "../../lib/http-error.js";
import { requireUser } from "../../middleware/require-user.js";
import { formatCalendarDate } from "../statements/values.js";
import { buildReport, type AggregateRow, type NoteRow } from "./build-report.js";

const presets = ["last_3_months", "last_6_months", "ytd", "all_time", "year"] as const;

type AnalyticsOptions = {
  now?: () => Date;
};

type OwnedStatement = {
  id: string;
  periodLabel: string;
  periodStart: Date;
  periodEnd: Date;
  originalFilename: string;
  account: { name: string };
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

export function analyticsRouter(options: AnalyticsOptions = {}) {
  const now = options.now ?? (() => new Date());
  const router = Router();
  router.use(requireUser);
  router.get(
    "/report",
    asyncHandler(async (request, response) => {
      const report = await reportFor(userId(request), request, now());
      response.json({ data: { report }, meta: {} });
    }),
  );
  return router;
}

async function reportFor(ownerId: string, request: Request, now: Date) {
  const query = readQuery(request);
  if (query.accountId) {
    const account = await prisma.account.findFirst({
      where: { id: query.accountId, userId: ownerId },
      select: { id: true },
    });
    if (!account) {
      throw new HttpError(404, "NOT_FOUND", "Account not found.");
    }
  }

  const owned = await prisma.statement.findMany({
    where: {
      userId: ownerId,
      status: "imported",
      ...(query.accountId ? { accountId: query.accountId } : {}),
    },
    select: {
      id: true,
      periodLabel: true,
      periodStart: true,
      periodEnd: true,
      originalFilename: true,
      account: { select: { name: true } },
    },
  });

  const selected = query.explicitStatementIds
    ? selectedById(owned, query.statementIds)
    : resolvePreset(owned, query.preset ?? "last_6_months", query.year, now);
  const chronological = [...selected].sort(
    (left, right) => left.periodEnd.getTime() - right.periodEnd.getTime() || left.periodLabel.localeCompare(right.periodLabel),
  );
  const years = [...new Set(owned.map((statement) => statement.periodEnd.getUTCFullYear()))].sort((left, right) => right - left);

  const statements = chronological.map((statement) => ({
    id: statement.id,
    periodLabel: statement.periodLabel,
    periodStart: formatCalendarDate(statement.periodStart),
    periodEnd: formatCalendarDate(statement.periodEnd),
    accountName: statement.account.name,
    originalFilename: statement.originalFilename,
  }));

  const rows = chronological.length === 0 ? [] : await aggregateRows(ownerId, chronological.map((statement) => statement.id));
  const notes = chronological.length === 0 ? [] : await noteRows(ownerId, chronological.map((statement) => statement.id));
  const report = buildReport({ statements, rows, notes });
  return { ...report, years, statements };
}

function selectedById(owned: OwnedStatement[], ids: string[]) {
  const byId = new Map(owned.map((statement) => [statement.id, statement]));
  const selected = ids.map((id) => byId.get(id));
  if (selected.some((statement) => !statement)) {
    throw new HttpError(404, "NOT_FOUND", "Statement not found.");
  }
  return selected.filter((statement): statement is OwnedStatement => Boolean(statement));
}

export function resolvePreset(owned: OwnedStatement[], preset: (typeof presets)[number], year: number | undefined, now: Date) {
  const recent = [...owned].sort(
    (left, right) => right.periodEnd.getTime() - left.periodEnd.getTime() || right.id.localeCompare(left.id),
  );
  if (preset === "last_3_months") {
    return recent.slice(0, 3);
  }
  if (preset === "last_6_months") {
    return recent.slice(0, 6);
  }
  if (preset === "all_time") {
    return recent;
  }
  if (preset === "year") {
    if (!year) {
      throw new HttpError(400, "VALIDATION_ERROR", "Choose a year.");
    }
    return recent.filter((statement) => statement.periodEnd.getUTCFullYear() === year);
  }
  const start = Date.UTC(now.getFullYear(), 0, 1);
  const end = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return recent.filter((statement) => {
    const periodEnd = statement.periodEnd.getTime();
    return periodEnd >= start && periodEnd <= end;
  });
}

async function aggregateRows(ownerId: string, statementIds: string[]): Promise<AggregateRow[]> {
  const rows = await prisma.$queryRaw<
    Array<{
      statementId: string;
      categoryId: string | null;
      categoryName: string | null;
      color: string | null;
      subcategory: string | null;
      direction: "debit" | "credit";
      total: Prisma.Decimal | string;
    }>
  >(Prisma.sql`
    SELECT
      t."statementId" AS "statementId",
      t."categoryId" AS "categoryId",
      c."name" AS "categoryName",
      c."color" AS "color",
      COALESCE(NULLIF(btrim(t."subcategory"), ''), NULLIF(btrim(t."merchant"), ''), 'Other') AS "subcategory",
      t."direction"::text AS "direction",
      SUM(t."amount") AS "total"
    FROM "public"."Transaction" t
    LEFT JOIN "public"."Category" c ON c."id" = t."categoryId"
    WHERE t."userId" = ${ownerId}::uuid
      AND t."statementId" IN (${Prisma.join(statementIds.map((id) => Prisma.sql`${id}::uuid`))})
      AND t."includeInSpending" = true
    GROUP BY 1, 2, 3, 4, 5, 6
  `);
  return rows.map((row) => ({
    statementId: row.statementId,
    categoryId: row.categoryId,
    categoryName: row.categoryName,
    color: row.color,
    subcategory: row.subcategory ?? "Other",
    direction: row.direction,
    total: row.total.toString(),
  }));
}

async function noteRows(ownerId: string, statementIds: string[]): Promise<NoteRow[]> {
  const notes = await prisma.transaction.findMany({
    where: {
      userId: ownerId,
      statementId: { in: statementIds },
      includeInSpending: true,
      categorizationNote: { not: null },
    },
    select: {
      statementId: true,
      categoryId: true,
      direction: true,
      amount: true,
      categorizationNote: true,
    },
    orderBy: [{ transactionDate: "asc" }, { id: "asc" }],
  });
  return notes.flatMap((note) => {
    const text = note.categorizationNote?.trim();
    if (!text) {
      return [];
    }
    return [
      {
        statementId: note.statementId,
        categoryId: note.categoryId,
        direction: note.direction,
        amount: note.amount.toString(),
        categorizationNote: text,
      },
    ];
  });
}

function readQuery(request: Request) {
  const first = (value: unknown) => (Array.isArray(value) ? value[0] : value);
  const text = (value: unknown) => {
    const raw = typeof first(value) === "string" ? first(value).trim() : "";
    return raw.length > 0 ? raw : undefined;
  };
  const parsed = z
    .object({
      preset: z.enum(presets).optional(),
      year: z
        .string()
        .regex(/^\d{4}$/)
        .optional()
        .transform((value) => (value ? Number(value) : undefined)),
      accountId: z.string().uuid().optional(),
    })
    .safeParse({
      preset: text(request.query.preset),
      year: text(request.query.year),
      accountId: text(request.query.accountId),
    });
  if (!parsed.success) {
    throw new HttpError(400, "VALIDATION_ERROR", "The report selection could not be read.");
  }
  const rawIds = first(request.query.statementIds);
  const explicitStatementIds = typeof rawIds === "string";
  const statementIds = explicitStatementIds
    ? rawIds
        .split(",")
        .map((id) => id.trim())
        .filter((id) => id.length > 0)
    : [];
  if (statementIds.some((id) => !z.string().uuid().safeParse(id).success)) {
    throw new HttpError(404, "NOT_FOUND", "Statement not found.");
  }
  if (parsed.data.preset === "year" && !explicitStatementIds && !parsed.data.year) {
    throw new HttpError(400, "VALIDATION_ERROR", "Choose a year.");
  }
  return { ...parsed.data, statementIds, explicitStatementIds };
}
