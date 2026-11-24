import "dotenv/config";
import * as fs from "node:fs";
import * as path from "node:path";
import { Pinecone } from "@pinecone-database/pinecone";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { Embeddings } from "@langchain/core/embeddings";
import { PineconeStore } from "@langchain/pinecone";
import { ChatGroq } from "@langchain/groq";
import { ChatPromptTemplate } from "@langchain/core/prompts";
import { StringOutputParser } from "@langchain/core/output_parsers";
import { RunnableSequence, type Runnable } from "@langchain/core/runnables";
import type { DocumentInterface } from "@langchain/core/documents";

type CodeChunkMetadata = {
  filePath: string;
  language: string;
};

type RagPromptInput = {
  context: string;
  question: string;
};

const GROUNDED_SYSTEM_PROMPT = `You are a senior source-code analyst answering a developer's question.

Constraints:
- Answer ONLY using the code in the context block. Do not use outside knowledge.
- For every technical claim, cite the exact file name, class/function name, and reference line numbers from the context.
- If the context does not contain enough code to answer with 100% confidence, reply with exactly:
The ingested repository context does not contain enough information to answer this question.
- Do not invent imports, functions, APIs, files, or configurations that are not present in the context.

Context:
{context}`;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing ${name}`);
  }
  return value;
}

// Recursively find all TypeScript files in a directory
function getTypeScriptFiles(dir: string, fileList: string[] = []): string[] {
  const files = fs.readdirSync(dir);
  for (const file of files) {
    const filePath = path.join(dir, file);
    if (fs.statSync(filePath).isDirectory()) {
      // Ignore node_modules and .git to save time and API costs
      if (!filePath.includes("node_modules") && !filePath.includes(".git")) {
        getTypeScriptFiles(filePath, fileList);
      }
    } else if (filePath.endsWith(".ts") || filePath.endsWith(".tsx")) {
      fileList.push(filePath);
    }
  }
  return fileList;
}

function filePathFromDoc(doc: DocumentInterface): string {
  return typeof doc.metadata.filePath === "string"
    ? doc.metadata.filePath
    : "Unknown File";
}

function numberChunkLines(pageContent: string, sourceText: string): string {
  const normalizedSource = sourceText.replace(/\r\n/g, "\n");
  const normalizedChunk = pageContent.replace(/\r\n/g, "\n");
  const trimmedChunk = normalizedChunk.trim();
  const matchIndex = normalizedSource.indexOf(trimmedChunk);
  const startLine =
    matchIndex >= 0
      ? normalizedSource.slice(0, matchIndex).split("\n").length
      : 1;
  const chunkLines = normalizedChunk.split("\n");
  return chunkLines
    .map((line, offset) => `${String(startLine + offset).padStart(4, " ")} | ${line}`)
    .join("\n");
}

function formatRetrievedContext(
  docs: DocumentInterface[],
  fileContentsMap: Map<string, string>
): string {
  return docs
    .map((doc) => {
      const filePath = filePathFromDoc(doc);
      const sourceText = fileContentsMap.get(filePath) || doc.pageContent;
      return `--- File: ${filePath} ---\n${numberChunkLines(doc.pageContent, sourceText)}`;
    })
    .join("\n\n");
}

function buildGroundedGenerator(): Runnable<RagPromptInput, string> {
  const groqApiKey = requireEnv("GROQ_API_KEY");

  const prompt = ChatPromptTemplate.fromMessages([
    ["system", GROUNDED_SYSTEM_PROMPT],
    ["human", "{question}"],
  ]);

  const model = new ChatGroq({
    apiKey: groqApiKey,
    model: "openai/gpt-oss-120b",
    temperature: 0.1,
  });

  return RunnableSequence.from<RagPromptInput, string>([
    prompt,
    model,
    new StringOutputParser(),
  ]);
}

class PineconeHostedEmbeddings extends Embeddings {
  private pinecone: Pinecone;
  private model: string;

  constructor(pinecone: Pinecone, model: string = "llama-text-embed-v2") {
    super({});
    this.pinecone = pinecone;
    this.model = model;
  }

  async embedDocuments(documents: string[]): Promise<number[][]> {
    if (documents.length === 0) return [];
    const results: number[][] = [];
    const batchSize = 32;
    for (let i = 0; i < documents.length; i += batchSize) {
      const batch = documents.slice(i, i + batchSize);
      const res = await this.pinecone.inference.embed(this.model, batch, {
        inputType: "passage",
        truncate: "END",
      });
      for (const item of res.data) {
        if ("values" in item && Array.isArray(item.values)) {
          results.push(item.values);
        }
      }
    }
    return results;
  }

  async embedQuery(document: string): Promise<number[]> {
    const res = await this.pinecone.inference.embed(this.model, [document], {
      inputType: "query",
      truncate: "END",
    });
    const item = res.data[0];
    if (item && "values" in item && Array.isArray(item.values)) {
      return item.values;
    }
    throw new Error("Failed to get query embedding from Pinecone inference");
  }
}

async function runRAGPipeline() {
  const pineconeIndexName = requireEnv("PINECONE_INDEX");
  const pineconeKey = requireEnv("PINECONE_API_KEY");

  // You can pass the directory as a CLI argument: `node script.js ./my-app/src`
  const targetDirectory = process.argv[2] || "./src"; 
  
  console.log(`Starting RAG Pipeline Test targeting: ${targetDirectory}\n`);

  if (!fs.existsSync(targetDirectory)) {
    throw new Error(`Target directory does not exist: ${targetDirectory}. Please provide a valid path.`);
  }

  console.log("1) Chunking the codebase...");
  const tsFiles = getTypeScriptFiles(targetDirectory);
  
  if (tsFiles.length === 0) {
    console.log("No TypeScript files found. Exiting.");
    return;
  }

  const splitter = RecursiveCharacterTextSplitter.fromLanguage("js", {
    chunkSize: 500, // Increased slightly from 200 for better context in larger codebases
    chunkOverlap: 50,
  });

  const allDocs: DocumentInterface[] = [];
  const fileContentsMap = new Map<string, string>();

  for (const filePath of tsFiles) {
    const rawCode = fs.readFileSync(filePath, "utf-8");
    fileContentsMap.set(filePath, rawCode);

    const docs = await splitter.createDocuments(
      [rawCode],
      [{ filePath, language: "typescript" } satisfies CodeChunkMetadata]
    );
    allDocs.push(...docs);
  }
  
  console.log(`Generated ${allDocs.length} chunks from ${tsFiles.length} files.\n`);

  console.log("2) Connecting to Pinecone and embedding with hosted llama-text-embed-v2...");
  const pinecone = new Pinecone({ apiKey: pineconeKey });
  const pineconeIndex = pinecone.Index(pineconeIndexName);

  const embeddings = new PineconeHostedEmbeddings(pinecone, "llama-text-embed-v2");

  const vectorStore = await PineconeStore.fromDocuments(allDocs, embeddings, {
    pineconeIndex,
    maxConcurrency: 5,
  });
  console.log("Chunks embedded and stored in Pinecone.\n");

  const query = "Where is the JWT token generated for user authentication?";
  console.log(`3) Running query: "${query}"`);

  // Pulling top 4 results instead of 2 to account for multiple files in a real project
  const results = await vectorStore.similaritySearch(query, 4); 

  console.log("\n--- RETRIEVAL RESULTS ---");
  results.forEach((res: DocumentInterface, index: number) => {
    console.log(`\nResult ${index + 1} (From ${filePathFromDoc(res)}):`);
    console.log(res.pageContent);
  });

  console.log("\n4) Generating grounded answer with Llama 3 on Groq...");
  const context = formatRetrievedContext(results, fileContentsMap);
  const ragChain = buildGroundedGenerator();
  const answer: string = await ragChain.invoke({ context, question: query });

  console.log("\n--- GROUNDED GENERATION ---");
  console.log(answer);
}

runRAGPipeline().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});