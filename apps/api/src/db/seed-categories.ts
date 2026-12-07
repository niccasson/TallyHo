import type { Prisma, PrismaClient } from "@prisma/client";
import { defaultCategories } from "./default-categories.js";

type CategoryStore = PrismaClient | Prisma.TransactionClient;

export async function seedDefaultCategories(db: CategoryStore) {
  for (const category of defaultCategories) {
    await db.category.upsert({
      where: { id: category.id },
      update: {
        name: category.name,
        color: category.color,
        isSystem: true,
        userId: null,
        parentCategoryId: null,
      },
      create: {
        id: category.id,
        name: category.name,
        color: category.color,
        isSystem: true,
      },
    });
  }
}
