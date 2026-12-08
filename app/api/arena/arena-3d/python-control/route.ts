import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const BATTLE_SERVICE_URL = process.env.BATTLE_SERVICE_URL || "http://127.0.0.1:8001";

export async function GET() {
  try {
    const res = await fetch(`${BATTLE_SERVICE_URL}/api/v1/arena-3d/engine/status`, {
      signal: AbortSignal.timeout(1200),
      cache: "no-store",
    });
    if (!res.ok) {
      return NextResponse.json({ success: false, available: false }, { status: 200 });
    }
    const data = await res.json();
    const wsBase = BATTLE_SERVICE_URL.replace(/^http/i, "ws");
    return NextResponse.json({
      success: true,
      available: true,
      wsBase,
      ...data,
    });
  } catch {
    return NextResponse.json({ success: false, available: false }, { status: 200 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = body?.action;

    if (action === "create_solo") {
      const res = await fetch(`${BATTLE_SERVICE_URL}/api/v1/arena-3d/sessions/solo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: String(body.userId || "guest"),
          name: String(body.name || "Player"),
          characterId: String(body.characterId || "cyber-striker"),
          botCount: Number(body.botCount || 2),
          rules: body.rules || {},
        }),
        signal: AbortSignal.timeout(2000),
      });
      if (!res.ok) {
        return NextResponse.json({ success: false, available: false }, { status: 200 });
      }
      const data = await res.json();
      const wsBase = BATTLE_SERVICE_URL.replace(/^http/i, "ws");
      return NextResponse.json({ ...data, available: true, wsBase });
    }

    if (action === "input" && body?.roomId) {
      const res = await fetch(
        `${BATTLE_SERVICE_URL}/api/v1/arena-3d/sessions/${encodeURIComponent(String(body.roomId))}/input`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body.payload || {}),
          signal: AbortSignal.timeout(1000),
        }
      );
      if (!res.ok) {
        return NextResponse.json({ success: false }, { status: res.status });
      }
      return NextResponse.json(await res.json());
    }

    return NextResponse.json({ success: false, error: "Unsupported python-control action" }, { status: 400 });
  } catch {
    return NextResponse.json({ success: false, available: false }, { status: 200 });
  }
}
