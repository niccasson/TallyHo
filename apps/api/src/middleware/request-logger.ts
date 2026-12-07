import type { RequestHandler } from "express";
import { logger } from "../lib/logger.js";

export const requestLogger: RequestHandler = (request, response, next) => {
  const started = process.hrtime.bigint();

  response.on("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - started) / 1_000_000;
    const details = {
      method: request.method,
      url: request.originalUrl,
      statusCode: response.statusCode,
      durationMs: Math.round(durationMs),
    };

    if (response.statusCode >= 500) {
      logger.error(details, "request completed");
      return;
    }

    logger.info(details, "request completed");
  });

  next();
};
