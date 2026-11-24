import "dotenv/config";
import * as fs from "node:fs";
import { PineconeStore } from "@langchain/pinecone";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import type { DocumentInterface } from "@langchain/core/documents";
import {
  getPineconeContext,
  getTypeScriptFiles,
  calculateStartLine,
  parseCliArgs,
  clearNamespace,
  type CodeChunkMetadata,
} from "./rag-core.js";

async function indexDirectory(targetDirectory: string, namespace: string) {
  console.log(`Starting Codebase Indexing targeting: "${targetDirectory}" (Project Namespace: "${namespace}")\n`);

  if (!fs.existsSync(targetDirectory)) {
    throw new Error(`Target directory does not exist: "${targetDirectory}". Please provide a valid path.`);
  }

  console.log("1) Scanning for TypeScript files...");
  const tsFiles = getTypeScriptFiles(targetDirectory);

  if (tsFiles.length === 0) {
    console.log(`No TypeScript (.ts / .tsx) files found in "${targetDirectory}". Exiting.`);
    return;
  }
  console.log(`Found ${tsFiles.length} file(s).`);

  console.log("2) Chunking files...");
  const splitter = RecursiveCharacterTextSplitter.fromLanguage("js", {
    chunkSize: 500,
    chunkOverlap: 50,
  });

  const allDocs: DocumentInterface[] = [];

  for (const filePath of tsFiles) {
    const rawCode = fs.readFileSync(filePath, "utf-8");
    const rawDocs = await splitter.createDocuments([rawCode]);

    for (const doc of rawDocs) {
      const startLine = calculateStartLine(doc.pageContent, rawCode);
      doc.metadata = {
        filePath,
        language: "typescript",
        startLine,
      } satisfies CodeChunkMetadata;
      allDocs.push(doc);
    }
  }

  console.log(`Generated ${allDocs.length} chunk(s) from ${tsFiles.length} file(s).\n`);

  console.log(`3) Connecting to Pinecone and clearing namespace "${namespace}"...`);
  const { pineconeIndex, embeddings } = getPineconeContext();
  await clearNamespace(pineconeIndex, namespace);

  console.log(`4) Embedding and uploading chunks to namespace "${namespace}"...`);
  await PineconeStore.fromDocuments(allDocs, embeddings, {
    pineconeIndex,
    namespace,
    maxConcurrency: 5,
  });

  console.log(`Successfully embedded and indexed all ${allDocs.length} chunk(s) into namespace "${namespace}"!\n`);
}

const { project, positional } = parseCliArgs(process.argv.slice(2));
const targetDir = positional[0] || "./src";

indexDirectory(targetDir, project).catch((err: unknown) => {
  console.error("Indexing failed:", err);
  process.exitCode = 1;
});
