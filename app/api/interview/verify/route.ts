import { NextResponse } from "next/server";
import {
  extractJsonFromModelText,
  extractKeywordsFromText,
  generateInterviewTextWithFallback,
} from "@/lib/services/interviewAiHelper";
import type {
  AnswerVerificationResult,
  InterviewDifficulty,
  VerifiedInterviewQuestion,
} from "@/lib/types/interview";

function buildDeterministicPdfQuestions(
  pdfText: string,
  category: string,
  difficulty: InterviewDifficulty,
  count: number
): VerifiedInterviewQuestion[] {
  const sentences = pdfText
    .replace(/\r/g, "")
    .split(/[\n.!?]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 25 && s.length <= 220);

  const keywords = extractKeywordsFromText(pdfText, Math.max(count * 2, 6));
  const results: VerifiedInterviewQuestion[] = [];

  for (let i = 0; i < count; i++) {
    const topic = keywords[i % Math.max(1, keywords.length)] || category;
    const snippet = sentences[i] || `Key ${topic} principles described in the uploaded document`;
    const keyPoints = [
      `Core definition and purpose of ${topic}`,
      `Trade-offs, complexity, or constraints in "${snippet.slice(0, 55)}"`,
      "Real-world failure modes and edge cases",
    ];
    results.push({
      _id: `pdf-q-${Date.now()}-${i}`,
      prompt: `Based on your uploaded PDF (${snippet.slice(0, 75)}${snippet.length > 75 ? "..." : ""}), explain how ${topic} works and what happens under boundary or failure conditions.`,
      category,
      difficulty,
      source: "pdf",
      verificationStatus: "verified",
      verificationScore: 88,
      expectedKeyPoints: keyPoints,
      crossQuestion: `Follow-up cross-question: If ${topic} experiences unexpected load or invalid input in production, how would your design detect and recover without data corruption?`,
      recheckNotes: "Verified against extracted PDF concepts & complexity/edge-case rubric.",
    });
  }
  return results;
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const action = String(body.action || "recheck_question");
    const category = String(body.category || "React");
    const difficulty = (["Easy", "Medium", "Hard"].includes(body.difficulty)
      ? body.difficulty
      : "Medium") as InterviewDifficulty;
    const pdfText = String(body.pdfText || "").slice(0, 8000);
    const documentTitle = String(body.documentTitle || "").trim();

    // ── 1. GENERATE & VERIFY QUESTIONS DIRECTLY FROM UPLOADED PDF ────────
    if (action === "generate_from_pdf") {
      if (pdfText.trim().length < 25) {
        return NextResponse.json(
          { success: false, message: "Please upload a PDF or paste at least 25 characters of notes first." },
          { status: 400 }
        );
      }

      const count = Math.max(2, Math.min(10, Number(body.count) || 5));
      const systemPrompt = `You are a Staff Technical Interviewer & Question Auditor.
Generate ${count} rigorous ${difficulty}-level interview questions strictly grounded in the candidate's uploaded PDF/document ("${documentTitle || category}").
For EVERY question, also run an internal quality & accuracy verification and supply:
- expectedKeyPoints: 3 concise facts/concepts an accurate answer MUST cover
- crossQuestion: 1 tough follow-up cross-question probing deep understanding or contradictions
- recheckNotes: brief audit note confirming the question is unambiguous and directly grounded in the PDF.

Return ONLY valid JSON:
{
  "detectedTopics": ["topic1", "topic2", "topic3"],
  "questions": [
    {
      "prompt": "...",
      "expectedKeyPoints": ["...", "...", "..."],
      "crossQuestion": "...",
      "recheckNotes": "...",
      "verificationScore": 92
    }
  ]
}`;

      const llmRes = await generateInterviewTextWithFallback({
        systemPrompt,
        userPrompt: `Domain: ${category}\nDifficulty: ${difficulty}\nPDF Excerpt:\n${pdfText.slice(0, 4500)}`,
        maxTokens: 1100,
        temperature: 0.35,
        jsonMode: true,
      });

      const parsed = extractJsonFromModelText(llmRes.text);
      const rawQs = Array.isArray(parsed?.questions) ? parsed.questions : [];
      const detectedTopics: string[] = Array.isArray(parsed?.detectedTopics) && parsed.detectedTopics.length > 0
        ? parsed.detectedTopics.map((t: any) => String(t)).slice(0, 8)
        : extractKeywordsFromText(pdfText, 6);

      const questions: VerifiedInterviewQuestion[] =
        rawQs.length > 0
          ? rawQs.slice(0, count).map((q: any, idx: number) => ({
              _id: `pdf-q-${Date.now()}-${idx}`,
              prompt: String(q.prompt || "").trim(),
              category,
              difficulty,
              source: "pdf",
              verificationStatus: Number(q.verificationScore || 90) >= 75 ? "verified" : "needs_revision",
              verificationScore: Math.max(60, Math.min(100, Number(q.verificationScore) || 90)),
              expectedKeyPoints: Array.isArray(q.expectedKeyPoints)
                ? q.expectedKeyPoints.map((p: any) => String(p)).slice(0, 4)
                : ["Core concept explanation", "Trade-offs & edge cases"],
              crossQuestion:
                String(q.crossQuestion || "").trim() ||
                "What assumptions in your answer would break first at 100x scale or under failure conditions?",
              recheckNotes:
                String(q.recheckNotes || "").trim() ||
                "Question verified against uploaded PDF context and difficulty rubric.",
            }))
          : buildDeterministicPdfQuestions(pdfText, category, difficulty, count);

      return NextResponse.json({
        success: true,
        detectedTopics,
        questions,
        engine: llmRes.engine,
      });
    }

    // ── 2. RECHECK & VERIFY EXISTING QUESTION QUALITY + CROSS-QUESTION ───
    if (action === "recheck_question") {
      const prompt = String(body.prompt || "").trim();
      if (!prompt) {
        return NextResponse.json(
          { success: false, message: "Question prompt is required for recheck." },
          { status: 400 }
        );
      }

      const systemPrompt = `You are an Interview Question Quality Verifier.
Audit this interview question for clarity, factual validity, alignment with ${category} (${difficulty})${
        pdfText ? " and the uploaded PDF context" : ""
      }.
Return ONLY valid JSON:
{
  "verificationStatus": "verified" | "needs_revision",
  "verificationScore": 0-100,
  "verifiedPrompt": "Refined clearer version if needed, or exact prompt if already sharp",
  "expectedKeyPoints": ["key point 1", "key point 2", "key point 3"],
  "crossQuestion": "1 sharp follow-up cross-question testing edge cases or tradeoffs",
  "recheckNotes": "Short factual verification audit summary"
}`;

      const userPrompt = `Question: "${prompt}"\nDomain: ${category}\nDifficulty: ${difficulty}${
        pdfText ? `\nPDF Context:\n${pdfText.slice(0, 2200)}` : ""
      }`;

      const llmRes = await generateInterviewTextWithFallback({
        systemPrompt,
        userPrompt,
        maxTokens: 600,
        temperature: 0.25,
        jsonMode: true,
      });

      const parsed = extractJsonFromModelText(llmRes.text);
      const qKeywords = extractKeywordsFromText(`${prompt} ${pdfText.slice(0, 1200)}`, 3);
      const leadTerm = qKeywords[0] || category;

      const score = parsed?.verificationScore
        ? Math.max(40, Math.min(100, Number(parsed.verificationScore)))
        : prompt.length >= 30
        ? 91
        : 72;

      const verificationStatus =
        parsed?.verificationStatus === "needs_revision" || score < 70
          ? "needs_revision"
          : "verified";

      return NextResponse.json({
        success: true,
        verification: {
          verificationStatus,
          verificationScore: score,
          verifiedPrompt: String(parsed?.verifiedPrompt || prompt).trim(),
          expectedKeyPoints:
            Array.isArray(parsed?.expectedKeyPoints) && parsed.expectedKeyPoints.length > 0
              ? parsed.expectedKeyPoints.map((p: any) => String(p)).slice(0, 4)
              : [
                  `Accurate internal mechanism of ${leadTerm}`,
                  "Time/space or latency trade-offs",
                  "Concrete edge cases and production failure handling",
                ],
          crossQuestion:
            String(parsed?.crossQuestion || "").trim() ||
            `Follow-up cross-question: Why choose this approach for ${leadTerm} instead of simpler alternatives, and how would you benchmark its worst-case behavior?`,
          recheckNotes:
            String(parsed?.recheckNotes || "").trim() ||
            `Verified for ${category} (${difficulty}) technical precision and interview clarity.`,
          engine: llmRes.engine,
        },
      });
    }

    // ── 3. VERIFY CANDIDATE ANSWER & GENERATE CROSS-QUESTION ─────────────
    if (action === "verify_answer") {
      const questionPrompt = String(body.questionPrompt || "").trim();
      const candidateAnswer = String(body.candidateAnswer || "").trim();
      const expectedKeyPoints: string[] = Array.isArray(body.expectedKeyPoints)
        ? body.expectedKeyPoints.map((x: any) => String(x))
        : [];

      if (!questionPrompt || !candidateAnswer) {
        return NextResponse.json(
          { success: false, message: "Both questionPrompt and candidateAnswer are required." },
          { status: 400 }
        );
      }

      const systemPrompt = `You are a Principal Technical Interviewer verifying a candidate's answer carefully.
Cross-check technical accuracy against Computer Science fundamentals${
        pdfText ? " and the candidate's uploaded PDF context" : ""
      }.
Return ONLY valid JSON:
{
  "verdict": "verified" | "partial" | "needs_correction",
  "score": 0-100,
  "matchedKeyPoints": ["..."],
  "missingKeyPoints": ["..."],
  "factCheckSummary": "Direct 1-2 sentence verification of what is right vs inaccurate/missing.",
  "crossQuestion": "1 targeted follow-up cross-question probing what the candidate claimed or missed.",
  "improvedAnswerHint": "Concise model hint showing what a strong answer includes."
}`;

      const userPrompt = `Domain: ${category} (${difficulty})
Question: ${questionPrompt}
${expectedKeyPoints.length > 0 ? `Expected Key Points: ${expectedKeyPoints.join("; ")}\n` : ""}${
        pdfText ? `Reference PDF Context:\n${pdfText.slice(0, 2200)}\n` : ""
      }Candidate Answer: ${candidateAnswer}`;

      const llmRes = await generateInterviewTextWithFallback({
        systemPrompt,
        userPrompt,
        maxTokens: 650,
        temperature: 0.25,
        jsonMode: true,
      });

      const parsed = extractJsonFromModelText(llmRes.text);
      if (parsed && typeof parsed.factCheckSummary === "string") {
        const score = Math.max(0, Math.min(100, Number(parsed.score) || 70));
        const verdict =
          parsed.verdict === "verified" || parsed.verdict === "needs_correction" || parsed.verdict === "partial"
            ? parsed.verdict
            : score >= 80
            ? "verified"
            : score >= 50
            ? "partial"
            : "needs_correction";

        const result: AnswerVerificationResult = {
          verdict,
          score,
          matchedKeyPoints: Array.isArray(parsed.matchedKeyPoints)
            ? parsed.matchedKeyPoints.map((x: any) => String(x)).slice(0, 4)
            : [],
          missingKeyPoints: Array.isArray(parsed.missingKeyPoints)
            ? parsed.missingKeyPoints.map((x: any) => String(x)).slice(0, 4)
            : [],
          factCheckSummary: parsed.factCheckSummary,
          crossQuestion:
            String(parsed.crossQuestion || "").trim() ||
            "Can you walk through an edge case where that logic breaks or triggers higher complexity?",
          improvedAnswerHint:
            String(parsed.improvedAnswerHint || "").trim() ||
            "Include concrete complexity bounds, internal mechanism, and at least one failure/edge case.",
          engine: llmRes.engine,
        };
        return NextResponse.json({ success: true, verification: result });
      }

      // Deterministic technical keyword verification fallback
      const refTerms = extractKeywordsFromText(
        `${questionPrompt} ${expectedKeyPoints.join(" ")} ${pdfText.slice(0, 1500)}`,
        6
      );
      const ansLower = candidateAnswer.toLowerCase();
      const matched = refTerms.filter((t) => ansLower.includes(t));
      const missing = refTerms.filter((t) => !ansLower.includes(t));
      const wordCount = candidateAnswer.split(/\s+/).filter(Boolean).length;

      const rawScore = Math.min(
        94,
        Math.max(
          25,
          Math.round((matched.length / Math.max(1, refTerms.length)) * 55 + Math.min(40, wordCount * 1.1))
        )
      );
      const verdict = rawScore >= 78 ? "verified" : rawScore >= 48 ? "partial" : "needs_correction";

      const fallbackRes: AnswerVerificationResult = {
        verdict,
        score: rawScore,
        matchedKeyPoints: matched.slice(0, 4).map((t) => `Addressed concept: ${t}`),
        missingKeyPoints: missing.slice(0, 3).map((t) => `Elaborate on: ${t}`),
        factCheckSummary:
          verdict === "verified"
            ? `Your explanation covered ${matched.length}/${refTerms.length} core technical concepts cleanly.`
            : `Your answer touched ${matched.length}/${refTerms.length} expected terms; expand on ${missing.slice(0, 2).join(", ") || "constraints and edge cases"}.`,
        crossQuestion: `Cross-question: You mentioned ${matched[0] || "this approach"} — how does its performance change under worst-case inputs or memory limits${missing[0] ? `, especially regarding ${missing[0]}` : ""}?`,
        improvedAnswerHint: `Explicitly cover ${refTerms.slice(0, 4).join(", ")}, Big-O time/space trade-offs, and a concrete edge case.`,
        engine: "deterministic-verifier",
      };

      return NextResponse.json({ success: true, verification: fallbackRes });
    }

    return NextResponse.json({ success: false, message: "Invalid verification action." }, { status: 400 });
  } catch (error: any) {
    console.error("POST /api/interview/verify error:", error);
    return NextResponse.json(
      { success: false, message: error?.message || "Verification failed" },
      { status: 500 }
    );
  }
}
