import { type NextRequest, NextResponse } from "next/server";
import {
  analyzeExamPatternWithTransformer,
  type ExamPaperInput,
  type ExamPatternResult
} from "@/lib/services/examPatternTransformer";

const BATTLE_SERVICE_URL = process.env.BATTLE_SERVICE_URL || "http://127.0.0.1:8001";
const PYTHON_CIRCUIT_COOLDOWN_MS = 90 * 1000;
const MAX_SYLLABUS_CHARS = 180_000;
const MAX_PAPER_CHARS = 120_000;
const MAX_PAPERS = 15;

let pythonCooldownUntil = 0;

interface NormalizedExamRequest {
  syllabusText: string;
  sampleText: string;
  papers: ExamPaperInput[];
  webhookUrl: string;
  difficulty: string;
  questionCount: number;
  paperFormat: string;
  targetYear: number;
  outputTypes: string[];
  requirements: string;
  hybridMode: boolean;
}

function sanitizePapers(rawPapers: any[]): ExamPaperInput[] {
  if (!Array.isArray(rawPapers)) return [];
  return rawPapers
    .slice(0, MAX_PAPERS)
    .map((p, idx) => ({
      id: String(p?.id || `paper_${idx + 1}`),
      name: String(p?.name || p?.paperName || `Historical Paper ${idx + 1}`).slice(0, 140),
      academicYear: Number.isFinite(Number(p?.academicYear)) ? Number(p.academicYear) : 2025,
      text: String(p?.text || "").slice(0, MAX_PAPER_CHARS).trim()
    }))
    .filter((p) => p.text.length > 0);
}

async function parseExamRequestPayload(req: NextRequest): Promise<NormalizedExamRequest> {
  let jsonBody: any;
  try {
    jsonBody = await req.json();
  } catch {
    throw new Error("Malformed JSON payload in exam analysis request.");
  }

  const opts = jsonBody?.options || {};
  const rawOutputTypes = opts.outputTypes || jsonBody?.outputTypes || opts.formats || jsonBody?.formats;
  const outputTypes = Array.isArray(rawOutputTypes) && rawOutputTypes.length > 0
    ? rawOutputTypes.map((v: any) => String(v).toLowerCase()).filter((v: string) => v === "mcq" || v === "written")
    : ["mcq", "written"];

  return {
    syllabusText: String(jsonBody?.text || jsonBody?.syllabusText || "").slice(0, MAX_SYLLABUS_CHARS),
    sampleText: String(jsonBody?.sampleText || jsonBody?.samplePaperText || "").slice(0, MAX_PAPER_CHARS),
    papers: sanitizePapers(jsonBody?.papers || []),
    webhookUrl: String(jsonBody?.webhookUrl || "").trim(),
    difficulty: String(opts.difficulty || jsonBody?.difficulty || "Standard"),
    questionCount: Math.min(20, Math.max(1, Number(opts.questionCount ?? jsonBody?.questionCount) || 6)),
    paperFormat: String(opts.paperFormat || jsonBody?.paperFormat || "Academic Standard"),
    targetYear: Number.isFinite(Number(opts.targetYear ?? jsonBody?.targetYear))
      ? Number(opts.targetYear ?? jsonBody?.targetYear)
      : 2026,
    outputTypes: outputTypes.length > 0 ? outputTypes : ["mcq", "written"],
    requirements: String(opts.requirements || jsonBody?.requirements || "").slice(0, 1000),
    hybridMode: (opts.hybridMode ?? jsonBody?.hybridMode) !== false
  };
}

