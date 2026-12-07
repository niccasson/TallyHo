import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma, readPrismaDatabaseIdentity } from "./client.js";
import { defaultCategories } from "./default-categories.js";
import { seedDefaultCategories } from "./seed-categories.js";

const groceriesId = defaultCategories[0].id;

class Rollback extends Error {
  constructor() {
    super("rollback");
    this.name = "Rollback";
  }
}

async function withRollback(run: (tx: Prisma.TransactionClient) => Promise<void>) {
  try {
    await prisma.$transaction(async (tx) => {
      await run(tx);
      throw new Rollback();
    });
  } catch (error) {
    if (error instanceof Rollback) {
      return;
    }
    throw error;
  }
}

async function createUser(tx: Prisma.TransactionClient) {
  return tx.user.create({
    data: {
      email: `${randomUUID()}@example.com`,
      passwordHash: "not-a-real-hash",
    },
  });
}

async function createStatement(tx: Prisma.TransactionClient, userId: string) {
  const account = await tx.account.create({
    data: {
      userId,
      name: "CashBack",
      accountType: "credit_card",
    },
  });
  const statement = await tx.statement.create({
    data: {
      userId,
      accountId: account.id,
      originalFilename: "november.pdf",
      fileType: "pdf",
      periodStart: new Date("2026-10-18T00:00:00.000Z"),
      periodEnd: new Date("2026-11-17T00:00:00.000Z"),
      openingBalance: new Prisma.Decimal("0.0000"),
      closingBalance: new Prisma.Decimal("10.1500"),
      periodLabel: "Nov 17",
      fileChecksum: randomUUID(),
    },
  });
  return { account, statement };
}

