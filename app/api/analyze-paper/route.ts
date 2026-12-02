import { type NextRequest, NextResponse } from "next/server";
import { handleRestExamAnalysis } from "@/lib/controllers/examAnalyzerController";

export async function POST(request: NextRequest) {
  try {
    return await handleRestExamAnalysis(request);
  } catch (err: any) {
    console.error("[ANALYZE-PAPER] Route boundary exception:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to analyze examination pattern." },
      { status: 500 }
    );
  }
}
