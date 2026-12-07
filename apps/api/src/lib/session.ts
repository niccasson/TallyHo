import { createHash, randomBytes } from "node:crypto";
import type { CookieOptions, Response } from "express";
import { env } from "../config/env.js";
import { prisma } from "../db/client.js";

export const SESSION_COOKIE = "tallyho_session";
export const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;

export function hashSessionToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function baseCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: env.NODE_ENV === "production",
    path: "/",
  };
}

export function sessionCookieOptions(): CookieOptions {
  return {
    ...baseCookieOptions(),
    maxAge: SESSION_TTL_MS,
  };
}

export async function startSession(response: Response, userId: string) {
  const token = randomBytes(32).toString("base64url");
  await prisma.session.create({
    data: {
      userId,
      tokenHash: hashSessionToken(token),
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    },
  });
  response.cookie(SESSION_COOKIE, token, sessionCookieOptions());
}

export function clearSessionCookie(response: Response) {
  response.clearCookie(SESSION_COOKIE, baseCookieOptions());
}
