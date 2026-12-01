import { NextResponse } from "next/server";
import {
  extractKeywordsFromText,
  generateInterviewTextWithFallback,
  type ConversationTurn,
} from "@/lib/services/interviewAiHelper";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { messages, category, difficulty, pdfContext = "", documentTitle = "" } = body;

    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      return NextResponse.json(
        { success: false, message: "messages array is required" },
        { status: 400 }
      );
    }

    const pdfSnippet = String(pdfContext || "").trim().slice(0, 3500);
    const systemPrompt = `You are an expert AI Interview Coach & Technical Fact-Checker.
${category ? `Current focus area: ${category}. ` : ""}${difficulty ? `Difficulty level: ${difficulty}. ` : ""}
${documentTitle ? `Candidate Uploaded PDF: ${documentTitle}. ` : ""}${
      pdfSnippet ? `\nUploaded PDF Reference Content:\n${pdfSnippet}\n` : ""
    }
Your role:
- Verify candidate explanations accurately against Computer Science fundamentals${pdfSnippet ? " and the uploaded PDF" : ""}.
- Point out any inaccuracies or missing edge cases clearly.
- Ask 1 sharp follow-up cross-question to test deeper understanding, complexity, and real-world trade-offs.
- Keep responses focused and actionable (3-5 concise sentences).`;

    const cleanMsgs: ConversationTurn[] = messages
      .filter((m: any) => m && typeof m.role === "string" && typeof m.content === "string")
      .map((m: any) => ({
        role: m.role === "assistant" ? "assistant" : "user",
        content: m.content,
      }));

    const latestUserMsg = cleanMsgs[cleanMsgs.length - 1]?.content || "";
    const history = cleanMsgs.slice(0, -1).slice(-8);

    const llmRes = await generateInterviewTextWithFallback({
      systemPrompt,
      history,
      userPrompt: latestUserMsg,
      maxTokens: 420,
      temperature: 0.55,
      jsonMode: false,
    });

    if (llmRes.text) {
      return NextResponse.json({
        success: true,
        reply: llmRes.text,
        engine: llmRes.engine,
      });
    }

    // Deterministic technical coach fallback
    const keyTerms = extractKeywordsFromText(`${latestUserMsg} ${pdfSnippet}`, 4);
    const focus = keyTerms[0] || category || "this concept";
    const fallbackReply = pdfSnippet
      ? `Based on your uploaded document "${documentTitle || "PDF"}" and your point on **${focus}**: verify whether you have covered constraints, failure handling, and complexity. Cross-question: how would you test and validate **${focus}** if input constraints doubled?`
      : `Good point regarding **${focus}**. To verify technical accuracy for ${category || "the interview"} (${difficulty || "Medium"}), make sure to explicitly mention Big-O complexity and edge cases. Cross-question: what trade-off makes **${focus}** preferable over alternative designs?`;

    return NextResponse.json({
      success: true,
      reply: fallbackReply,
      engine: "deterministic-fallback",
    });
  } catch (error: any) {
    console.error("Interview chat error:", error);
    return NextResponse.json({
      success: true,
      reply: "Please share your approach step by step along with its time complexity and edge cases so I can verify and cross-question it.",
      engine: "safe-fallback",
    });
  }
}
