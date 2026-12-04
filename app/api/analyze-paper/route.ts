import { type NextRequest, NextResponse } from "next/server";
import { handleFastApiExamAnalysis } from "@/lib/controllers/examAnalyzerController";

export async function POST(request: NextRequest) {
  try {
    return await handleFastApiExamAnalysis(request);
  } catch (err: any) {
    console.error("[ANALYZE-PAPER] Route boundary exception:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to analyze examination pattern." },
      { status: 500 }
    );
  }
}
