import { existsSync } from "node:fs";
import { resolve } from "node:path";
import dotenv from "dotenv";
import { z } from "zod";
import { parseDatabaseTarget, type DatabaseTarget } from "./database-url.js";

const candidates = [resolve(process.cwd(), ".env"), resolve(process.cwd(), "../../.env")];

for (const path of candidates) {
  if (existsSync(path)) {
    dotenv.config({ path });
  }
}

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(4010),
    DATABASE_URL: z.string().min(1),
    OLLAMA_BASE_URL: z.string().url().default("http://127.0.0.1:11434"),
    OLLAMA_MODEL: z.string().min(1).default("llama3.1"),
    CORS_ORIGIN: z.string().min(1).default("http://localhost:5174"),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
    PARSER_URL: z.string().url().default("http://127.0.0.1:8000"),
    STATEMENT_STORAGE_DIR: z.string().optional(),
  })
  .superRefine((value, context) => {
    try {
      parseDatabaseTarget(value.DATABASE_URL);
    } catch (error) {
      context.addIssue({
        code: "custom",
        path: ["DATABASE_URL"],
        message: error instanceof Error ? error.message : "Invalid DATABASE_URL.",
      });
    }
  });

export type Env = z.infer<typeof envSchema> & {
  database: DatabaseTarget;
};

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("\n");
    throw new Error(`Environment validation failed.\n${details}`);
  }

  return {
    ...parsed.data,
    database: parseDatabaseTarget(parsed.data.DATABASE_URL),
  };
}

export const env = loadEnv();
