import { Prisma } from "@prisma/client";
import { Router } from "express";
import type { RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../../db/client.js";
import { HttpError } from "../../lib/http-error.js";
import { hashPassword, verifyPassword } from "../../lib/password.js";
import { clearSessionCookie, hashSessionToken, SESSION_COOKIE, startSession } from "../../lib/session.js";
import { parseBody } from "../../lib/validate.js";
import { requireUser } from "../../middleware/require-user.js";

const credentialsSchema = z.object({
  email: z
    .string()
    .trim()
    .email()
    .max(254)
    .transform((value) => value.toLowerCase()),
  password: z.string().min(12, "Use at least 12 characters.").max(200),
});

let dummyHash: Promise<string> | undefined;

function placeholderHash() {
  dummyHash ??= hashPassword("not-a-user-password");
  return dummyHash;
}

function asyncHandler(handler: RequestHandler): RequestHandler {
  return (request, response, next) => {
    Promise.resolve(handler(request, response, next)).catch(next);
  };
}

export function authRouter(rateLimit: RequestHandler) {
  const router = Router();
  router.post("/register", rateLimit, asyncHandler(register));
  router.post("/login", rateLimit, asyncHandler(login));
  router.post("/logout", asyncHandler(logout));
  router.get("/me", requireUser, asyncHandler(currentUser));
  return router;
}

async function register(request: Parameters<RequestHandler>[0], response: Parameters<RequestHandler>[1]) {
  const credentials = parseBody(credentialsSchema, request.body);
  const passwordHash = await hashPassword(credentials.password);

  try {
    const user = await prisma.user.create({
      data: { email: credentials.email, passwordHash },
      select: { id: true, email: true },
    });
    await startSession(response, user.id);
    response.status(201).json({ data: { user }, meta: {} });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new HttpError(409, "EMAIL_IN_USE", "An account with that email already exists.");
    }
    throw error;
  }
}

async function login(request: Parameters<RequestHandler>[0], response: Parameters<RequestHandler>[1]) {
  const credentials = parseBody(credentialsSchema, request.body);
  const user = await prisma.user.findUnique({ where: { email: credentials.email } });
  const passwordHash = user?.passwordHash ?? (await placeholderHash());
  const valid = await verifyPassword(passwordHash, credentials.password);

  if (!user || !valid) {
    throw new HttpError(401, "INVALID_CREDENTIALS", "The email or password is incorrect.");
  }

  await startSession(response, user.id);
  response.json({
    data: { user: { id: user.id, email: user.email } },
    meta: {},
  });
}

async function logout(request: Parameters<RequestHandler>[0], response: Parameters<RequestHandler>[1]) {
  const token = request.cookies?.[SESSION_COOKIE];
  if (typeof token === "string") {
    await prisma.session.deleteMany({ where: { tokenHash: hashSessionToken(token) } });
  }
  clearSessionCookie(response);
  response.json({ data: { signedOut: true }, meta: {} });
}

async function currentUser(request: Parameters<RequestHandler>[0], response: Parameters<RequestHandler>[1]) {
  const user = await prisma.user.findUnique({
    where: { id: request.userId },
    select: { id: true, email: true },
  });
  if (!user) {
    throw new HttpError(401, "UNAUTHENTICATED", "Sign in required.");
  }
  response.json({ data: { user }, meta: {} });
}
