import rateLimit from "express-rate-limit";

export function createAuthRateLimit(limit: number) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_request, response) => {
      response.status(429).json({
        error: {
          code: "RATE_LIMITED",
          message: "Too many sign-in attempts. Wait a few minutes and try again.",
          details: [],
        },
      });
    },
  });
}
