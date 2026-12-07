import type { ErrorRequestHandler } from "express";
import { HttpError } from "../lib/http-error.js";
import { logger } from "../lib/logger.js";

export const errorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
  if (error instanceof HttpError) {
    const log = error.statusCode >= 500 ? logger.error.bind(logger) : logger.warn.bind(logger);
    log({ code: error.code, statusCode: error.statusCode }, error.message);
    response.status(error.statusCode).json({
      error: {
        code: error.code,
        message: error.message,
        details: error.details,
      },
    });
    return;
  }

  logger.error(
    { message: error instanceof Error ? error.message : "Unknown error" },
    "Unhandled API error",
  );
  response.status(500).json({
    error: {
      code: "INTERNAL_ERROR",
      message: "The request could not be processed.",
      details: [],
    },
  });
};
