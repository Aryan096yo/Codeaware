import "dotenv/config";
import * as fs from "node:fs";
import * as path from "node:path";
import { Pinecone, type Index } from "@pinecone-database/pinecone";
import { Embeddings } from "@langchain/core/embeddings";
import {
  RecursiveCharacterTextSplitter,
  type SupportedTextSplitterLanguage,
} from "@langchain/textsplitters";
import { ChatGroq } from "@langchain/groq";
import { ChatPromptTemplate } from "@langchain/core/prompts";
import { StringOutputParser } from "@langchain/core/output_parsers";
import { RunnableSequence, type Runnable } from "@langchain/core/runnables";
import type { DocumentInterface } from "@langchain/core/documents";

export type CodeChunkMetadata = {
  filePath: string;
  language: string;
  startLine?: number;
};

export type RagPromptInput = {
  context: string;
  question: string;
};

export const SUPPORTED_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".py",
  ".cpp",
  ".cc",
  ".h",
  ".hpp",
  ".java",
  ".go",
  ".md",
  ".json",
]);

export const IGNORED_DIRECTORIES = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  "__pycache__",
]);

export const IGNORED_LOCKFILES = new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
]);

export function isIgnoredFile(fileName: string): boolean {
  if (IGNORED_LOCKFILES.has(fileName)) return true;
  if (fileName.startsWith(".env") || fileName.endsWith(".env") || fileName.includes(".env.")) {
    return true;
  }
  return false;
}

export function getCodebaseFiles(dir: string, fileList: string[] = []): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!IGNORED_DIRECTORIES.has(entry.name)) {
        getCodebaseFiles(fullPath, fileList);
      }
    } else if (entry.isFile()) {
      if (isIgnoredFile(entry.name)) {
        continue;
      }
      const ext = path.extname(entry.name).toLowerCase();
      if (SUPPORTED_EXTENSIONS.has(ext)) {
        fileList.push(fullPath);
      }
    }
  }
  return fileList;
}

export function getLanguageForExtension(ext: string): {
  preset: SupportedTextSplitterLanguage | null;
  languageName: string;
} {
  switch (ext.toLowerCase()) {
    case ".ts":
    case ".tsx":
    case ".js":
    case ".jsx":
      return { preset: "js", languageName: ext.slice(1) };
    case ".py":
      return { preset: "python", languageName: "python" };
    case ".cpp":
    case ".cc":
    case ".h":
    case ".hpp":
      return { preset: "cpp", languageName: "cpp" };
    case ".java":
      return { preset: "java", languageName: "java" };
    case ".go":
      return { preset: "go", languageName: "go" };
    case ".md":
      return { preset: "markdown", languageName: "markdown" };
    case ".json":
      return { preset: null, languageName: "json" };
    default:
      return { preset: null, languageName: "text" };
  }
}

const splitterCache = new Map<string, RecursiveCharacterTextSplitter>();

export function getSplitterForExtension(
  ext: string,
  chunkSize = 500,
  chunkOverlap = 50
): RecursiveCharacterTextSplitter {
  const { preset } = getLanguageForExtension(ext);
  const cacheKey = `${preset ?? "standard"}-${chunkSize}-${chunkOverlap}`;
  let splitter = splitterCache.get(cacheKey);
  if (!splitter) {
    if (preset) {
      splitter = RecursiveCharacterTextSplitter.fromLanguage(preset, {
        chunkSize,
        chunkOverlap,
      });
    } else {
      splitter = new RecursiveCharacterTextSplitter({
        chunkSize,
        chunkOverlap,
      });
    }
    splitterCache.set(cacheKey, splitter);
  }
  return splitter;
}

