import type { RequestHandler } from "express";
import { prisma } from "../db/client.js";
import { HttpError } from "../lib/http-error.js";
import { clearSessionCookie, hashSessionToken, SESSION_COOKIE } from "../lib/session.js";

export const requireUser: RequestHandler = (request, response, next) => {
  void authenticate(request, response)
    .then(() => next())
    .catch(next);
};

async function authenticate(
  request: Parameters<RequestHandler>[0],
  response: Parameters<RequestHandler>[1],
) {
  const token = request.cookies?.[SESSION_COOKIE];
  if (typeof token !== "string" || token.length < 20) {
    throw new HttpError(401, "UNAUTHENTICATED", "Sign in required.");
  }

  const session = await prisma.session.findUnique({
    where: { tokenHash: hashSessionToken(token) },
  });

  if (!session || session.expiresAt.getTime() <= Date.now()) {
    if (session) {
      await prisma.session.delete({ where: { id: session.id } }).catch(() => undefined);
    }
    clearSessionCookie(response);
    throw new HttpError(401, "UNAUTHENTICATED", "Sign in required.");
  }

  request.userId = session.userId;
}
