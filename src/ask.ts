import "dotenv/config";
import { askCodebaseWithHistory, parseCliArgs } from "./rag-core.js";

async function askQuestion(query: string, namespace: string) {
  console.log(`Query: "${query}" (Project Namespace: "${namespace}")\n`);

  const { answer, sources } = await askCodebaseWithHistory({
    question: query,
    namespace,
  });

  console.log("\n--- RETRIEVAL RESULTS ---");
  sources.forEach((source, index) => {
    console.log(`\nResult ${index + 1} (From ${source.filePath}, line ${source.startLine}):`);
    console.log(source.content);
  });

  console.log("\n--- GROUNDED GENERATION ---");
  console.log(answer);
  console.log("");
}

const { project, positional } = parseCliArgs(process.argv.slice(2));
const query = positional.join(" ").trim();

if (!query) {
  console.error(
    'Error: Please provide a question to ask.\nExample: npm run ask "Where is the JWT token generated?" -- --project codeaware'
  );
  process.exit(1);
}

askQuestion(query, project).catch((err: unknown) => {
  console.error("Query failed:", err);
  process.exitCode = 1;
});
