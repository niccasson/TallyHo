import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { env } from "../../config/env.js";
import { prisma } from "../../db/client.js";
import { createPool } from "../../db/pool.js";

const pool = createPool(env.database.connectionString);
const app = createApp(pool);
const emails: string[] = [];
const password = "correct-horse-battery";
const groceries = "c1000000-0000-4000-8000-000000000001";

function nextEmail() {
  const email = `phase6-cat-${randomUUID()}@example.com`;
  emails.push(email);
  return email;
}

async function signUp() {
  const client = request.agent(app);
  const response = await client
    .post("/api/auth/register")
    .set("x-tallyho-request", "1")
    .send({ email: nextEmail(), password });
  expect(response.status).toBe(201);
  return client;
}

afterAll(async () => {
  await prisma.category.update({
    where: { id: groceries },
    data: { name: "Groceries", color: "#3f6b4a" },
  });
  const users = await prisma.user.findMany({
    where: { email: { in: emails } },
    select: { id: true },
  });
  const ids = users.map((user) => user.id);
  await prisma.category.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
  await pool.end();
});

describe("categories", () => {
  it("lists seeded categories and lets a user rename, recolor, and delete their own", async () => {
    const client = await signUp();
    const listed = await client.get("/api/categories");
    expect(listed.status).toBe(200);
    expect(listed.body.data.categories.map((category: { name: string }) => category.name)).toContain("Groceries");

    const created = await client.post("/api/categories").set("x-tallyho-request", "1").send({
      name: "Bonus groceries",
      color: "#112233",
    });
    expect(created.status).toBe(201);
    const categoryId = created.body.data.category.id as string;

    const renamed = await client.patch(`/api/categories/${categoryId}`).set("x-tallyho-request", "1").send({
      name: "Warehouse club",
      color: "#445566",
    });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data.category).toMatchObject({
      name: "Warehouse club",
      color: "#445566",
      isSystem: false,
    });

    const recolored = await client.patch(`/api/categories/${groceries}`).set("x-tallyho-request", "1").send({
      color: "#123456",
    });
    expect(recolored.status).toBe(200);
    expect(recolored.body.data.category.color).toBe("#123456");
    await client.patch(`/api/categories/${groceries}`).set("x-tallyho-request", "1").send({ color: "#3f6b4a" });

    const blocked = await client.delete(`/api/categories/${groceries}`).set("x-tallyho-request", "1").send({});
    expect(blocked.status).toBe(400);

    const duplicate = await client.post("/api/categories").set("x-tallyho-request", "1").send({ name: "Groceries" });
    expect(duplicate.status).toBe(409);

    const other = await signUp();
    const hidden = await other.patch(`/api/categories/${categoryId}`).set("x-tallyho-request", "1").send({
      name: "Taken",
    });
    expect(hidden.status).toBe(404);

    const removed = await client.delete(`/api/categories/${categoryId}`).set("x-tallyho-request", "1").send({});
    expect(removed.status).toBe(200);
    const remaining = await client.get("/api/categories");
    expect(remaining.body.data.categories.map((category: { id: string }) => category.id)).not.toContain(categoryId);
  });
});
