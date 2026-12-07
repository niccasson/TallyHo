import { prisma } from "../src/db/client.js";
import { seedDefaultCategories } from "../src/db/seed-categories.js";

await seedDefaultCategories(prisma);
await prisma.$disconnect();
