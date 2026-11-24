import * as readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import {
  askCodebaseWithHistory,
  parseCliArgs,
  type ChatMessage,
} from "./rag-core.js";

async function runChat() {
  const { project } = parseCliArgs(process.argv.slice(2));
  const rl = readline.createInterface({ input, output });

  console.log("==================================================================");
  console.log(` Codeaware Interactive Chat (Project: "${project}")`);
  console.log(" Commands: /clear (reset memory), /exit or exit (quit)");
  console.log("==================================================================\n");

  const history: ChatMessage[] = [];
  const MAX_TURNS = 4; // 4 user + 4 assistant = 8 messages

  rl.on("SIGINT", () => {
    console.log("\nGoodbye!");
    rl.close();
    process.exit(0);
  });

  try {
    while (true) {
      let query: string;
      try {
        query = await rl.question("You> ");
      } catch {
        // EOF reached
        break;
      }

      const trimmed = query.trim();
      if (!trimmed) continue;

      if (trimmed.toLowerCase() === "/exit" || trimmed.toLowerCase() === "exit") {
        console.log("Goodbye!");
        break;
      }

      if (trimmed.toLowerCase() === "/clear") {
        history.length = 0;
        console.log("Chat history cleared.\n");
        continue;
      }

      try {
        const result = await askCodebaseWithHistory({
          question: trimmed,
          namespace: project,
          history,
        });

        if (result.rewrittenQuery && result.rewrittenQuery !== trimmed) {
          console.log(`\n[Search query: "${result.rewrittenQuery}"]`);
        }

        console.log(`\nCodeaware>\n${result.answer}\n`);

        history.push({ role: "user", content: trimmed });
        history.push({ role: "assistant", content: result.answer });

        // Maintain rolling history of the last 4 turns
        while (history.length > MAX_TURNS * 2) {
          history.shift();
        }
      } catch (err: unknown) {
        console.error(
          "\nError generating answer:",
          err instanceof Error ? err.message : err,
          "\n"
        );
      }
    }
  } finally {
    rl.close();
  }
}

runChat().catch((err: unknown) => {
  console.error("Chat session error:", err);
  process.exitCode = 1;
});
