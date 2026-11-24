export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { listProjectNamespaces } from "@/lib/server-rag";

export async function GET() {
  try {
    const projects = await listProjectNamespaces();
    return NextResponse.json({ success: true, projects });
  } catch (err: unknown) {
    console.error("GET /api/projects error:", err);
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : String(err),
      },
      { status: 500 }
    );
  }
}
