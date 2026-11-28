export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

import { NextResponse } from "next/server";
import { GitHubRepoError, indexGitHubRepo } from "@/lib/server-rag";

export async function POST(req: Request) {
  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { success: false, error: "Invalid JSON request body." },
        { status: 400 }
      );
    }

    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { success: false, error: "Request body must be a JSON object." },
        { status: 400 }
      );
    }

    const { repoUrl, project } = body as {
      repoUrl?: unknown;
      project?: unknown;
    };

    if (!repoUrl || typeof repoUrl !== "string" || !repoUrl.trim()) {
      return NextResponse.json(
        { success: false, error: "repoUrl is required." },
        { status: 400 }
      );
    }

    const namespace =
      typeof project === "string" && project.trim().length > 0
        ? project.trim()
        : undefined;

    const result = await indexGitHubRepo({
      repoUrl: repoUrl.trim(),
      namespace,
    });

    return NextResponse.json({ success: true, ...result });
  } catch (err: unknown) {
    console.error("POST /api/index-github error:", err);

    if (err instanceof GitHubRepoError) {
      return NextResponse.json(
        { success: false, error: err.message },
        { status: err.statusCode }
      );
    }

    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : String(err),
      },
      { status: 500 }
    );
  }
}
