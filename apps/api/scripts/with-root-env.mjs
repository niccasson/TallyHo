import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { resolve } from "node:path";
import dotenv from "dotenv";

for (const path of [resolve(process.cwd(), ".env"), resolve(process.cwd(), "../../.env")]) {
  if (existsSync(path)) {
    dotenv.config({ path });
  }
}

const prismaBin = [
  resolve(process.cwd(), "node_modules/.bin/prisma"),
  resolve(process.cwd(), "../../node_modules/.bin/prisma"),
].find((candidate) => existsSync(candidate));

if (!prismaBin) {
  throw new Error("Prisma CLI was not found. Run npm install from the repository root.");
}

process.env.PATH = `${path.dirname(prismaBin)}${path.delimiter}${process.env.PATH ?? ""}`;

const child = spawn(prismaBin, process.argv.slice(2), {
  stdio: "inherit",
  env: process.env,
});

child.on("exit", (code) => {
  process.exit(code ?? 1);
});
