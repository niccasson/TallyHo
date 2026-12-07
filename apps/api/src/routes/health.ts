import type { RequestHandler } from "express";
import type pg from "pg";
import { readDatabaseIdentity } from "../db/pool.js";
import { HttpError } from "../lib/http-error.js";
import { logger } from "../lib/logger.js";

export function healthHandler(pool: pg.Pool): RequestHandler {
  return async (_request, response, next) => {
    try {
      const identity = await readDatabaseIdentity(pool);
      response.json({
        data: {
          status: "ok",
          service: "api",
          database: identity.database,
          schema: identity.schema,
        },
        meta: {},
      });
    } catch (error) {
      logger.error(
        { message: error instanceof Error ? error.message : "unknown" },
        "Database health check failed",
      );
      next(
        new HttpError(
          503,
          "DATABASE_UNAVAILABLE",
          "Could not confirm the TallyHo database on schema public.",
        ),
      );
    }
  };
}
