import { NextResponse } from "next/server";
import mongoose from "mongoose";
import dbConnect from "@/lib/mongodb";
import {
  extractJsonFromModelText,
  extractKeywordsFromText,
  generateInterviewTextWithFallback,
  type ConversationTurn,
} from "@/lib/services/interviewAiHelper";

const VOICE_LIMIT_MAX = 15;
const VOICE_WINDOW_MS = 10 * 60 * 60 * 1000; // 10 hours

interface RateBucket {
  count: number;
  windowStart: number;
}

const memoryBuckets = new Map<string, RateBucket>();

const VoiceRateLimitSchema = new mongoose.Schema({
  key: { type: String, unique: true, required: true },
  count: { type: Number, default: 0 },
  windowStart: { type: Number, default: () => Date.now() },
  updatedAt: { type: Date, default: Date.now },
});

const VoiceRateLimitModel =
  mongoose.models.VoiceRateLimit ||
  mongoose.model("VoiceRateLimit", VoiceRateLimitSchema);

function getClientKey(req: Request, bodyUserId?: string | null): string {
  const uid = (bodyUserId || "").trim();
  if (uid && uid !== "guest" && uid !== "USR-GUESTBYPASS") {
    return `user:${uid}`;
  }
  const forwarded = req.headers.get("x-forwarded-for") || "";
  const ip = forwarded.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "guest";
  return `ip:${ip}`;
}

function buildRateMeta(count: number, windowStart: number, now: number) {
  const elapsed = now - windowStart;
  const expired = elapsed >= VOICE_WINDOW_MS;
  const effectiveCount = expired ? 0 : count;
  const effectiveStart = expired ? now : windowStart;
  const resetAt = effectiveStart + VOICE_WINDOW_MS;
  const resetInSeconds = Math.max(0, Math.ceil((resetAt - now) / 1000));
  return {
    limit: VOICE_LIMIT_MAX,
    used: effectiveCount,
    remaining: Math.max(0, VOICE_LIMIT_MAX - effectiveCount),
    resetAt,
    resetInSeconds,
    windowHours: 10,
  };
}

