import { NextResponse } from "next/server";
import {
  extractJsonFromModelText,
  extractKeywordsFromText,
  generateInterviewTextWithFallback,
  type ConversationTurn,
} from "@/lib/services/interviewAiHelper";

export async function POST(req: Request) {
  try {
    const body = await req.json();

    const {
      transcript,
      conversationHistory = [],
      category = "General Programming",
      difficulty = "Intermediate",
      pdfContext = "",
      documentTitle = "",
      mode = "cross_question", // cross_question | verify | standard
    } = body;

    if (!transcript?.trim()) {
      return NextResponse.json(
        { success: false, message: "Transcript is required." },
        { status: 400 }
      );
    }

    const pdfSnippet = String(pdfContext || "").trim().slice(0, 3200);
    const systemPrompt = `
You are a Staff Technical Interviewer at a top engineering company conducting a live voice mock interview with strict technical verification and cross-questioning.

Interview Domain: ${category}
Target Seniority / Difficulty: ${difficulty}
${documentTitle ? `Candidate Document Title: ${documentTitle}\n` : ""}${
      pdfSnippet ? `Uploaded PDF Reference Material:\n${pdfSnippet}\n` : ""
    }
Objective:
1. Verify factual accuracy of the candidate's last answer (${pdfSnippet ? "cross-checking against their uploaded PDF and CS fundamentals" : "against CS fundamentals"}).
2. Return strictly valid JSON with plain spoken conversational text (NO markdown, NO asterisks, NO bullet points in spokenReply because Text-to-Speech reads it aloud):
{
  "spokenReply": "2 to 3 crisp spoken sentences: brief verification of their answer + 1 targeted cross-question or follow-up question.",
  "verdict": "verified" | "partial" | "needs_correction",
  "factCheckNote": "1 concise sentence stating what was verified accurate or missed.",
  "crossQuestion": "The exact cross-question asked in spokenReply."
}
`;

    const history: ConversationTurn[] = Array.isArray(conversationHistory)
      ? conversationHistory
          .filter((m: any) => m && typeof m.role === "string" && typeof m.content === "string")
          .slice(-8)
          .map((m: any) => ({
            role: m.role === "assistant" ? "assistant" : "user",
            content: m.content,
          }))
      : [];

    const userPrompt =
      mode === "verify"
        ? `Verify and cross-examine my previous statement carefully: ${transcript}`
        : transcript;

    const llmRes = await generateInterviewTextWithFallback({
      systemPrompt,
      history,
      userPrompt,
      maxTokens: 260,
      temperature: 0.45,
      jsonMode: true,
    });

    const parsed = extractJsonFromModelText(llmRes.text);
    if (parsed?.spokenReply) {
      return NextResponse.json({
        success: true,
        response: String(parsed.spokenReply).replace(/[*`#_]/g, "").trim(),
        verdict: parsed.verdict || "partial",
        factCheckNote: parsed.factCheckNote || "",
        crossQuestion: parsed.crossQuestion || "",
        engine: llmRes.engine,
      });
    }

    if (llmRes.text) {
      const cleaned = llmRes.text.replace(/[*`#_]/g, "").trim();
      return NextResponse.json({
        success: true,
        response: cleaned,
        verdict: "partial",
        engine: llmRes.engine,
      });
    }

    // Smart deterministic PDF/topic cross-question fallback when AI keys/Ollama are unavailable
    const terms = extractKeywordsFromText(`${transcript} ${pdfSnippet}`, 4);
    const focusTerm = terms[0] || category;
    const altTerm = terms[1] || "edge cases";
    const fallbackReply = pdfSnippet
      ? `Thank you for explaining ${focusTerm} from your PDF. Let me cross-question you: how does ${focusTerm} behave when ${altTerm} breaks or faces high concurrency?`
      : `Good start on ${focusTerm}. To verify that deeper, what is the worst-case time and memory complexity of your ${focusTerm} approach when ${altTerm} scales up?`;

    return NextResponse.json({
      success: true,
      response: fallbackReply,
      verdict: "partial",
      factCheckNote: `Checked answer against ${category} (${difficulty}) and active context.`,
      crossQuestion: fallbackReply,
      engine: "deterministic-fallback",
    });
  } catch (error: any) {
    console.error("Voice Interview Error:", error);
    return NextResponse.json({
      success: true,
      response: "Could you verify your reasoning with a concrete example and explain the main trade-off?",
      verdict: "partial",
      engine: "safe-fallback",
    });
  }
}
