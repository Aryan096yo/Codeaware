import "dotenv/config";
import * as fs from "node:fs";
import * as path from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import { Pinecone, type Index } from "@pinecone-database/pinecone";
import { Embeddings } from "@langchain/core/embeddings";
import { PineconeStore } from "@langchain/pinecone";
import {
  RecursiveCharacterTextSplitter,
  type SupportedTextSplitterLanguage,
} from "@langchain/textsplitters";
import {
  SystemMessage,
  HumanMessage,
  AIMessage,
  type BaseMessage,
} from "@langchain/core/messages";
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

export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
};

export type CodebaseQueryResult = {
  answer: string;
  rewrittenQuery: string;
  sources: Array<{
    filePath: string;
    startLine: number;
    content: string;
  }>;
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
- Do not invent imports, functions, APIs, files, or configurations that are not present in the context.`;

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

export type ProjectNamespaceInfo = {
  name: string;
  vectorCount: number;
};

export async function listProjectNamespaces(): Promise<ProjectNamespaceInfo[]> {
  const { pineconeIndex } = getPineconeContext();
  const stats = await pineconeIndex.describeIndexStats();
  const namespaces: ProjectNamespaceInfo[] = [];

  if (stats.namespaces) {
    for (const [rawName, details] of Object.entries(stats.namespaces)) {
      const name = rawName === "" ? "default" : rawName;
      const count =
        typeof details.recordCount === "number"
          ? details.recordCount
          : (details as { vectorCount?: number }).vectorCount ?? 0;
      namespaces.push({ name, vectorCount: count });
    }
  }

  namespaces.sort((a, b) => a.name.localeCompare(b.name));

  if (!namespaces.some((ns) => ns.name === "default")) {
    namespaces.unshift({ name: "default", vectorCount: 0 });
  }

  return namespaces;
}

export type IndexingResult = {
  filesIndexed: number;
  chunksIndexed: number;
  namespace: string;
};

export type SourceFileEntry = {
  filePath: string;
  content: string;
};

export const MAX_GITHUB_FILES = 250;
const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024;
const MAX_FILE_BYTES = 512 * 1024;

export async function indexCodeFiles({
  files,
  namespace = "default",
}: {
  files: SourceFileEntry[];
  namespace?: string;
}): Promise<IndexingResult> {
  if (files.length === 0) {
    return {
      filesIndexed: 0,
      chunksIndexed: 0,
      namespace,
    };
  }

  const allDocs: DocumentInterface[] = [];
  for (const { filePath, content } of files) {
    const ext = path.extname(filePath).toLowerCase();
    const { languageName } = getLanguageForExtension(ext);
    const splitter = getSplitterForExtension(ext);

    const rawDocs = await splitter.createDocuments([content]);

    for (const doc of rawDocs) {
      const startLine = calculateStartLine(doc.pageContent, content);
      doc.metadata = {
        filePath,
        language: languageName,
        startLine,
      } satisfies CodeChunkMetadata;
      allDocs.push(doc);
    }
  }

  const { pineconeIndex, embeddings } = getPineconeContext();
  await clearNamespace(pineconeIndex, namespace);

  await PineconeStore.fromDocuments(allDocs, embeddings, {
    pineconeIndex,
    namespace,
    maxConcurrency: 5,
  });

  return {
    filesIndexed: files.length,
    chunksIndexed: allDocs.length,
    namespace,
  };
}

export async function indexCodebaseDirectory({
  targetDir,
  namespace = "default",
}: {
  targetDir: string;
  namespace?: string;
}): Promise<IndexingResult> {
  const resolvedPath = path.resolve(targetDir);
  if (!fs.existsSync(resolvedPath)) {
    throw new Error(`Target directory does not exist: "${targetDir}". Please provide a valid path.`);
  }

  const diskFiles = getCodebaseFiles(resolvedPath);
  const files: SourceFileEntry[] = diskFiles.map((filePath) => {
    const relativeFilePath = path.relative(resolvedPath, filePath).split(path.sep).join("/");
    return {
      filePath: relativeFilePath || path.basename(filePath),
      content: fs.readFileSync(filePath, "utf-8"),
    };
  });

  return indexCodeFiles({ files, namespace });
}

export class GitHubRepoError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "GitHubRepoError";
    this.statusCode = statusCode;
  }
}

export type GitHubIndexingResult = IndexingResult & {
  repoUrl: string;
};

const GITHUB_REPO_URL_REGEX =
  /^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9_-]{0,38})\/([A-Za-z0-9][A-Za-z0-9._-]{0,99}?)(?:\.git)?\/?$/i;

export function sanitizeNamespace(name: string): string {
  const sanitized = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "");
  if (!sanitized) {
    throw new GitHubRepoError("Derived namespace is empty.", 400);
  }
  return sanitized;
}

export function parseGitHubRepoUrl(rawUrl: string): {
  owner: string;
  repo: string;
  repoUrl: string;
  defaultNamespace: string;
} {
  const trimmed = rawUrl.trim();
  const match = GITHUB_REPO_URL_REGEX.exec(trimmed);
  if (!match) {
    throw new GitHubRepoError(
      "Invalid GitHub URL. Expected format: https://github.com/<owner>/<repo>",
      400
    );
  }

  const owner = match[1];
  const repo = match[2];

  if (repo === "." || repo === ".." || repo.includes("..") || owner.includes("..")) {
    throw new GitHubRepoError("Invalid GitHub repository owner or name.", 400);
  }

  const repoUrl = `https://github.com/${owner}/${repo}`;
  const defaultNamespace = sanitizeNamespace(`${owner}-${repo}`);

  return {
    owner,
    repo,
    repoUrl,
    defaultNamespace,
  };
}

