import pg from "pg";

const { Pool } = pg;

export function createPool(connectionString: string) {
  return new Pool({
    connectionString,
    options: "-c search_path=public",
  });
}

export async function readDatabaseIdentity(pool: pg.Pool) {
  const result = await pool.query<{ database: string; schema: string }>(
    "SELECT current_database() AS database, current_schema() AS schema",
  );
  const row = result.rows[0];
  if (!row) {
    throw new Error("The database identity query returned no row.");
  }
  if (row.database !== "TallyHo" || row.schema !== "public") {
    throw new Error(
      `Connected to database ${row.database} schema ${row.schema}. Expected TallyHo.public.`,
    );
  }
  return row;
}
