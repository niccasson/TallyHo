import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import type pg from "pg";
import { env } from "./config/env.js";
import { createAuthRateLimit } from "./middleware/auth-rate-limit.js";
import { requireRequestHeader } from "./middleware/csrf.js";
import { errorHandler } from "./middleware/error-handler.js";
import { requestLogger } from "./middleware/request-logger.js";
import { accountsRouter } from "./modules/accounts/routes.js";
import { analyticsRouter } from "./modules/analytics/routes.js";
import { authRouter } from "./modules/auth/routes.js";
import { createOllamaCategorizer, type Categorizer } from "./modules/categorization/categorize.js";
import { categoriesRouter } from "./modules/categories/routes.js";
import type { StatementParser } from "./modules/statements/parser.js";
import { createHttpPdfParser } from "./modules/statements/parser.js";
import { statementsRouter } from "./modules/statements/routes.js";
import { transactionsRouter } from "./modules/transactions/routes.js";
import { resolveStorageDir } from "./modules/statements/storage.js";
import { MAX_UPLOAD_BYTES } from "./modules/statements/values.js";
import { healthHandler } from "./routes/health.js";

export type AppOptions = {
  authRateLimit?: number;
  parser?: StatementParser;
  categorizer?: Categorizer;
  contextTokenLimit?: number;
  storageDir?: string;
  maxUploadBytes?: number;
  now?: () => Date;
};

export function createApp(pool: pg.Pool, options: AppOptions = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());
  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      credentials: true,
    }),
  );
  app.use(requestLogger);
  app.use(requireRequestHeader);
  app.get("/api/health", healthHandler(pool));
  app.use(
    "/api/auth",
    authRouter(
      createAuthRateLimit(options.authRateLimit ?? (env.NODE_ENV === "test" ? 1000 : 20)),
    ),
  );
  app.use("/api/accounts", accountsRouter());
  app.use("/api/analytics", analyticsRouter({ now: options.now }));
  app.use("/api/categories", categoriesRouter());
  app.use("/api/transactions", transactionsRouter());
  app.use(
    "/api/statements",
    statementsRouter(
      {
        parser: options.parser ?? createHttpPdfParser(),
        categorizer:
          options.categorizer ??
          createOllamaCategorizer({ contextTokens: options.contextTokenLimit }),
        contextTokenLimit: options.contextTokenLimit,
        storageDir: resolveStorageDir(options.storageDir),
      },
      options.maxUploadBytes ?? MAX_UPLOAD_BYTES,
    ),
  );
  app.use(errorHandler);
  return app;
}
