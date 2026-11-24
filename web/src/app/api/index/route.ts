export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import * as fs from "node:fs";
import * as path from "node:path";
import { indexCodebaseDirectory } from "@/lib/server-rag";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { directoryPath, project } = body;

    if (!directoryPath || typeof directoryPath !== "string") {
      return NextResponse.json(
        { success: false, error: "directoryPath is required" },
        { status: 400 }
      );
    }

    const projectName = (project || "default").trim();
    // Resolve relative path against project root (parent of web/)
    const resolvedDir = path.isAbsolute(directoryPath)
      ? directoryPath
      : path.resolve(process.cwd(), "..", directoryPath);

    if (!fs.existsSync(resolvedDir)) {
      return NextResponse.json(
        {
          success: false,
          error: `Directory does not exist: "${directoryPath}" (resolved: "${resolvedDir}")`,
        },
        { status: 400 }
      );
    }

    const result = await indexCodebaseDirectory({
      targetDir: resolvedDir,
      namespace: projectName,
    });

    return NextResponse.json({ success: true, ...result });
  } catch (err: unknown) {
    console.error("POST /api/index error:", err);
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : String(err),
      },
      { status: 500 }
    );
  }
}
