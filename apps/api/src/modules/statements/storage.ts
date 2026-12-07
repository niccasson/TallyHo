import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { z } from "zod";
import { env } from "../../config/env.js";

const uuidSchema = z.string().uuid();

export function resolveStorageDir(override?: string): string {
  if (override && override.trim()) {
    return resolve(override);
  }
  if (env.STATEMENT_STORAGE_DIR && env.STATEMENT_STORAGE_DIR.trim()) {
    return resolve(env.STATEMENT_STORAGE_DIR);
  }
  return resolve(process.cwd(), "../../data/statements");
}

export function statementFilePath(storageDir: string, userId: string, statementId: string): string {
  if (!uuidSchema.safeParse(userId).success || !uuidSchema.safeParse(statementId).success) {
    throw new Error("Invalid statement path.");
  }
  const root = resolve(storageDir);
  const path = resolve(root, userId, `${statementId}.pdf`);
  if (path !== root && !path.startsWith(`${root}${sep}`)) {
    throw new Error("Invalid statement path.");
  }
  return path;
}

export async function writeStatementFile(
  storageDir: string,
  userId: string,
  statementId: string,
  bytes: Buffer,
): Promise<string> {
  const path = statementFilePath(storageDir, userId, statementId);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes);
  return path;
}

export async function deleteStatementFile(
  storageDir: string,
  userId: string,
  statementId: string,
): Promise<void> {
  const path = statementFilePath(storageDir, userId, statementId);
  await rm(path, { force: true });
  await rm(dirname(path), { recursive: false }).catch(() => undefined);
}