function stripZipRootFolder(entryName: string): string {
  const normalized = entryName.replace(/\\/g, "/");
  const firstSlash = normalized.indexOf("/");
  if (firstSlash === -1) return "";
  return normalized.slice(firstSlash + 1);
}

function isSupportedRepoPath(relPath: string): boolean {
  if (!relPath || relPath.endsWith("/")) return false;
  const segments = relPath.split("/").filter(Boolean);
  if (segments.length === 0) return false;

  for (let i = 0; i < segments.length - 1; i++) {
    if (IGNORED_DIRECTORIES.has(segments[i])) {
      return false;
    }
  }

  const fileName = segments[segments.length - 1];
  if (isIgnoredFile(fileName)) return false;

  const ext = path.extname(fileName).toLowerCase();
  return SUPPORTED_EXTENSIONS.has(ext);
}

export async function indexGitHubRepo({
  repoUrl,
  namespace,
}: {
  repoUrl: string;
  namespace?: string;
}): Promise<GitHubIndexingResult> {
  if (!repoUrl || typeof repoUrl !== "string") {
    throw new GitHubRepoError("GitHub repository URL is required.", 400);
  }

  const parsed = parseGitHubRepoUrl(repoUrl);
  const targetNamespace =
    namespace && namespace.trim().length > 0
      ? namespace.trim()
      : parsed.defaultNamespace;

  const zipballUrl = `https://api.github.com/repos/${parsed.owner}/${parsed.repo}/zipball`;

  let response: Response;
  try {
    response = await fetch(zipballUrl, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(60_000),
      headers: {
        "User-Agent": "Codeaware-RAG-App",
        Accept: "application/vnd.github+json",
      },
    });
  } catch (err: unknown) {
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
      throw new GitHubRepoError(
        `Timed out while downloading ${parsed.repoUrl} from GitHub.`,
        504
      );
    }
    throw new GitHubRepoError(
      `Unable to reach GitHub while downloading ${parsed.repoUrl}: ${
        err instanceof Error ? err.message : String(err)
      }`,
      502
    );
  }

  if (!response.ok) {
    if (response.status === 404) {
      throw new GitHubRepoError(
        `Could not download ${parsed.repoUrl}. The repository was not found or is private/unreachable.`,
        404
      );
    }
    if (response.status === 403 || response.status === 429) {
      const remaining = response.headers.get("x-ratelimit-remaining");
      const detail =
        remaining === "0"
          ? "GitHub API rate limit exceeded. Please try again later."
          : `GitHub API returned HTTP ${response.status}. The repository may be private or rate-limited.`;
      throw new GitHubRepoError(detail, 429);
    }
    throw new GitHubRepoError(
      `Failed to fetch repository archive from GitHub (HTTP ${response.status}).`,
      response.status >= 500 ? 502 : 422
    );
  }

  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader && Number(contentLengthHeader) > MAX_ARCHIVE_BYTES) {
    throw new GitHubRepoError(
      `Repository archive exceeds the ${Math.round(MAX_ARCHIVE_BYTES / (1024 * 1024))} MB safety limit.`,
      413
    );
  }

  const archiveBuffer = new Uint8Array(await response.arrayBuffer());
  if (archiveBuffer.byteLength > MAX_ARCHIVE_BYTES) {
    throw new GitHubRepoError(
      `Repository archive exceeds the ${Math.round(MAX_ARCHIVE_BYTES / (1024 * 1024))} MB safety limit.`,
      413
    );
  }

  let acceptedCount = 0;
  let extractedEntries: Record<string, Uint8Array>;
  try {
    extractedEntries = unzipSync(archiveBuffer, {
      filter(file) {
        if (acceptedCount >= MAX_GITHUB_FILES) {
          return false;
        }
        if (file.originalSize > MAX_FILE_BYTES) {
          return false;
        }
        const relPath = stripZipRootFolder(file.name);
        if (!isSupportedRepoPath(relPath)) {
          return false;
        }
        acceptedCount++;
        return true;
      },
    });
  } catch (err: unknown) {
    throw new GitHubRepoError(
      `Failed to extract repository archive: ${err instanceof Error ? err.message : String(err)}`,
      422
    );
  }

  const sourceFiles: SourceFileEntry[] = [];
  for (const [entryName, bytes] of Object.entries(extractedEntries)) {
    const relPath = stripZipRootFolder(entryName);
    if (!isSupportedRepoPath(relPath)) continue;
    if (bytes.includes(0)) continue;
    sourceFiles.push({
      filePath: relPath,
      content: strFromU8(bytes),
    });
    if (sourceFiles.length >= MAX_GITHUB_FILES) break;
  }

  const indexResult = await indexCodeFiles({
    files: sourceFiles,
    namespace: targetNamespace,
  });

  return {
    ...indexResult,
    repoUrl: parsed.repoUrl,
  };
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
    ["system", `${GROUNDED_SYSTEM_PROMPT}\n\nContext:\n{context}`],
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