async function checkAndConsumeVoiceQuota(key: string, consume: boolean) {
  const now = Date.now();

  // Try MongoDB first for cross-instance persistence, fall back cleanly to memory
  try {
    await dbConnect();
    let doc: any = await VoiceRateLimitModel.findOne({ key }).maxTimeMS(2500);

    if (!doc) {
      if (consume) {
        doc = await VoiceRateLimitModel.create({
          key,
          count: 1,
          windowStart: now,
          updatedAt: new Date(now),
        });
        return { allowed: true, meta: buildRateMeta(1, now, now) };
      }
      return { allowed: true, meta: buildRateMeta(0, now, now) };
    }

    const windowExpired = now - Number(doc.windowStart || 0) >= VOICE_WINDOW_MS;
    if (windowExpired) {
      doc.windowStart = now;
      doc.count = consume ? 1 : 0;
      doc.updatedAt = new Date(now);
      await doc.save();
      return { allowed: true, meta: buildRateMeta(doc.count, doc.windowStart, now) };
    }

    const currentCount = Number(doc.count || 0);
    if (consume && currentCount >= VOICE_LIMIT_MAX) {
      return { allowed: false, meta: buildRateMeta(currentCount, doc.windowStart, now) };
    }

    if (consume) {
      doc.count = currentCount + 1;
      doc.updatedAt = new Date(now);
      await doc.save();
    }

    return {
      allowed: currentCount < VOICE_LIMIT_MAX || !consume,
      meta: buildRateMeta(doc.count, doc.windowStart, now),
    };
  } catch {
    // In-memory fallback
    let bucket = memoryBuckets.get(key);
    if (!bucket || now - bucket.windowStart >= VOICE_WINDOW_MS) {
      bucket = { count: 0, windowStart: now };
    }
    if (consume && bucket.count >= VOICE_LIMIT_MAX) {
      memoryBuckets.set(key, bucket);
      return { allowed: false, meta: buildRateMeta(bucket.count, bucket.windowStart, now) };
    }
    if (consume) {
      bucket.count += 1;
    }
    memoryBuckets.set(key, bucket);
    return { allowed: true, meta: buildRateMeta(bucket.count, bucket.windowStart, now) };
  }
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const userId = searchParams.get("userId");
    const key = getClientKey(req, userId);
    const { meta } = await checkAndConsumeVoiceQuota(key, false);
    return NextResponse.json({ success: true, rateLimit: meta });
  } catch {
    const now = Date.now();
    return NextResponse.json({
      success: true,
      rateLimit: buildRateMeta(0, now, now),
    });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();

    const {
      userId,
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

    const key = getClientKey(req, userId);
    const quota = await checkAndConsumeVoiceQuota(key, true);
    if (!quota.allowed) {
      const hrs = Math.floor(quota.meta.resetInSeconds / 3600);
      const mins = Math.ceil((quota.meta.resetInSeconds % 3600) / 60);
      return NextResponse.json(
        {
          success: false,
          rateLimited: true,
          message: `Voice interview limit reached (${VOICE_LIMIT_MAX} turns per 10 hours). Quota refreshes automatically in ${hrs}h ${mins}m.`,
          rateLimit: quota.meta,
        },
        { status: 429 }
      );
    }

    const pdfSnippet = String(pdfContext || "").trim().slice(0, 3200);
    const systemPrompt = `
You are a senior engineering interviewer having a natural, respectful, and focused 1-on-1 voice conversation with a candidate.

Domain: ${category}
Level: ${difficulty}
${documentTitle ? `Candidate Document: ${documentTitle}\n` : ""}${
      pdfSnippet ? `Reference Notes:\n${pdfSnippet}\n` : ""
    }
Guidelines:
1. Sound natural and conversational (like a real human interviewer speaking aloud — no robotic phrasing, no markdown, no asterisks, no lists).
2. Keep spokenReply concise (1–2 natural sentences acknowledging what they got right or clarifying gently, followed by 1 clear follow-up question).
3. Return strictly valid JSON:
{
  "spokenReply": "Natural spoken response + 1 follow-up question.",
  "verdict": "verified" | "partial" | "needs_correction",
  "factCheckNote": "1 short sentence summarizing accuracy or what to refine.",
  "crossQuestion": "The exact follow-up question asked."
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
        ? `Please double-check my previous answer and ask a clarifying follow-up: ${transcript}`
        : transcript;

    const llmRes = await generateInterviewTextWithFallback({
      systemPrompt,
      history,
      userPrompt,
      maxTokens: 240,
      temperature: 0.5,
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
        rateLimit: quota.meta,
      });
    }

    if (llmRes.text) {
      const cleaned = llmRes.text.replace(/[*`#_]/g, "").trim();
      return NextResponse.json({
        success: true,
        response: cleaned,
        verdict: "partial",
        engine: llmRes.engine,
        rateLimit: quota.meta,
      });
    }

    const terms = extractKeywordsFromText(`${transcript} ${pdfSnippet}`, 4);
    const focusTerm = terms[0] || category;
    const altTerm = terms[1] || "edge cases";
    const fallbackReply = pdfSnippet
      ? `That makes sense regarding ${focusTerm}. Could you walk me through what happens if ${altTerm} changes under heavy load?`
      : `Good point on ${focusTerm}. How would you handle ${altTerm} or scale that solution further?`;

    return NextResponse.json({
      success: true,
      response: fallbackReply,
      verdict: "partial",
      factCheckNote: `Reviewed against ${category} (${difficulty}) fundamentals.`,
      crossQuestion: fallbackReply,
      engine: "deterministic-fallback",
      rateLimit: quota.meta,
    });
  } catch (error: any) {
    console.error("Voice Interview Error:", error);
    return NextResponse.json({
      success: true,
      response: "Could you share a quick concrete example and explain the main trade-off?",
      verdict: "partial",
      engine: "safe-fallback",
    });
  }
}
