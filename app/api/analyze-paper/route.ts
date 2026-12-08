import { type NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import dbConnect from "@/lib/mongodb";
import { handleFastApiExamAnalysis } from "@/lib/controllers/examAnalyzerController";

const EXAM_LIMIT_MAX = 6;
const EXAM_WINDOW_MS = 10 * 60 * 60 * 1000; // 10 hours

interface ExamRateBucket {
  count: number;
  windowStart: number;
}

const memoryExamBuckets = new Map<string, ExamRateBucket>();

const ExamAnalyzerRateLimitSchema = new mongoose.Schema({
  key: { type: String, unique: true, required: true },
  count: { type: Number, default: 0 },
  windowStart: { type: Number, default: () => Date.now() },
  updatedAt: { type: Date, default: Date.now },
});

const ExamAnalyzerRateLimitModel =
  mongoose.models.ExamAnalyzerRateLimit ||
  mongoose.model("ExamAnalyzerRateLimit", ExamAnalyzerRateLimitSchema);

function getExamClientKey(req: NextRequest, userId?: string | null): string {
  const uid = (userId || "").trim();
  if (uid && uid !== "guest") {
    return `user:${uid}`;
  }
  const forwarded = req.headers.get("x-forwarded-for") || "";
  const ip = forwarded.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "guest";
  return `ip:${ip}`;
}

function buildExamRateMeta(count: number, windowStart: number, now: number) {
  const elapsed = now - windowStart;
  const expired = elapsed >= EXAM_WINDOW_MS;
  const effectiveCount = expired ? 0 : count;
  const effectiveStart = expired ? now : windowStart;
  const resetAt = effectiveStart + EXAM_WINDOW_MS;
  const resetInSeconds = Math.max(0, Math.ceil((resetAt - now) / 1000));
  return {
    limit: EXAM_LIMIT_MAX,
    used: effectiveCount,
    remaining: Math.max(0, EXAM_LIMIT_MAX - effectiveCount),
    resetAt,
    resetInSeconds,
    windowHours: 10,
  };
}

async function checkAndConsumeExamQuota(key: string, consume: boolean) {
  const now = Date.now();
  try {
    await dbConnect();
    let doc: any = await ExamAnalyzerRateLimitModel.findOne({ key }).maxTimeMS(2500);

    if (!doc) {
      if (consume) {
        doc = await ExamAnalyzerRateLimitModel.create({
          key,
          count: 1,
          windowStart: now,
          updatedAt: new Date(now),
        });
        return { allowed: true, meta: buildExamRateMeta(1, now, now) };
      }
      return { allowed: true, meta: buildExamRateMeta(0, now, now) };
    }

    const windowExpired = now - Number(doc.windowStart || 0) >= EXAM_WINDOW_MS;
    if (windowExpired) {
      doc.windowStart = now;
      doc.count = consume ? 1 : 0;
      doc.updatedAt = new Date(now);
      await doc.save();
      return { allowed: true, meta: buildExamRateMeta(doc.count, doc.windowStart, now) };
    }

    const currentCount = Number(doc.count || 0);
    if (consume && currentCount >= EXAM_LIMIT_MAX) {
      return { allowed: false, meta: buildExamRateMeta(currentCount, doc.windowStart, now) };
    }

    if (consume) {
      doc.count = currentCount + 1;
      doc.updatedAt = new Date(now);
      await doc.save();
    }

    return {
      allowed: currentCount < EXAM_LIMIT_MAX || !consume,
      meta: buildExamRateMeta(doc.count, doc.windowStart, now),
    };
  } catch {
    let bucket = memoryExamBuckets.get(key);
    if (!bucket || now - bucket.windowStart >= EXAM_WINDOW_MS) {
      bucket = { count: 0, windowStart: now };
    }
    if (consume && bucket.count >= EXAM_LIMIT_MAX) {
      memoryExamBuckets.set(key, bucket);
      return { allowed: false, meta: buildExamRateMeta(bucket.count, bucket.windowStart, now) };
    }
    if (consume) {
      bucket.count += 1;
    }
    memoryExamBuckets.set(key, bucket);
    return { allowed: true, meta: buildExamRateMeta(bucket.count, bucket.windowStart, now) };
  }
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const userId = searchParams.get("userId") || request.headers.get("x-user-id");
    const key = getExamClientKey(request, userId);
    const { meta } = await checkAndConsumeExamQuota(key, false);
    return NextResponse.json({ success: true, rateLimit: meta });
  } catch {
    const now = Date.now();
    return NextResponse.json({ success: true, rateLimit: buildExamRateMeta(0, now, now) });
  }
}

export async function POST(request: NextRequest) {
  try {
    let userIdFromBody: string | undefined;
    try {
      const cloned = request.clone();
      const bodyPeek = await cloned.json();
      if (typeof bodyPeek?.userId === "string") {
        userIdFromBody = bodyPeek.userId;
      }
    } catch {}

    const userId = request.headers.get("x-user-id") || userIdFromBody;
    const key = getExamClientKey(request, userId);
    const quota = await checkAndConsumeExamQuota(key, true);

    if (!quota.allowed) {
      const hrs = Math.floor(quota.meta.resetInSeconds / 3600);
      const mins = Math.ceil((quota.meta.resetInSeconds % 3600) / 60);
      return NextResponse.json(
        {
          error: `Daily analysis limit reached (${EXAM_LIMIT_MAX} runs per 10 hours). Your access refreshes automatically in ${hrs}h ${mins}m.`,
          rateLimited: true,
          rateLimit: quota.meta,
        },
        { status: 429 }
      );
    }

    const res = await handleFastApiExamAnalysis(request);
    try {
      const data = await res.json();
      return NextResponse.json(
        { ...data, rateLimit: quota.meta },
        { status: res.status, headers: res.headers }
      );
    } catch {
      return res;
    }
  } catch (err: any) {
    console.error("[ANALYZE-PAPER] Route boundary exception:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to analyze examination pattern." },
      { status: 500 }
    );
  }
}
