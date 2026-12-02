import { NextRequest, NextResponse } from "next/server";
import { spawn } from "child_process";
import fs from "fs/promises";
import { existsSync, createReadStream } from "fs";
import path from "path";
import crypto from "crypto";
import { verifyAdminRequest } from "@/lib/security";

export const dynamic = "force-dynamic";

const MANIM_SERVICE_URL = process.env.MANIM_SERVICE_URL || "http://127.0.0.1:8002";
const MANIM_DIR = path.join(process.cwd(), "server", "manim-service");
const OUTPUT_VIDEOS_DIR = path.join(MANIM_DIR, "generated_videos");
const WORK_JOBS_DIR = path.join(MANIM_DIR, "work_jobs");
const CLI_SCRIPT_PATH = path.join(MANIM_DIR, "cli_render.py");

function resolvePythonExecutable(): string {
  const winVenv = path.join(MANIM_DIR, ".venv", "Scripts", "python.exe");
  const unixVenv = path.join(MANIM_DIR, ".venv", "bin", "python");
  if (existsSync(winVenv)) return winVenv;
  if (existsSync(unixVenv)) return unixVenv;
  return "python";
}

function runPythonCli(payloadPath: string, timeoutMs = 180000): Promise<any> {
  return new Promise((resolve, reject) => {
    const pyExe = resolvePythonExecutable();
    const child = spawn(pyExe, [CLI_SCRIPT_PATH, payloadPath], {
      cwd: MANIM_DIR,
      windowsHide: true,
    });

    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("Manim video rendering timed out."));
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const lastLine = stdout.trim().split(/\r?\n/).filter(Boolean).pop() || "";
      try {
        const parsed = JSON.parse(lastLine);
        resolve(parsed);
      } catch {
        reject(new Error(stderr.slice(-500) || `Manim CLI exited with code ${code}`));
      }
    });
  });
}

async function tryMicroserviceHealth(): Promise<any | null> {
  try {
    const res = await fetch(`${MANIM_SERVICE_URL}/health`, {
      signal: AbortSignal.timeout(1500),
      cache: "no-store",
    });
    if (res.ok) return await res.json();
  } catch {
    // microservice offline; local CLI fallback available
  }
  return null;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const videoId = searchParams.get("videoId") || searchParams.get("file");

  if (videoId) {
    const safeName = path.basename(videoId);
    if (!/^[a-zA-Z0-9_-]+\.mp4$/.test(safeName)) {
      return NextResponse.json({ error: "Invalid video identifier" }, { status: 400 });
    }

    const filePath = path.join(OUTPUT_VIDEOS_DIR, safeName);
    if (existsSync(filePath)) {
      const stat = await fs.stat(filePath);
      const total = stat.size;
      const range = req.headers.get("range");

      if (range) {
        const match = range.match(/bytes=(\d+)-(\d*)/);
        if (match) {
          const start = parseInt(match[1], 10);
          const end = match[2] ? Math.min(total - 1, parseInt(match[2], 10)) : total - 1;
          if (start >= total || start > end) {
            return new NextResponse(null, {
              status: 416,
              headers: { "Content-Range": `bytes */${total}` },
            });
          }
          const chunkSize = end - start + 1;
          const stream = createReadStream(filePath, { start, end });
          return new NextResponse(stream as any, {
            status: 206,
            headers: {
              "Content-Range": `bytes ${start}-${end}/${total}`,
              "Accept-Ranges": "bytes",
              "Content-Length": String(chunkSize),
              "Content-Type": "video/mp4",
              "Cache-Control": "private, max-age=3600",
            },
          });
        }
      }

      const stream = createReadStream(filePath);
      return new NextResponse(stream as any, {
        status: 200,
        headers: {
          "Accept-Ranges": "bytes",
          "Content-Length": String(total),
          "Content-Type": "video/mp4",
          "Content-Disposition": `inline; filename="${safeName}"`,
          "Cache-Control": "private, max-age=3600",
        },
      });
    }

    // Fallback: proxy from standalone FastAPI microservice if hosted separately
    try {
      const remoteRes = await fetch(`${MANIM_SERVICE_URL}/video/${encodeURIComponent(safeName)}`, {
        signal: AbortSignal.timeout(10000),
      });
      if (remoteRes.ok && remoteRes.body) {
        return new NextResponse(remoteRes.body, {
          status: 200,
          headers: {
            "Content-Type": "video/mp4",
            "Content-Disposition": `inline; filename="${safeName}"`,
          },
        });
      }
    } catch {
      // ignore
    }

    return NextResponse.json({ error: "Generated video not found" }, { status: 404 });
  }

  // Health / Capabilities check
  const micro = await tryMicroserviceHealth();
  if (micro) {
    return NextResponse.json({
      available: true,
      mode: "microservice",
      ollamaAvailable: Boolean(micro.ollama?.available),
      lightweightModel: micro.ollama?.model || null,
      manimReady: Boolean(micro.ffmpegReady),
    });
  }

  if (existsSync(CLI_SCRIPT_PATH)) {
    await fs.mkdir(WORK_JOBS_DIR, { recursive: true });
    const probePath = path.join(WORK_JOBS_DIR, `health-${crypto.randomUUID().slice(0, 8)}.json`);
    try {
      await fs.writeFile(probePath, JSON.stringify({ action: "health" }), "utf-8");
      const res = await runPythonCli(probePath, 8000);
      return NextResponse.json({
        available: true,
        mode: "local-cli",
        ollamaAvailable: Boolean(res?.ollama?.available),
        lightweightModel: res?.ollama?.model || null,
        manimReady: true,
      });
    } catch {
      return NextResponse.json({
        available: existsSync(resolvePythonExecutable()),
        mode: "local-cli",
        ollamaAvailable: false,
        lightweightModel: null,
        manimReady: existsSync(CLI_SCRIPT_PATH),
      });
    } finally {
      await fs.unlink(probePath).catch(() => {});
    }
  }

  return NextResponse.json({
    available: false,
    mode: "unavailable",
    ollamaAvailable: false,
    lightweightModel: null,
    manimReady: false,
  });
}

