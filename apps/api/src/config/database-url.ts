export type DatabaseTarget = {
  connectionString: string;
  database: string;
  schema: string;
};

export function parseDatabaseTarget(databaseUrl: string): DatabaseTarget {
  let url: URL;
  try {
    url = new URL(databaseUrl.replace(/^postgres(ql)?:/, "http:"));
  } catch {
    throw new Error("DATABASE_URL is not a valid PostgreSQL connection string.");
  }

  const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
  const schema = url.searchParams.get("schema") ?? "public";

  if (database !== "TallyHo") {
    throw new Error("DATABASE_URL must use the TallyHo database.");
  }

  if (schema !== "public") {
    throw new Error("DATABASE_URL must use the public schema.");
  }

  url.searchParams.delete("schema");
  const protocol = databaseUrl.startsWith("postgres://") ? "postgres:" : "postgresql:";
  const connectionString = `${protocol}${url.toString().slice("http:".length)}`;

  return { connectionString, database, schema };
}
