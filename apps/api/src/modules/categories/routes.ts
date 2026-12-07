import { Prisma } from "@prisma/client";
import { Router } from "express";
import type { Request, RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../../db/client.js";
import { HttpError } from "../../lib/http-error.js";
import { parseBody } from "../../lib/validate.js";
import { requireUser } from "../../middleware/require-user.js";

const colorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a color like #8d5a32.");

const createSchema = z.object({
  name: z.string().trim().min(1).max(80),
  color: colorSchema.optional(),
});

const updateSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    color: colorSchema.optional(),
  })
  .refine((value) => value.name !== undefined || value.color !== undefined, {
    message: "Choose a name or a color.",
  });

const deleteSchema = z.object({
  reassignCategoryId: z.string().uuid().optional(),
});

function asyncHandler(handler: RequestHandler): RequestHandler {
  return (request, response, next) => {
    Promise.resolve(handler(request, response, next)).catch(next);
  };
}

function userId(request: Request) {
  if (!request.userId) {
    throw new HttpError(401, "UNAUTHENTICATED", "Sign in required.");
  }
  return request.userId;
}

function parseUuid(value: string) {
  if (!z.string().uuid().safeParse(value).success) {
    throw new HttpError(404, "NOT_FOUND", "Category not found.");
  }
  return value;
}

export function categoriesRouter() {
  const router = Router();
  router.use(requireUser);
  router.get("/", asyncHandler(listCategories));
  router.post("/", asyncHandler(createCategory));
  router.patch("/:id", asyncHandler(updateCategory));
  router.delete("/:id", asyncHandler(deleteCategory));
  return router;
}

async function listCategories(request: Request, response: Parameters<RequestHandler>[1]) {
  const ownerId = userId(request);
  const categories = await visibleCategories(ownerId);
  response.json({ data: { categories }, meta: { count: categories.length } });
}

async function createCategory(request: Request, response: Parameters<RequestHandler>[1]) {
  const ownerId = userId(request);
  const body = parseBody(createSchema, request.body);
  await assertUniqueName(ownerId, body.name);
  const category = await prisma.category.create({
    data: {
      userId: ownerId,
      name: body.name,
      color: body.color?.toLowerCase() ?? "#8d5a32",
      isSystem: false,
    },
    select: { id: true, name: true, color: true, isSystem: true },
  });
  response.status(201).json({ data: { category }, meta: {} });
}

async function updateCategory(request: Request, response: Parameters<RequestHandler>[1]) {
  const ownerId = userId(request);
  const category = await ownedOrSystem(ownerId, String(request.params.id));
  const body = parseBody(updateSchema, request.body);
  if (body.name && body.name.toLowerCase() !== category.name.toLowerCase()) {
    await assertUniqueName(ownerId, body.name, category.id);
  }
  const updated = await prisma.category.update({
    where: { id: category.id },
    data: {
      ...(body.name ? { name: body.name } : {}),
      ...(body.color ? { color: body.color.toLowerCase() } : {}),
    },
    select: { id: true, name: true, color: true, isSystem: true },
  });
  response.json({ data: { category: updated }, meta: {} });
}

async function deleteCategory(request: Request, response: Parameters<RequestHandler>[1]) {
  const ownerId = userId(request);
  const category = await ownedOrSystem(ownerId, String(request.params.id));
  if (category.isSystem || category.userId === null) {
    throw new HttpError(400, "SYSTEM_CATEGORY", "Seeded categories stay in the list. Rename or recolor them instead.");
  }
  const body = parseBody(deleteSchema, request.body ?? {});
  const inUse = await prisma.transaction.count({
    where: { categoryId: category.id, userId: ownerId },
  });
  if (inUse > 0) {
    if (!body.reassignCategoryId || body.reassignCategoryId === category.id) {
      throw new HttpError(409, "CATEGORY_IN_USE", "Choose another category for the transactions that use this one.");
    }
    const target = await ownedOrSystem(ownerId, body.reassignCategoryId);
    await prisma.transaction.updateMany({
      where: { categoryId: category.id, userId: ownerId },
      data: { categoryId: target.id, categorySource: "manual" },
    });
  }
  try {
    await prisma.category.delete({ where: { id: category.id } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
      throw new HttpError(409, "CATEGORY_IN_USE", "Choose another category for the transactions that use this one.");
    }
    throw error;
  }
  response.json({ data: { deleted: true }, meta: {} });
}

async function visibleCategories(ownerId: string) {
  return prisma.category.findMany({
    where: { OR: [{ isSystem: true, userId: null }, { userId: ownerId }] },
    orderBy: { name: "asc" },
    select: { id: true, name: true, color: true, isSystem: true },
  });
}

async function ownedOrSystem(ownerId: string, categoryId: string) {
  const id = parseUuid(categoryId);
  const category = await prisma.category.findFirst({
    where: { id, OR: [{ isSystem: true, userId: null }, { userId: ownerId }] },
  });
  if (!category) {
    throw new HttpError(404, "NOT_FOUND", "Category not found.");
  }
  return category;
}

async function assertUniqueName(ownerId: string, name: string, exceptId?: string) {
  const existing = await prisma.category.findFirst({
    where: {
      name: { equals: name, mode: "insensitive" },
      OR: [{ isSystem: true, userId: null }, { userId: ownerId }],
      ...(exceptId ? { NOT: { id: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (existing) {
    throw new HttpError(409, "DUPLICATE_CATEGORY", "That category name is already in the list.");
  }
}
