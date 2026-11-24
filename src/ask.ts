import "dotenv/config";
import { PineconeStore } from "@langchain/pinecone";
import {
  getPineconeContext,
  formatRetrievedContext,
  buildGroundedGenerator,
  filePathFromDoc,
  parseCliArgs,
} from "./rag-core.js";

async function askQuestion(query: string, namespace: string) {
  console.log(`Query: "${query}" (Project Namespace: "${namespace}")\n`);

  console.log(`1) Connecting to Pinecone index (namespace: "${namespace}")...`);
  const { pineconeIndex, embeddings } = getPineconeContext();

  const vectorStore = await PineconeStore.fromExistingIndex(embeddings, {
    pineconeIndex,
    namespace,
  });

  console.log("2) Searching for relevant code chunks...");
  const results = await vectorStore.similaritySearch(query, 4);

  if (results.length === 0) {
    console.log(`No relevant code chunks found in namespace "${namespace}".`);
    return;
  }

  console.log("\n--- RETRIEVAL RESULTS ---");
  results.forEach((res, index) => {
    console.log(`\nResult ${index + 1} (From ${filePathFromDoc(res)}):`);
    console.log(res.pageContent);
  });

  console.log("\n3) Generating grounded answer with Groq (openai/gpt-oss-120b)...");
  const context = formatRetrievedContext(results);
  const ragChain = buildGroundedGenerator();
  const answer = await ragChain.invoke({ context, question: query });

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