export const GROUNDED_SYSTEM_PROMPT = `You are a senior source-code analyst answering a developer's question.

Constraints:
- Answer ONLY using the code in the context block. Do not use outside knowledge.
- For every technical claim, cite the exact file name, class/function name, and reference line numbers from the context.
- If the context does not contain enough code to answer with 100% confidence, reply with exactly:
The ingested repository context does not contain enough information to answer this question.
- Do not invent imports, functions, APIs, files, or configurations that are not present in the context.

Context:
{context}`;

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing environment variable: ${name}. Please set it in your .env file.`);
  }
  return value;
}

export function parseCliArgs(rawArgs: string[]): {
  project: string;
  positional: string[];
} {
  const args = rawArgs.filter((arg) => arg !== "--");
  let project = "default";
  const positional: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--project" || arg === "-p") {
      if (i + 1 < args.length && !args[i + 1].startsWith("-")) {
        project = args[i + 1];
        i++;
      }
    } else if (arg.startsWith("--project=")) {
      project = arg.slice("--project=".length);
    } else {
      positional.push(arg);
    }
  }

  return { project, positional };
}

export class PineconeHostedEmbeddings extends Embeddings {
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

export function getPineconeContext(): {
  pinecone: Pinecone;
  pineconeIndex: Index;
  embeddings: PineconeHostedEmbeddings;
} {
  const pineconeKey = requireEnv("PINECONE_API_KEY");
  const pineconeIndexName = requireEnv("PINECONE_INDEX");

  const pinecone = new Pinecone({ apiKey: pineconeKey });
  const pineconeIndex = pinecone.Index(pineconeIndexName);
  const embeddings = new PineconeHostedEmbeddings(pinecone, "llama-text-embed-v2");

  return { pinecone, pineconeIndex, embeddings };
}

export async function clearNamespace(pineconeIndex: Index, namespace: string): Promise<void> {
  try {
    await pineconeIndex.namespace(namespace).deleteAll();
    console.log(`Cleared previous vectors in namespace "${namespace}".`);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes("404")) {
      console.log(`Namespace "${namespace}" is currently empty or new.`);
    } else {
      throw err;
    }
  }
}

export function filePathFromDoc(doc: DocumentInterface): string {
  return typeof doc.metadata.filePath === "string"
    ? doc.metadata.filePath
    : "Unknown File";
}

export function calculateStartLine(pageContent: string, sourceText: string): number {
  const normalizedSource = sourceText.replace(/\r\n/g, "\n");
  const normalizedChunk = pageContent.replace(/\r\n/g, "\n");
  const trimmedChunk = normalizedChunk.trim();
  const matchIndex = normalizedSource.indexOf(trimmedChunk);
  return matchIndex >= 0
    ? normalizedSource.slice(0, matchIndex).split("\n").length
    : 1;
}

export function numberChunkLines(
  pageContent: string,
  sourceText?: string,
  startLineHint?: number
): string {
  let startLine = startLineHint ?? 1;
  if (sourceText) {
    startLine = calculateStartLine(pageContent, sourceText);
  }
  const normalizedChunk = pageContent.replace(/\r\n/g, "\n");
  const chunkLines = normalizedChunk.split("\n");
  return chunkLines
    .map((line, offset) => `${String(startLine + offset).padStart(4, " ")} | ${line}`)
    .join("\n");
}

export function formatRetrievedContext(
  docs: DocumentInterface[],
  fileContentsMap?: Map<string, string>
): string {
  return docs
    .map((doc) => {
      const filePath = filePathFromDoc(doc);
      let sourceText = fileContentsMap?.get(filePath);
      if (!sourceText && fs.existsSync(filePath)) {
        try {
          sourceText = fs.readFileSync(filePath, "utf-8");
        } catch {
          // ignore read error
        }
      }
      const startLineHint =
        typeof doc.metadata.startLine === "number" ? doc.metadata.startLine : undefined;
      return `--- File: ${filePath} ---\n${numberChunkLines(doc.pageContent, sourceText, startLineHint)}`;
    })
    .join("\n\n");
}

export function buildGroundedGenerator(): Runnable<RagPromptInput, string> {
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