describe("TallyHo public schema", () => {
  beforeAll(async () => {
    await seedDefaultCategories(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("connects to database TallyHo on schema public", async () => {
    await expect(readPrismaDatabaseIdentity()).resolves.toEqual({
      database: "TallyHo",
      schema: "public",
    });
  });

  it("creates the financial tables in schema public", async () => {
    const rows = await prisma.$queryRaw<Array<{ table_name: string }>>`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name IN (
          'User',
          'Account',
          'Statement',
          'Transaction',
          'Category',
          'CategorizationRun'
        )
      ORDER BY table_name
    `;

    expect(rows.map((row) => row.table_name)).toEqual([
      "Account",
      "CategorizationRun",
      "Category",
      "Statement",
      "Transaction",
      "User",
    ]);
  });

  it("stores money as numeric and statement dates as calendar dates", async () => {
    const columns = await prisma.$queryRaw<
      Array<{ table_name: string; column_name: string; data_type: string; numeric_scale: number | null }>
    >`
      SELECT table_name, column_name, data_type, numeric_scale
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND (
          (table_name = 'Transaction' AND column_name IN ('amount', 'transactionDate'))
          OR (table_name = 'Statement' AND column_name IN ('openingBalance', 'periodStart'))
        )
    `;
    const byColumn = Object.fromEntries(columns.map((column) => [column.column_name, column]));

    expect(byColumn.amount?.data_type).toBe("numeric");
    expect(byColumn.amount?.numeric_scale).toBe(4);
    expect(byColumn.openingBalance?.data_type).toBe("numeric");
    expect(byColumn.transactionDate?.data_type).toBe("date");
    expect(byColumn.periodStart?.data_type).toBe("date");
  });

  it("seeds default categories repeatedly without duplicates", async () => {
    await seedDefaultCategories(prisma);
    await seedDefaultCategories(prisma);

    const categories = await prisma.category.findMany({
      where: { isSystem: true },
      orderBy: { name: "asc" },
    });

    expect(categories).toHaveLength(defaultCategories.length);
    expect(new Set(categories.map((category) => category.name)).size).toBe(categories.length);
    expect(categories.every((category) => category.userId === null)).toBe(true);
  });

  it("keeps a decimal amount and a calendar date without rounding", async () => {
    await withRollback(async (tx) => {
      const user = await createUser(tx);
      const { statement } = await createStatement(tx, user.id);
      const transaction = await tx.transaction.create({
        data: {
          userId: user.id,
          statementId: statement.id,
          transactionDate: new Date("2026-11-17T00:00:00.000Z"),
          description: "COSTCO",
          amount: new Prisma.Decimal("10.1500"),
          direction: "debit",
          categoryId: groceriesId,
          categorySource: "model",
        },
      });

      const stored = await tx.transaction.findUniqueOrThrow({ where: { id: transaction.id } });
      expect(stored.amount.toFixed(4)).toBe("10.1500");
      expect(stored.transactionDate.toISOString().slice(0, 10)).toBe("2026-11-17");

      const days = await tx.$queryRaw<Array<{ day: string }>>`
        SELECT to_char("transactionDate", 'YYYY-MM-DD') AS day
        FROM "Transaction"
        WHERE id = ${transaction.id}::uuid
      `;
      expect(days[0]?.day).toBe("2026-11-17");
    });
  });

  it("allows a system category and the owner's custom category", async () => {
    await withRollback(async (tx) => {
      const user = await createUser(tx);
      const { statement } = await createStatement(tx, user.id);
      const custom = await tx.category.create({
        data: { userId: user.id, name: "Golf membership", isSystem: false },
      });

      await tx.transaction.create({
        data: {
          userId: user.id,
          statementId: statement.id,
          transactionDate: new Date("2026-11-01T00:00:00.000Z"),
          description: "COSTCO",
          amount: new Prisma.Decimal("20.0000"),
          direction: "debit",
          categoryId: groceriesId,
          categorySource: "model",
        },
      });
      await tx.transaction.create({
        data: {
          userId: user.id,
          statementId: statement.id,
          transactionDate: new Date("2026-11-02T00:00:00.000Z"),
          description: "MEMBER PORTAL",
          amount: new Prisma.Decimal("1351.0000"),
          direction: "debit",
          categoryId: custom.id,
          categorySource: "manual",
        },
      });
    });
  });

  it("rejects a category owned by someone else", async () => {
    await withRollback(async (tx) => {
      const owner = await createUser(tx);
      const other = await createUser(tx);
      const { statement } = await createStatement(tx, owner.id);
      const otherCategory = await tx.category.create({
        data: { userId: other.id, name: "Private", isSystem: false },
      });

      await expect(
        tx.transaction.create({
          data: {
            userId: owner.id,
            statementId: statement.id,
            transactionDate: new Date("2026-11-03T00:00:00.000Z"),
            description: "SHOP",
            amount: new Prisma.Decimal("5.0000"),
            direction: "debit",
            categoryId: otherCategory.id,
            categorySource: "manual",
          },
        }),
      ).rejects.toThrow(/not available to this user/);
    });
  });

  it("rejects a statement on an account the user does not own", async () => {
    await withRollback(async (tx) => {
      const owner = await createUser(tx);
      const other = await createUser(tx);
      const otherStatement = await createStatement(tx, other.id);

      await expect(
        tx.statement.create({
          data: {
            userId: owner.id,
            accountId: otherStatement.account.id,
            originalFilename: "wrong.pdf",
            fileType: "pdf",
            periodStart: new Date("2026-10-18T00:00:00.000Z"),
            periodEnd: new Date("2026-11-17T00:00:00.000Z"),
            periodLabel: "Nov 17",
            fileChecksum: randomUUID(),
          },
        }),
      ).rejects.toThrow(/must own the account/);
    });
  });

  it("rejects a transaction on another user's statement", async () => {
    await withRollback(async (tx) => {
      const owner = await createUser(tx);
      const other = await createUser(tx);
      const otherStatement = await createStatement(tx, other.id);

      await expect(
        tx.transaction.create({
          data: {
            userId: owner.id,
            statementId: otherStatement.statement.id,
            transactionDate: new Date("2026-11-03T00:00:00.000Z"),
            description: "SHOP",
            amount: new Prisma.Decimal("5.0000"),
            direction: "debit",
          },
        }),
      ).rejects.toThrow(/must own the statement/);
    });
  });

  it("allows only one categorization run per statement", async () => {
    await withRollback(async (tx) => {
      const owner = await createUser(tx);
      const { statement } = await createStatement(tx, owner.id);
      await tx.categorizationRun.create({
        data: { statementId: statement.id, model: "llama3.1" },
      });

      await expect(
        tx.categorizationRun.create({
          data: { statementId: statement.id, model: "llama3.1" },
        }),
      ).rejects.toThrow(/Unique constraint/);
    });
  });

  it("refuses to delete a statement that still has transactions", async () => {
    await withRollback(async (tx) => {
      const user = await createUser(tx);
      const { statement } = await createStatement(tx, user.id);
      await tx.transaction.create({
        data: {
          userId: user.id,
          statementId: statement.id,
          transactionDate: new Date("2026-11-04T00:00:00.000Z"),
          description: "COSTCO",
          amount: new Prisma.Decimal("8.0000"),
          direction: "debit",
        },
      });

      await expect(tx.statement.delete({ where: { id: statement.id } })).rejects.toThrow();
    });
  });

  it("rejects a non-positive amount", async () => {
    await withRollback(async (tx) => {
      const user = await createUser(tx);
      const { statement } = await createStatement(tx, user.id);

      await expect(
        tx.transaction.create({
          data: {
            userId: user.id,
            statementId: statement.id,
            transactionDate: new Date("2026-11-05T00:00:00.000Z"),
            description: "ZERO",
            amount: new Prisma.Decimal("0.0000"),
            direction: "debit",
          },
        }),
      ).rejects.toThrow();
    });
  });

  it("rejects a duplicate system category name", async () => {
    await withRollback(async (tx) => {
      await expect(
        tx.category.create({
          data: { name: "Groceries", isSystem: true },
        }),
      ).rejects.toThrow();
    });
  });
});
