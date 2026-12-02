import { NextRequest, NextResponse } from "next/server";
import { spawn } from "child_process";
import fs from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import crypto from "crypto";
import { verifyAdminRequest } from "@/lib/security";

export const dynamic = "force-dynamic";

const BRAVE_ML_SERVICE_URL = process.env.BRAVE_ML_SERVICE_URL || "http://127.0.0.1:8003";
const BRAVE_SERVICE_DIR = path.join(process.cwd(), "server", "brave-ml-service");
const WORK_JOBS_DIR = path.join(BRAVE_SERVICE_DIR, "work_jobs");
const CLI_SCRIPT_PATH = path.join(BRAVE_SERVICE_DIR, "cli_analyze.py");

// Isolated per-user in-memory rate limiting (25 searches per minute per user)
const userRateMap = new Map<string, { count: number; resetAt: number }>();

function checkUserSearchQuota(userKey: string): boolean {
  const now = Date.now();
  const entry = userRateMap.get(userKey);
  if (!entry || now > entry.resetAt) {
    userRateMap.set(userKey, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 25) return false;
  entry.count += 1;
  return true;
}

function isValidScopedUser(userId?: string | null): boolean {
  if (!userId || typeof userId !== "string") return false;
  const clean = userId.trim().toLowerCase();
  return Boolean(clean && clean !== "guest" && clean !== "anonymous" && clean.length >= 3);
}

function runPythonMlCli(payloadPath: string, timeoutMs = 45_000): Promise<any> {
  return new Promise((resolve, reject) => {
    const pyExe = existsSync(path.join(BRAVE_SERVICE_DIR, ".venv", "Scripts", "python.exe"))
      ? path.join(BRAVE_SERVICE_DIR, ".venv", "Scripts", "python.exe")
      : "python";

    const child = spawn(pyExe, [CLI_SCRIPT_PATH, payloadPath], {
      cwd: BRAVE_SERVICE_DIR,
      windowsHide: true,
    });

    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("Python ML pattern analysis timed out."));
    }, timeoutMs);

    child.stdout.on("data", (d) => {
      stdout += d.toString();
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const lastLine = stdout.trim().split(/\r?\n/).filter(Boolean).pop() || "";
      try {
        resolve(JSON.parse(lastLine));
      } catch {
        reject(new Error(stderr.slice(-400) || `Python ML exited with code ${code}`));
      }
    });
  });
}

async function tryContainerHealth(): Promise<any | null> {
  try {
    const res = await fetch(`${BRAVE_ML_SERVICE_URL}/health`, {
      signal: AbortSignal.timeout(1200),
      cache: "no-store",
    });
    if (res.ok) return await res.json();
  } catch {
    // fallback to on-demand python CLI
  }
  return null;
}

export async function GET() {
  const containerHealth = await tryContainerHealth();
  if (containerHealth) {
    return NextResponse.json({
      available: true,
      braveApiKeyConfigured: Boolean(containerHealth.braveApiKeyConfigured || process.env.BRAVE_SEARCH_API_KEY),
      mode: "container-microservice",
      mlEngine: containerHealth.mlEngine || "scikit-learn:Tfidf+KMeans+Cosine",
    });
  }

  return NextResponse.json({
    available: existsSync(CLI_SCRIPT_PATH),
    braveApiKeyConfigured: Boolean(process.env.BRAVE_SEARCH_API_KEY),
    mode: existsSync(CLI_SCRIPT_PATH) ? "local-python-ml" : "cloud-fallback",
    mlEngine: "scikit-learn:Tfidf+KMeans+Cosine",
  });
}

export async function POST(req: NextRequest) {
  const adminCheck = verifyAdminRequest(req);
  if (!adminCheck.authorized) {
    return NextResponse.json(
      {
        success: false,
        locked: true,
        error: "Brave ML Pattern Search is currently locked (Admin only). Student access is pending availability.",
      },
      { status: 403 }
    );
  }

  let tempJobPath = "";
  try {
    const body = await req.json();
    const userId = String(body.userId || "").trim();
    const query = String(body.query || "").trim();
    const count = Math.max(3, Math.min(20, Number(body.count) || 12));
    const freshness = String(body.freshness || "");
    const focusPattern = String(body.focusPattern || "").slice(0, 120);

    // Multi-user security enforcement
    if (!isValidScopedUser(userId)) {
      return NextResponse.json(
        { success: false, error: "Authenticated student session is required for isolated multi-user search." },
        { status: 401 }
      );
    }

    if (query.length < 2 || query.length > 240) {
      return NextResponse.json(
        { success: false, error: "Query must be between 2 and 240 characters." },
        { status: 400 }
      );
    }

    if (!checkUserSearchQuota(userId)) {
      return NextResponse.json(
        { success: false, error: "Rate limit exceeded for your session. Please wait a few seconds." },
        { status: 429 }
      );
    }

    // Optional per-request BYOK header (kept strictly in memory, never logged or saved)
    const callerBraveKey = req.headers.get("x-brave-api-key")?.trim() || "";
    const effectiveApiKey = callerBraveKey || process.env.BRAVE_SEARCH_API_KEY || "";

    // 1. Try isolated container microservice on port 8003 if running
    const containerHealth = await tryContainerHealth();
    if (containerHealth) {
      const containerRes = await fetch(`${BRAVE_ML_SERVICE_URL}/search-analyze`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(effectiveApiKey ? { "x-brave-key": effectiveApiKey } : {}),
        },
        body: JSON.stringify({
          query,
          count,
          freshness,
          focusPattern,
          userId,
        }),
        signal: AbortSignal.timeout(25_000),
      });
      const containerData = await containerRes.json();
      if (!containerRes.ok) {
        return NextResponse.json(
          { success: false, error: containerData?.detail || "Brave ML container request failed." },
          { status: containerRes.status }
        );
      }
      return NextResponse.json({
        ...containerData,
        fromBrowserCache: false,
      });
    }

    // 2. Otherwise invoke isolated Python ML CLI script cleanly
    if (existsSync(CLI_SCRIPT_PATH)) {
      await fs.mkdir(WORK_JOBS_DIR, { recursive: true });
      const runId = crypto.randomUUID().slice(0, 10);
      tempJobPath = path.join(WORK_JOBS_DIR, `job-${runId}.json`);
      await fs.writeFile(
        tempJobPath,
        JSON.stringify({
          query,
          count,
          freshness,
          focusPattern,
          apiKey: effectiveApiKey,
        }),
        "utf-8"
      );

      const cliData = await runPythonMlCli(tempJobPath, 35_000);
      if (!cliData?.success) {
        return NextResponse.json(
          { success: false, error: cliData?.error || "Python ML search analysis failed." },
          { status: 400 }
        );
      }
      return NextResponse.json({
        ...cliData,
        fromBrowserCache: false,
      });
    }

    return NextResponse.json(
      { success: false, error: "Brave ML Python service is not available on this host." },
      { status: 503 }
    );
  } catch (err: any) {
    console.error("POST /api/ai/brave-search error:", err);
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to execute Brave ML pattern search." },
      { status: 500 }
    );
  } finally {
    if (tempJobPath) await fs.unlink(tempJobPath).catch(() => {});
  }
}
