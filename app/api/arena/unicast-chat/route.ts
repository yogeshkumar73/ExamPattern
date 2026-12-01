import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import UnicastMessage from '@/models/UnicastMessage';
import type { UnicastChatMessage } from '@/lib/types/social';

// In-memory fallback store when MongoDB is offline
const memoryUnicastMessages: UnicastChatMessage[] = [];

const NO_STORE_HEADERS = {
  'Cache-Control': 'private, no-store, no-cache, must-revalidate',
};

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const userId = searchParams.get('userId');
    const friendId = searchParams.get('friendId');
    const since = searchParams.get('since');
    const afterId = searchParams.get('afterId');
    const minimal = searchParams.get('minimal') === '1';

    if (!userId || !friendId) {
      return NextResponse.json({ error: 'userId and friendId are required' }, { status: 400 });
    }

    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const parsedSince = since ? new Date(since) : null;
    const hasValidSince = Boolean(parsedSince && !isNaN(parsedSince.getTime()));

    try {
      await dbConnect();

      // Actively purge expired messages only on initial load (not every delta poll) to save DB work
      if (!hasValidSince) {
        UnicastMessage.deleteMany({ createdAt: { $lt: oneDayAgo } }).catch(() => {});
      }

      const lowerBound = hasValidSince && parsedSince!.getTime() > oneDayAgo.getTime()
        ? parsedSince!
        : oneDayAgo;

      const query: Record<string, any> = {
        $or: [
          { senderId: userId, recipientId: friendId },
          { senderId: friendId, recipientId: userId },
        ],
        createdAt: hasValidSince ? { $gt: lowerBound } : { $gte: oneDayAgo },
      };

      const baseQuery = UnicastMessage.find(query);
      if (minimal) {
        baseQuery.select('senderId recipientId senderName recipientName message isRead createdAt');
      }
      const docs = await baseQuery
        .sort({ createdAt: 1 })
        .limit(100)
        .lean();

      const messages: UnicastChatMessage[] = docs
        .filter((m: any) => !afterId || String(m._id) !== afterId)
        .map((m: any) => ({
          id: m._id ? m._id.toString() : String(m.id || Date.now()),
          senderId: m.senderId,
          recipientId: m.recipientId,
          senderName: m.senderName,
          ...(minimal ? {} : { senderAvatar: m.senderAvatar || '' }),
          recipientName: m.recipientName,
          message: m.message,
          isRead: Boolean(m.isRead),
          timestamp: m.createdAt instanceof Date ? m.createdAt.toISOString() : (m.createdAt || new Date().toISOString()),
        }));

      return NextResponse.json(
        {
          success: true,
          messages,
          ...(hasValidSince ? { incremental: true } : {}),
        },
        { headers: NO_STORE_HEADERS }
      );
    } catch (dbErr) {
      console.warn("MongoDB unavailable for unicast chat, using in-memory store:", dbErr);

      const minTime = hasValidSince
        ? Math.max(parsedSince!.getTime(), oneDayAgo.getTime())
        : oneDayAgo.getTime();

      const filtered = memoryUnicastMessages.filter((m: UnicastChatMessage) => {
        const isPair =
          (m.senderId === userId && m.recipientId === friendId) ||
          (m.senderId === friendId && m.recipientId === userId);
        const msgTime = new Date(m.timestamp).getTime();
        const isAfterSince = hasValidSince ? msgTime > minTime : msgTime >= minTime;
        const notSameId = !afterId || m.id !== afterId;
        return isPair && isAfterSince && notSameId;
      });

      return NextResponse.json(
        {
          success: true,
          messages: filtered,
          ...(hasValidSince ? { incremental: true } : {}),
        },
        { headers: NO_STORE_HEADERS }
      );
    }
  } catch (err: any) {
    console.error("GET /api/arena/unicast-chat error:", err);
    return NextResponse.json({ success: false, messages: [], error: err.message }, { status: 200 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { senderId, recipientId, senderName, senderAvatar, recipientName, message } = body;

    const trimmed = typeof message === 'string' ? message.trim() : '';

    if (!senderId || !recipientId || !trimmed) {
      return NextResponse.json({ error: 'senderId, recipientId, and message are required' }, { status: 400 });
    }

    // Sanitize message: strip null bytes and script injection tags
    const cleanMessage = trimmed
      .replace(/\0/g, '')
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
      .replace(/javascript:/gi, '')
      .slice(0, 1000);
    const now = new Date();

    try {
      await dbConnect();

      const doc = await UnicastMessage.create({
        senderId: String(senderId),
        recipientId: String(recipientId),
        senderName: String(senderName || 'Student').slice(0, 60),
        senderAvatar: String(senderAvatar || ''),
        recipientName: String(recipientName || 'Friend').slice(0, 60),
        message: cleanMessage,
        createdAt: now,
      });

      const formatted: UnicastChatMessage = {
        id: doc._id.toString(),
        senderId: doc.senderId,
        recipientId: doc.recipientId,
        senderName: doc.senderName,
        senderAvatar: doc.senderAvatar,
        recipientName: doc.recipientName,
        message: doc.message,
        isRead: false,
        timestamp: doc.createdAt.toISOString(),
      };

      // Unicast Delivery via Socket.io (strictly targeted to the recipient and sender rooms)
      const io = (global as any).io;
      if (io) {
        try {
          io.to(`unicast-${recipientId}`).emit('unicast-message', formatted);
          io.to(`unicast-${senderId}`).emit('unicast-message', formatted);
        } catch (_) {}
      }

      return NextResponse.json({ success: true, message: formatted });
    } catch (dbErr) {
      console.warn("MongoDB unavailable for unicast POST, saving in-memory:", dbErr);

      const formatted: UnicastChatMessage = {
        id: `unicast-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        senderId: String(senderId),
        recipientId: String(recipientId),
        senderName: String(senderName || 'Student'),
        senderAvatar: String(senderAvatar || ''),
        recipientName: String(recipientName || 'Friend'),
        message: cleanMessage,
        isRead: false,
        timestamp: now.toISOString(),
      };
      memoryUnicastMessages.push(formatted);

      return NextResponse.json({ success: true, message: formatted });
    }
  } catch (err: any) {
    console.error("POST /api/arena/unicast-chat error:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const userId = searchParams.get('userId');
    const friendId = searchParams.get('friendId');

    if (!userId || !friendId) {
      return NextResponse.json({ error: 'userId and friendId required' }, { status: 400 });
    }

    try {
      await dbConnect();
      await UnicastMessage.deleteMany({
        $or: [
          { senderId: userId, recipientId: friendId },
          { senderId: friendId, recipientId: userId },
        ],
      });
    } catch {
      const idxs: number[] = [];
      memoryUnicastMessages.forEach((m, idx) => {
        if (
          (m.senderId === userId && m.recipientId === friendId) ||
          (m.senderId === friendId && m.recipientId === userId)
        ) {
          idxs.push(idx);
        }
      });
      idxs.reverse().forEach((i) => memoryUnicastMessages.splice(i, 1));
    }

    return NextResponse.json({ success: true, message: 'Unicast chat cleared' });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
