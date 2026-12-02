import { type NextRequest, NextResponse } from "next/server";
import { handleSoapExamAnalysis } from "@/lib/controllers/examAnalyzerController";

export async function POST(req: NextRequest) {
  try {
    return await handleSoapExamAnalysis(req);
  } catch (err: any) {
    console.error("[SOAP-API] Route boundary exception:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to process SOAP analysis request." },
      { status: 500 }
    );
  }
}
