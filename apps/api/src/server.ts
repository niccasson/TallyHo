import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { createPool } from "./db/pool.js";
import { logger } from "./lib/logger.js";
import { recoverInterruptedImports } from "./modules/statements/process.js";

const pool = createPool(env.database.connectionString);
const app = createApp(pool);

const host = "127.0.0.1";
const server = app.listen(env.PORT, host, () => {
  logger.info(
    { host, port: env.PORT, database: env.database.database, schema: env.database.schema },
    "API listening",
  );
  void recoverInterruptedImports().catch((error: unknown) => {
    logger.error(
      { message: error instanceof Error ? error.message : "Recovery failed." },
      "could not recover interrupted imports",
    );
  });
});

async function shutdown() {
  server.close();
  await pool.end();
  process.exit(0);
}

process.on("SIGINT", () => {
  void shutdown();
});
process.on("SIGTERM", () => {
  void shutdown();
});
