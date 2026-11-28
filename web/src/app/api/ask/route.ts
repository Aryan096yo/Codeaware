export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

import { NextResponse } from "next/server";
import { askCodebaseWithHistory, type ChatMessage } from "@/lib/server-rag";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { question, project, history } = body;

    if (!question || typeof question !== "string") {
      return NextResponse.json(
        { success: false, error: "question is required" },
        { status: 400 }
      );
    }

    const projectName = (project || "default").trim();
    const chatHistory: ChatMessage[] = Array.isArray(history) ? history : [];

    const result = await askCodebaseWithHistory({
      question: question.trim(),
      namespace: projectName,
      history: chatHistory,
    });

    return NextResponse.json({ success: true, ...result });
  } catch (err: unknown) {
    console.error("POST /api/ask error:", err);
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : String(err),
      },
      { status: 500 }
    );
  }
}
