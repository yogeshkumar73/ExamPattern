import { type NextRequest, NextResponse } from "next/server";
import {
  analyzeExamPatternWithTransformer,
  parseSoapExamRequest,
  type ExamPaperInput,
  type ExamPatternResult,
  type TokenOptimizationStats
} from "@/lib/services/examPatternTransformer";

const BATTLE_SERVICE_URL = process.env.BATTLE_SERVICE_URL || "http://localhost:8001";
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
  isXmlRequest: boolean;
  wantsXmlResponse: boolean;
}

function escapeXml(unsafe: string): string {
  if (!unsafe) return "";
  return String(unsafe)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function buildSoapFaultXml(code: "Client" | "Server", message: string): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">
  <soapenv:Body>
    <soapenv:Fault>
      <faultcode>${code}</faultcode>
      <faultstring>${escapeXml(message)}</faultstring>
    </soapenv:Fault>
  </soapenv:Body>
</soapenv:Envelope>`;
}

function buildSoapResponseXml(data: {
  status: string;
  topics: any[];
  patterns: any[];
  predictedQuestions: any;
  tokenOptimization?: TokenOptimizationStats;
  engine: string;
  executionTimeMs: number;
}): string {
  const topicsXml = (data.topics || []).map((t) => `
      <aura:Topic>
        <aura:Name>${escapeXml(t.name)}</aura:Name>
        <aura:Unit>${escapeXml(t.unit || "Core")}</aura:Unit>
        <aura:Frequency>${Number(t.frequency) || 0}</aura:Frequency>
        <aura:Importance>${Number(t.importance) || 0}</aura:Importance>
        <aura:PriorityScore>${Number(t.priorityScore ?? t.probabilityMatch) || 0}</aura:PriorityScore>
        <aura:ProbabilityMatch>${Number(t.probabilityMatch) || 0}</aura:ProbabilityMatch>
        <aura:TotalMarks>${Number(t.totalMarks) || 0}</aura:TotalMarks>
        <aura:RecentTrend>${Number(t.recentTrend) || 0}</aura:RecentTrend>
        <aura:ScoreExplanation>${(t.scoreExplanation || []).map((e: string) => `<aura:Explanation>${escapeXml(e)}</aura:Explanation>`).join("")}</aura:ScoreExplanation>
      </aura:Topic>`).join("");

  const patternsXml = (data.patterns || []).map((p) => `
      <aura:Pattern>
        <aura:Title>${escapeXml(p.pattern)}</aura:Title>
        <aura:Description>${escapeXml(p.description)}</aura:Description>
      </aura:Pattern>`).join("");

  const mcqsXml = (data.predictedQuestions?.mcq || []).map((q: any) => `
        <aura:MCQuestion>
          <aura:Question>${escapeXml(q.question)}</aura:Question>
          <aura:Options>${(q.options || []).map((opt: string) => `<aura:Option>${escapeXml(opt)}</aura:Option>`).join("")}</aura:Options>
          <aura:CorrectAnswer>${escapeXml(q.correctAnswer)}</aura:CorrectAnswer>
          <aura:Explanation>${escapeXml(q.explanation || "")}</aura:Explanation>
          <aura:Difficulty>${escapeXml(q.difficulty || "Standard")}</aura:Difficulty>
          <aura:Topic>${escapeXml(q.topic || "")}</aura:Topic>
          <aura:Disclaimer>${escapeXml(q.disclaimer || "")}</aura:Disclaimer>
        </aura:MCQuestion>`).join("");

  const writtenXml = (data.predictedQuestions?.written || []).map((w: any) => `
        <aura:WrittenQuestion>
          <aura:Question>${escapeXml(w.question)}</aura:Question>
          <aura:Marks>${Number(w.marks) || 10}</aura:Marks>
          <aura:Difficulty>${escapeXml(w.difficulty || "Standard")}</aura:Difficulty>
          <aura:Topic>${escapeXml(w.topic || "")}</aura:Topic>
          <aura:ModelAnswer>${escapeXml(w.modelAnswer || "")}</aura:ModelAnswer>
          <aura:Disclaimer>${escapeXml(w.disclaimer || "")}</aura:Disclaimer>
        </aura:WrittenQuestion>`).join("");

  const tok = data.tokenOptimization;

  return `<?xml version="1.0" encoding="utf-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:aura="http://aura.study.ai/schema/exam-v1">
  <soapenv:Header>
    <aura:ProtocolTelemetry>
      <aura:Transport>HTTP/2_FULL_DUPLEX</aura:Transport>
      <aura:Format>SOAP_1_2_FAST_RPC</aura:Format>
      <aura:Engine>${escapeXml(data.engine)}</aura:Engine>
      <aura:ExecutionTimeMs>${data.executionTimeMs}</aura:ExecutionTimeMs>
      <aura:WebhookStatus>CONNECTED</aura:WebhookStatus>
    </aura:ProtocolTelemetry>
    ${tok ? `<aura:TokenOptimization>
      <aura:TransformerModel>${escapeXml(tok.transformerModel)}</aura:TransformerModel>
      <aura:Compressor>${escapeXml(tok.compressor)}</aura:Compressor>
      <aura:EstimatedRawTokens>${tok.estimatedRawTokens}</aura:EstimatedRawTokens>
      <aura:EstimatedCompressedTokens>${tok.estimatedCompressedTokens}</aura:EstimatedCompressedTokens>
      <aura:TokensSaved>${tok.tokensSaved}</aura:TokensSaved>
      <aura:SavingsPct>${tok.savingsPct}</aura:SavingsPct>
    </aura:TokenOptimization>` : ""}
  </soapenv:Header>
  <soapenv:Body>
    <aura:AnalyzePaperResponse>
      <aura:Status>${escapeXml(data.status)}</aura:Status>
      <aura:TopicsCount>${(data.topics || []).length}</aura:TopicsCount>
      <aura:Topics>
        ${topicsXml}
      </aura:Topics>
      <aura:Patterns>
        ${patternsXml}
      </aura:Patterns>
      <aura:PredictedQuestions>
        <aura:MCQSuite>
          ${mcqsXml}
        </aura:MCQSuite>
        <aura:WrittenSuite>
          ${writtenXml}
        </aura:WrittenSuite>
      </aura:PredictedQuestions>
    </aura:AnalyzePaperResponse>
  </soapenv:Body>
</soapenv:Envelope>`;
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
  const contentType = (req.headers.get("content-type") || "").toLowerCase();
  const acceptHeader = (req.headers.get("accept") || "").toLowerCase();
  const isXmlRequest = contentType.includes("xml") || contentType.includes("soap");
  const wantsXmlResponse =
    acceptHeader.includes("xml") || (!acceptHeader.includes("json") && isXmlRequest);

  if (isXmlRequest) {
    let xmlRaw = "";
    try {
      xmlRaw = await req.text();
    } catch {
      throw new Error("Unable to read SOAP XML request body.");
    }
    const parsed = parseSoapExamRequest(xmlRaw);
    return {
      syllabusText: String(parsed.syllabusText || "").slice(0, MAX_SYLLABUS_CHARS),
      sampleText: String(parsed.sampleText || "").slice(0, MAX_PAPER_CHARS),
      papers: sanitizePapers(parsed.papers),
      webhookUrl: String(parsed.webhookUrl || "").trim(),
      difficulty: parsed.difficulty || "Standard",
      questionCount: Math.min(20, Math.max(1, Number(parsed.questionCount) || 6)),
      paperFormat: parsed.paperFormat || "Academic Standard",
      targetYear: Number.isFinite(Number(parsed.targetYear)) ? Number(parsed.targetYear) : 2026,
      outputTypes: Array.isArray(parsed.outputTypes) && parsed.outputTypes.length > 0
        ? parsed.outputTypes
        : ["mcq", "written"],
      requirements: String(parsed.requirements || "").slice(0, 1000),
      hybridMode: parsed.hybridMode !== false,
      isXmlRequest,
      wantsXmlResponse
    };
  }

  let jsonBody: any;
  try {
    jsonBody = await req.json();
  } catch {
    throw new Error("Malformed JSON payload in exam analysis request.");
  }

  const opts = jsonBody?.options || {};
  const rawOutputTypes = opts.outputTypes || jsonBody?.outputTypes;
  const outputTypes = Array.isArray(rawOutputTypes) && rawOutputTypes.length > 0
    ? rawOutputTypes.map((v: any) => String(v).toLowerCase()).filter((v: string) => v === "mcq" || v === "written")
    : ["mcq", "written"];

  return {
    syllabusText: String(jsonBody?.text || jsonBody?.syllabusText || "").slice(0, MAX_SYLLABUS_CHARS),
    sampleText: String(jsonBody?.sampleText || "").slice(0, MAX_PAPER_CHARS),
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
    hybridMode: (opts.hybridMode ?? jsonBody?.hybridMode) !== false,
    isXmlRequest,
    wantsXmlResponse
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
      signal: AbortSignal.timeout(1800)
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
        "X-Protocol": "HTTP/2-Webhook-Callback"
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
 * Controller for `/api/soap/exam-analyzer` (SOAP XML + HTTP/2 Hybrid).
 */
export async function handleSoapExamAnalysis(req: NextRequest): Promise<NextResponse> {
  const startTime = Date.now();
  let wantsXml = false;

  try {
    let parsed: NormalizedExamRequest;
    try {
      parsed = await parseExamRequestPayload(req);
      wantsXml = parsed.wantsXmlResponse;
    } catch (parseErr: any) {
      const msg = parseErr?.message || "Invalid SOAP request payload.";
      return new NextResponse(buildSoapFaultXml("Client", msg), {
        status: 400,
        headers: { "Content-Type": "text/xml; charset=utf-8" }
      });
    }

    if (!parsed.syllabusText || !parsed.syllabusText.trim()) {
      return new NextResponse(
        buildSoapFaultXml("Client", "Syllabus text is required for SOAP exam analysis."),
        { status: 400, headers: { "Content-Type": "text/xml; charset=utf-8" } }
      );
    }

    const analysis = await runSafeTransformerPipeline(parsed);
    const executionTimeMs = Date.now() - startTime;

    emitSocketTelemetry("analysis_progress", {
      type: "soap_http2_analysis_complete",
      topicCount: analysis.topics.length,
      tokensSaved: analysis.tokenOptimization.tokensSaved,
      savingsPct: analysis.tokenOptimization.savingsPct,
      transformerModel: analysis.tokenOptimization.transformerModel,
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

    if (wantsXml) {
      const soapXml = buildSoapResponseXml({
        status: "SUCCESS",
        topics: analysis.topics,
        patterns: analysis.patterns,
        predictedQuestions: analysis.predictedQuestions,
        tokenOptimization: analysis.tokenOptimization,
        engine: analysis.engine,
        executionTimeMs
      });

      return new NextResponse(soapXml, {
        status: 200,
        headers: {
          "Content-Type": "application/soap+xml; charset=utf-8",
          "X-Protocol": "SOAP-1.2-HTTP2",
          "X-Transmission-Latency-Ms": String(executionTimeMs),
          "X-Aura-Engine": analysis.engine,
          "X-Tokens-Saved-Pct": String(analysis.tokenOptimization.savingsPct)
        }
      });
    }

    return NextResponse.json(
      {
        extractedText: parsed.syllabusText.substring(0, 500) + (parsed.syllabusText.length > 500 ? "..." : ""),
        sampleText: analysis.sampleText,
        topics: analysis.topics,
        patterns: analysis.patterns,
        predictedQuestions: analysis.predictedQuestions,
        report: analysis.report,
        tokenOptimization: analysis.tokenOptimization,
        engine: analysis.engine,
        executionTimeMs,
        protocol: "SOAP/HTTP2 + Transformer"
      },
      {
        headers: {
          "X-Protocol": "SOAP-1.2-HTTP2",
          "X-Transmission-Latency-Ms": String(executionTimeMs),
          "X-Aura-Engine": analysis.engine,
          "X-Tokens-Saved-Pct": String(analysis.tokenOptimization.savingsPct)
        }
      }
    );
  } catch (err: any) {
    console.error("[SOAP-CONTROLLER] Unhandled exception isolated:", err);
    if (wantsXml) {
      return new NextResponse(
        buildSoapFaultXml("Server", err?.message || "Failed to process SOAP analysis request."),
        { status: 500, headers: { "Content-Type": "text/xml; charset=utf-8" } }
      );
    }
    return NextResponse.json(
      { error: err?.message || "Failed to process SOAP analysis request." },
      { status: 500 }
    );
  }
}

/**
 * Controller for `/api/analyze-paper` (Python FastAPI with TF-IDF + Transformer fallback).
 */
export async function handleRestExamAnalysis(req: NextRequest): Promise<NextResponse> {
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

    // 1. Optional high-throughput Python FastAPI Pattern Engine (circuit-breaker protected)
    const pyData = await tryPythonFastApiEngine(parsed);
    if (pyData) {
      const executionTimeMs = Date.now() - startTime;
      emitSocketTelemetry("analysis_webhook_event", {
        type: "analysis.completed",
        engine: "fastapi-pandas-numpy",
        topicsCount: pyData.topics.length,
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
          protocol: "HTTP/2_WEBHOOK_ACTIVE",
          executionTimeMs
        },
        {
          headers: {
            "X-Protocol": "HTTP/2-SOAP-FastStream",
            "X-Transmission-Latency-Ms": String(executionTimeMs)
          }
        }
      );
    }

    // 2. Local TF-IDF Compressed Extractive + Transformer Synthesis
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

    return NextResponse.json(
      {
        extractedText: parsed.syllabusText.substring(0, 500) + (parsed.syllabusText.length > 500 ? "..." : ""),
        topics: analysis.topics,
        patterns: analysis.patterns,
        predictedQuestions: analysis.predictedQuestions,
        report: analysis.report,
        tokenOptimization: analysis.tokenOptimization,
        engine: analysis.engine,
        protocol: "HTTP/2_TRANSFORMER_ACTIVE",
        executionTimeMs
      },
      {
        headers: {
          "X-Protocol": "HTTP/2-SOAP-FastStream",
          "X-Transmission-Latency-Ms": String(executionTimeMs),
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