export async function POST(req: NextRequest) {
  const adminCheck = verifyAdminRequest(req);
  if (!adminCheck.authorized) {
    return NextResponse.json(
      {
        success: false,
        locked: true,
        error: "PDF to Manim Video is currently locked (Admin only). Student access is pending availability.",
      },
      { status: 403 }
    );
  }

  let tempPdfPath = "";
  let tempJobPath = "";

  try {
    const contentType = req.headers.get("content-type") || "";
    let fileBlob: File | null = null;
    let pastedText = "";
    let title = "";
    let style = "concept-flow";
    let quality = "low";
    let mode = "full";
    let customCode = "";

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const uploaded = form.get("file");
      if (uploaded && typeof uploaded === "object" && "arrayBuffer" in uploaded) {
        fileBlob = uploaded as File;
      }
      pastedText = String(form.get("pastedText") || "");
      title = String(form.get("title") || "");
      style = String(form.get("style") || "concept-flow");
      quality = String(form.get("quality") || "low");
      mode = String(form.get("mode") || "full");
      customCode = String(form.get("customCode") || "");
    } else {
      const body = await req.json();
      pastedText = String(body.pastedText || "");
      title = String(body.title || "");
      style = String(body.style || "concept-flow");
      quality = String(body.quality || "low");
      mode = String(body.mode || "full");
      customCode = String(body.customCode || "");
    }

    // 1. Prefer standalone Python Manim microservice on port 8002 if running
    const microHealth = await tryMicroserviceHealth();
    if (microHealth) {
      const forward = new FormData();
      if (fileBlob) forward.append("file", fileBlob, fileBlob.name || "notes.pdf");
      forward.append("pastedText", pastedText);
      forward.append("title", title);
      forward.append("style", style);
      forward.append("quality", quality);
      forward.append("mode", mode);
      forward.append("customCode", customCode);

      const microRes = await fetch(`${MANIM_SERVICE_URL}/generate-video`, {
        method: "POST",
        body: forward,
        signal: AbortSignal.timeout(180000),
      });
      const microData = await microRes.json();
      if (!microRes.ok) {
        return NextResponse.json(
          { success: false, error: microData?.detail || microData?.error || "Manim service failed" },
          { status: microRes.status }
        );
      }
      return NextResponse.json({
        ...microData,
        videoUrl: microData.videoFilename
          ? `/api/ai/manim-video?videoId=${encodeURIComponent(microData.videoFilename)}`
          : undefined,
      });
    }

    // 2. Otherwise execute isolated Python CLI runner on demand inside server/manim-service
    if (!existsSync(CLI_SCRIPT_PATH)) {
      return NextResponse.json(
        {
          success: false,
          error: "Python Manim service environment is not available on this host.",
        },
        { status: 503 }
      );
    }

    await fs.mkdir(WORK_JOBS_DIR, { recursive: true });
    const runId = `job-${crypto.randomUUID().slice(0, 10)}`;

    if (fileBlob) {
      const ext = path.extname(fileBlob.name || ".pdf") || ".pdf";
      tempPdfPath = path.join(WORK_JOBS_DIR, `${runId}${ext}`);
      const buffer = Buffer.from(await fileBlob.arrayBuffer());
      await fs.writeFile(tempPdfPath, buffer);
    }

    tempJobPath = path.join(WORK_JOBS_DIR, `${runId}.json`);
    await fs.writeFile(
      tempJobPath,
      JSON.stringify({
        jobId: `manim-${runId}`,
        pdfPath: tempPdfPath,
        pastedText,
        title,
        style,
        quality,
        mode,
        customCode,
      }),
      "utf-8"
    );

    const cliResult = await runPythonCli(tempJobPath, 180000);
    if (!cliResult?.success) {
      return NextResponse.json(
        { success: false, error: cliResult?.error || "Manim generation failed" },
        { status: 400 }
      );
    }

    return NextResponse.json({
      ...cliResult,
      videoUrl: cliResult.videoFilename
        ? `/api/ai/manim-video?videoId=${encodeURIComponent(cliResult.videoFilename)}`
        : undefined,
    });
  } catch (err: any) {
    console.error("POST /api/ai/manim-video error:", err);
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to generate Manim animation" },
      { status: 500 }
    );
  } finally {
    if (tempPdfPath) await fs.unlink(tempPdfPath).catch(() => {});
    if (tempJobPath) await fs.unlink(tempJobPath).catch(() => {});
  }
}
