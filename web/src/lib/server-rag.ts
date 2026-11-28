import * as fs from "node:fs";
import * as path from "node:path";
import dotenv from "dotenv";

// Load local .env files when running locally; in production (e.g. Vercel), rely on process.env
const candidateEnvPaths = [
  path.resolve(process.cwd(), "../.env"),
  path.resolve(process.cwd(), ".env"),
];

for (const envPath of candidateEnvPaths) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
  }
}

export * from "../../../src/rag-core";
