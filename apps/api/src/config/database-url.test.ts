import { describe, expect, it } from "vitest";
import { parseDatabaseTarget } from "./database-url.js";

describe("parseDatabaseTarget", () => {
  it("accepts the TallyHo database on schema public", () => {
    const target = parseDatabaseTarget(
      "postgresql://USER@localhost:5432/TallyHo?schema=public",
    );

    expect(target.database).toBe("TallyHo");
    expect(target.schema).toBe("public");
    expect(target.connectionString).toBe("postgresql://USER@localhost:5432/TallyHo");
  });

  it("defaults the schema to public", () => {
    const target = parseDatabaseTarget("postgresql://USER@localhost:5432/TallyHo");
    expect(target.schema).toBe("public");
  });

  it("rejects a different database name", () => {
    expect(() => parseDatabaseTarget("postgresql://USER@localhost:5432/other")).toThrow(
      /TallyHo/,
    );
  });

  it("rejects a schema other than public", () => {
    expect(() =>
      parseDatabaseTarget("postgresql://USER@localhost:5432/TallyHo?schema=analytics"),
    ).toThrow(/public/);
  });
});