async function tryPythonFastApiEngine(parsed: NormalizedExamRequest): Promise<any | null> {
  if (Date.now() < pythonCooldownUntil) {
    return null;
  }

  try {
    const pyResponse = await fetch(`${BATTLE_SERVICE_URL}/api/v1/analysis/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        syllabusText: parsed.syllabusText,
        papers: parsed.papers.length > 0
          ? parsed.papers.map((p) => ({ paperName: p.name, academicYear: p.academicYear, text: p.text }))
          : (parsed.sampleText ? [{ paperName: "Historical Paper 1", academicYear: 2025, text: parsed.sampleText }] : []),
        samplePaperText: parsed.sampleText || "",
        targetYear: parsed.targetYear,
        questionCount: parsed.questionCount,
        difficulty: parsed.difficulty,
        paperFormat: parsed.paperFormat,
        formats: parsed.outputTypes,
        requirements: parsed.requirements || "",
        hybridMode: parsed.hybridMode,
        ownerId: "student-active"
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(4500)
    });

    if (!pyResponse.ok) {
      pythonCooldownUntil = Date.now() + PYTHON_CIRCUIT_COOLDOWN_MS;
      return null;
    }
    const pyData = await pyResponse.json().catch(() => null);
    if (pyData?.success && Array.isArray(pyData.topics) && pyData.topics.length > 0) {
      pythonCooldownUntil = 0;
      return pyData;
    }
    return null;
  } catch {
    pythonCooldownUntil = Date.now() + PYTHON_CIRCUIT_COOLDOWN_MS;
    return null;
  }
}

function emitSocketTelemetry(eventName: string, payload: Record<string, any>) {
  try {
    const io = (global as any).io;
    if (io && typeof io.emit === "function") {
      io.emit(eventName, {
        ...payload,
        timestamp: new Date().toISOString()
      });
    }
  } catch (err) {
    console.warn("[EXAM-CONTROLLER] Socket telemetry warning:", (err as Error)?.message || err);
  }
}

function dispatchWebhookNotification(origin: string, webhookUrl: string, payload: Record<string, any>) {
  if (!webhookUrl) return;
  try {
    const resolved = webhookUrl.startsWith("http://") || webhookUrl.startsWith("https://")
      ? webhookUrl
      : `${origin}${webhookUrl.startsWith("/") ? "" : "/"}${webhookUrl}`;

    fetch(resolved, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "AuraStudy-ExamAnalyzer-Webhook/1.0",
        "X-Protocol": "FastAPI-HTTP2-Webhook"
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(3000)
    }).catch((err) => {
      console.warn("[EXAM-CONTROLLER] Non-blocking webhook warning:", (err as Error)?.message || err);
    });
  } catch (err) {
    console.warn("[EXAM-CONTROLLER] Webhook dispatch warning:", (err as Error)?.message || err);
  }
}

async function runSafeTransformerPipeline(parsed: NormalizedExamRequest): Promise<ExamPatternResult> {
  try {
    return await analyzeExamPatternWithTransformer({
      syllabusText: parsed.syllabusText,
      sampleText: parsed.sampleText,
      papers: parsed.papers,
      difficulty: parsed.difficulty,
      questionCount: parsed.questionCount,
      paperFormat: parsed.paperFormat,
      targetYear: parsed.targetYear,
      outputTypes: parsed.outputTypes,
      requirements: parsed.requirements,
      hybridMode: parsed.hybridMode
    });
  } catch (err) {
    console.error("[EXAM-CONTROLLER] Transformer pipeline recovered via safe statistical retry:", err);
    // Isolated deterministic retry with hybridMode disabled so service always succeeds
    return await analyzeExamPatternWithTransformer({
      syllabusText: parsed.syllabusText,
      sampleText: parsed.sampleText,
      papers: parsed.papers,
      difficulty: parsed.difficulty,
      questionCount: parsed.questionCount,
      paperFormat: parsed.paperFormat,
      targetYear: parsed.targetYear,
      outputTypes: parsed.outputTypes,
      requirements: parsed.requirements,
      hybridMode: false
    });
  }
}

/**
 * Controller for `/api/analyze-paper` (Python FastAPI engine with TF-IDF + Transformer fallback).
 */
export async function handleFastApiExamAnalysis(req: NextRequest): Promise<NextResponse> {
  const startTime = Date.now();

  try {
    let parsed: NormalizedExamRequest;
    try {
      parsed = await parseExamRequestPayload(req);
    } catch (parseErr: any) {
      return NextResponse.json(
        { error: parseErr?.message || "Invalid exam analysis request body." },
        { status: 400 }
      );
    }

    if (!parsed.syllabusText || !parsed.syllabusText.trim()) {
      return NextResponse.json(
        { error: "Official Syllabus text is required for pattern analysis." },
        { status: 400 }
      );
    }

    // 1. Primary high-throughput Python FastAPI Pattern Engine (circuit-breaker protected)
    const pyData = await tryPythonFastApiEngine(parsed);
    if (pyData) {
      const executionTimeMs = Date.now() - startTime;
      emitSocketTelemetry("analysis_webhook_event", {
        type: "analysis.completed",
        engine: "fastapi-pandas-numpy",
        topicsCount: pyData.topics.length,
        executionTimeMs
      });

      dispatchWebhookNotification(req.nextUrl.origin, parsed.webhookUrl, {
        event: "analysis.completed",
        engine: "fastapi-pandas-numpy",
        topicsCount: pyData.topics.length,
        predictedMcqs: pyData.predictedQuestions?.mcq?.length || 0,
        predictedWritten: pyData.predictedQuestions?.written?.length || 0,
        executionTimeMs
      });

      return NextResponse.json(
        {
          extractedText: parsed.syllabusText.substring(0, 500) + (parsed.syllabusText.length > 500 ? "..." : ""),
          topics: pyData.topics,
          patterns: pyData.patterns,
          predictedQuestions: pyData.predictedQuestions,
          report: pyData.report,
          engine: "fastapi-pandas-numpy",
          protocol: "FastAPI / HTTP/2",
          executionTimeMs
        },
        {
          headers: {
            "X-Protocol": "FastAPI-HTTP2",
            "X-Transmission-Latency-Ms": String(executionTimeMs),
            "X-Aura-Engine": "fastapi-pandas-numpy"
          }
        }
      );
    }

    // 2. Local TF-IDF Compressed Extractive + Transformer Synthesis fallback
    const analysis = await runSafeTransformerPipeline(parsed);
    const executionTimeMs = Date.now() - startTime;

    emitSocketTelemetry("analysis_webhook_event", {
      type: "analysis.completed",
      engine: analysis.engine,
      tokensSaved: analysis.tokenOptimization.tokensSaved,
      savingsPct: analysis.tokenOptimization.savingsPct,
      topicsCount: analysis.topics.length,
      executionTimeMs
    });

    dispatchWebhookNotification(req.nextUrl.origin, parsed.webhookUrl, {
      event: "analysis.completed",
      engine: analysis.engine,
      transformerModel: analysis.tokenOptimization.transformerModel,
      tokensSaved: analysis.tokenOptimization.tokensSaved,
      savingsPct: analysis.tokenOptimization.savingsPct,
      topicsCount: analysis.topics.length,
      predictedMcqs: analysis.predictedQuestions.mcq.length,
      predictedWritten: analysis.predictedQuestions.written.length,
      executionTimeMs
    });

    return NextResponse.json(
      {
        extractedText: parsed.syllabusText.substring(0, 500) + (parsed.syllabusText.length > 500 ? "..." : ""),
        topics: analysis.topics,
        patterns: analysis.patterns,
        predictedQuestions: analysis.predictedQuestions,
        report: analysis.report,
        tokenOptimization: analysis.tokenOptimization,
        engine: analysis.engine,
        protocol: "FastAPI Bridge + Transformer",
        executionTimeMs
      },
      {
        headers: {
          "X-Protocol": "FastAPI-Bridge-HTTP2",
          "X-Transmission-Latency-Ms": String(executionTimeMs),
          "X-Aura-Engine": analysis.engine,
          "X-Tokens-Saved-Pct": String(analysis.tokenOptimization.savingsPct)
        }
      }
    );
  } catch (err: any) {
    console.error("[ANALYZE-CONTROLLER] Unhandled exception isolated:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to analyze examination pattern." },
      { status: 500 }
    );
  }
}

export const handleRestExamAnalysis = handleFastApiExamAnalysis;
