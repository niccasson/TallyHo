import { PrismaClient } from "@prisma/client";
import { env } from "../config/env.js";

const globalForPrisma = globalThis as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    datasources: {
      db: { url: env.DATABASE_URL },
    },
    log: [],
  });

if (env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

export async function readPrismaDatabaseIdentity(client: PrismaClient = prisma) {
  const rows = await client.$queryRaw<Array<{ database: string; schema: string }>>`
    SELECT current_database() AS database, current_schema() AS schema
  `;
  const row = rows[0];
  if (!row || row.database !== "TallyHo" || row.schema !== "public") {
    throw new Error(
      `Connected to database ${row?.database ?? "unknown"} schema ${row?.schema ?? "unknown"}. Expected TallyHo.public.`,
    );
  }
  return row;
}
