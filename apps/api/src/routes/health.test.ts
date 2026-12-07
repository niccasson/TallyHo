import type pg from "pg";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { env } from "../config/env.js";
import { createPool } from "../db/pool.js";

describe("GET /api/health", () => {
  const pool = createPool(env.database.connectionString);
  const app = createApp(pool);

  afterAll(async () => {
    await pool.end();
  });

  it("reports the TallyHo database on schema public", async () => {
    const response = await request(app).get("/api/health");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      data: {
        status: "ok",
        service: "api",
        database: "TallyHo",
        schema: "public",
      },
      meta: {},
    });
    expect(JSON.stringify(response.body)).not.toContain("postgresql://");
  });
});

describe("GET /api/health when the database cannot be confirmed", () => {
  it("returns a database error and no partial success", async () => {
    const pool = {
      query: async () => {
        throw new Error("connection refused");
      },
    } as unknown as pg.Pool;

    const response = await request(createApp(pool)).get("/api/health");

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe("DATABASE_UNAVAILABLE");
    expect(response.body.error.message).toBe(
      "Could not confirm the TallyHo database on schema public.",
    );
    expect(response.body.data).toBeUndefined();
  });
});
