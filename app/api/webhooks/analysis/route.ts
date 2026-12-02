import { type NextRequest, NextResponse } from "next/server";

// In-memory ring buffer of recent webhook events for fast retrieval and telemetry
interface WebhookEvent {
  id: string;
  type: string;
  topicCount?: number;
  progressPercent?: number;
  message?: string;
  executionTimeMs?: number;
  timestamp: string;
}

const recentEvents: WebhookEvent[] = [];

export async function POST(req: NextRequest) {
  try {
    const payload = await req.json().catch(() => ({}));
    const eventType = payload?.event || payload?.type || "analysis.progress";

    const eventRecord: WebhookEvent = {
      id: `ev_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      type: String(eventType),
      topicCount: payload?.topicsCount || payload?.topicCount,
      progressPercent: payload?.progressPercent ?? 100,
      message: String(payload?.message || "Exam pattern analyzed via fast protocol"),
      executionTimeMs: payload?.executionTimeMs,
      timestamp: new Date().toISOString()
    };

    recentEvents.unshift(eventRecord);
    if (recentEvents.length > 50) {
      recentEvents.pop();
    }

    // Broadcast through socket.io if available (non-blocking)
    try {
      const io = (global as any).io;
      if (io && typeof io.emit === "function") {
        io.emit("analysis_webhook_event", eventRecord);
      }
    } catch (e) {
      console.warn("[WEBHOOK] Socket broadcast error:", e);
    }

    return NextResponse.json(
      {
        received: true,
        eventId: eventRecord.id,
        protocol: "HTTP2_WEBHOOK",
        status: "acknowledged"
      },
      {
        headers: {
          "X-Protocol": "HTTP/2",
          "X-Webhook-Delivery": "instant"
        }
      }
    );
  } catch (err: any) {
    console.error("[WEBHOOK] POST exception:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to process analysis webhook." },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const streamMode = searchParams.get("stream") === "true";

    if (streamMode) {
      const responseStream = new TransformStream();
      const writer = responseStream.writable.getWriter();
      const encoder = new TextEncoder();
      let closed = false;

      const safeClose = () => {
        if (closed) return;
        closed = true;
        clearTimeout(closeTimer);
        writer.close().catch(() => {});
      };

      const closeTimer = setTimeout(safeClose, 15000);
      req.signal?.addEventListener("abort", safeClose, { once: true });

      try {
        await writer.write(
          encoder.encode(`event: handshake\ndata: ${JSON.stringify({ status: "connected", protocol: "HTTP/2_SSE" })}\n\n`)
        );
        if (recentEvents.length > 0) {
          await writer.write(
            encoder.encode(`event: update\ndata: ${JSON.stringify(recentEvents[0])}\n\n`)
          );
        }
      } catch (writeErr) {
        console.warn("[WEBHOOK] SSE initial write warning:", writeErr);
        safeClose();
      }

      return new Response(responseStream.readable, {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache, no-transform",
          "Connection": "keep-alive",
          "X-Protocol": "HTTP/2"
        }
      });
    }

    return NextResponse.json({
      status: "active",
      protocol: "HTTP/2",
      totalEvents: recentEvents.length,
      recentEvents: recentEvents.slice(0, 10)
    });
  } catch (err: any) {
    console.error("[WEBHOOK] GET exception:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to retrieve analysis webhook telemetry." },
      { status: 500 }
    );
  }
}
