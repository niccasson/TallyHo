import type { RequestHandler } from "express";
import { HttpError } from "../lib/http-error.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export const requireRequestHeader: RequestHandler = (request, _response, next) => {
  if (SAFE_METHODS.has(request.method) || !request.path.startsWith("/api")) {
    next();
    return;
  }

  if (request.get("x-tallyho-request") === "1") {
    next();
    return;
  }

  next(
    new HttpError(
      403,
      "CSRF_REJECTED",
      "This request was missing the required header.",
    ),
  );
};
