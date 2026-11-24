import "dotenv/config";
import { parseCliArgs, indexCodebaseDirectory } from "./rag-core.js";

async function main() {
  const { project, positional } = parseCliArgs(process.argv.slice(2));
  const targetDir = positional[0] || "./src";

  console.log(`Starting Codebase Indexing targeting: "${targetDir}" (Project Namespace: "${project}")\n`);
  const result = await indexCodebaseDirectory({ targetDir, namespace: project });

  console.log(`Found ${result.filesIndexed} file(s).`);
  console.log(`Generated ${result.chunksIndexed} chunk(s).`);
  console.log(
    `Successfully embedded and indexed all ${result.chunksIndexed} chunk(s) into namespace "${result.namespace}"!\n`
  );
}

main().catch((err: unknown) => {
  console.error("Indexing failed:", err);
  process.exitCode = 1;
});
