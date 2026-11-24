import path from "node:path";
import dotenv from "dotenv";

// Load environment variables from root ../.env
dotenv.config({ path: path.resolve(process.cwd(), "../.env") });
dotenv.config({ path: path.resolve(process.cwd(), ".env") });

export * from "../../../src/rag-core";