export async function rewriteQuestionWithHistory(
  question: string,
  history: ChatMessage[]
): Promise<string> {
  const groqApiKey = requireEnv("GROQ_API_KEY");
  const model = new ChatGroq({
    apiKey: groqApiKey,
    model: "openai/gpt-oss-120b",
    temperature: 0,
  });

  const historyText = history
    .map((msg) => `${msg.role === "user" ? "User" : "Assistant"}: ${msg.content}`)
    .join("\n\n");

  const systemInstruction = `You are an expert search query refiner for a codebase search engine.
Given the chat history and the user's latest follow-up question, rewrite the question into a clear, standalone search query that can be used for semantic code search.
Rules:
- Replace all pronouns and ambiguous references (e.g. "that function", "it", "that class", "the helper", "that method") with the exact specific names from the conversation history.
- Keep the search query concise, direct, and focused on code symbols, file names, or technical concepts.
- Do NOT answer the question.
- Do NOT output explanations or preamble. Output ONLY the standalone search query.`;

  const userPrompt = `Chat History:
${historyText}

Latest Question: ${question}

Standalone Search Query:`;

  const response = await model.invoke([
    new SystemMessage(systemInstruction),
    new HumanMessage(userPrompt),
  ]);

  const raw =
    typeof response.content === "string"
      ? response.content
      : JSON.stringify(response.content);
  return raw.trim().replace(/^["']|["']$/g, "");
}

export async function askCodebaseWithHistory({
  question,
  namespace,
  history = [],
}: {
  question: string;
  namespace: string;
  history?: ChatMessage[];
}): Promise<CodebaseQueryResult> {
  let rewrittenQuery = question.trim();

  // 1) If history is non-empty, rewrite question into a standalone search query
  if (history.length > 0) {
    try {
      rewrittenQuery = await rewriteQuestionWithHistory(question, history);
    } catch (err: unknown) {
      console.warn("Query rewriting failed; falling back to raw question:", err);
      rewrittenQuery = question.trim();
    }
  }

  // 2) Connect to Pinecone and retrieve top relevant chunks
  const { pineconeIndex, embeddings } = getPineconeContext();
  const vectorStore = await PineconeStore.fromExistingIndex(embeddings, {
    pineconeIndex,
    namespace,
  });

  const docs = await vectorStore.similaritySearch(rewrittenQuery, 4);

  const sources = docs.map((doc) => {
    const filePath = filePathFromDoc(doc);
    let startLine = typeof doc.metadata.startLine === "number" ? doc.metadata.startLine : 1;
    if (typeof doc.metadata.startLine !== "number" && fs.existsSync(filePath)) {
      try {
        const rawCode = fs.readFileSync(filePath, "utf-8");
        startLine = calculateStartLine(doc.pageContent, rawCode);
      } catch {
        // ignore
      }
    }
    return {
      filePath,
      startLine,
      content: doc.pageContent,
    };
  });

  // 3) Format context with line numbers
  const context = formatRetrievedContext(docs);

  // 4) Build chat prompt with system instructions, context, history, and question
  const messages: BaseMessage[] = [
    new SystemMessage(`${GROUNDED_SYSTEM_PROMPT}\n\nContext:\n${context}`),
  ];

  for (const msg of history) {
    if (msg.role === "user") {
      messages.push(new HumanMessage(msg.content));
    } else {
      messages.push(new AIMessage(msg.content));
    }
  }

  messages.push(new HumanMessage(question));

  const groqApiKey = requireEnv("GROQ_API_KEY");
  const model = new ChatGroq({
    apiKey: groqApiKey,
    model: "openai/gpt-oss-120b",
    temperature: 0.1,
  });

  const response = await model.invoke(messages);
  const answer =
    typeof response.content === "string"
      ? response.content
      : JSON.stringify(response.content);

  return {
    answer,
    rewrittenQuery,
    sources,
  };
}
