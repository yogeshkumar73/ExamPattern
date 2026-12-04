// server.js — Custom Next.js server with Socket.IO for real-time Battle Arena
const { createServer } = require('http');
const { parse } = require('url');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const next = require('next');
const { Server } = require('socket.io');
const { initArena3DService } = require('./server/arena-3d-service');

const dev = process.env.NODE_ENV !== 'production';
const hostname = process.env.HOST || "0.0.0.0";
const port = process.env.PORT || 3000;

const app = next({ dev, hostname, port, dir: __dirname });
const handle = app.getRequestHandler();

async function ensureFastApiVoiceService() {
  if (process.env.DISABLE_AUTO_FASTAPI === '1') return;
  const baseUrl = process.env.BATTLE_SERVICE_URL || 'http://127.0.0.1:8001';
  if (!baseUrl.includes('127.0.0.1') && !baseUrl.includes('localhost')) return;
  try {
    const res = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(700) });
    if (res.ok) {
      console.log('🎙️ FastAPI Voice & Battle HTTP/2 service already active on', baseUrl);
      return;
    }
  } catch {}

  const venvWin = path.join(__dirname, 'server', 'battle-service', '.venv', 'Scripts', 'python.exe');
  const venvUnix = path.join(__dirname, 'server', 'battle-service', '.venv', 'bin', 'python');
  const pyBin = fs.existsSync(venvWin) ? venvWin : fs.existsSync(venvUnix) ? venvUnix : 'python';
  const scriptPath = path.join(__dirname, 'server', 'battle-service', 'run_server.py');
  if (!fs.existsSync(scriptPath)) return;

  try {
    const child = spawn(pyBin, [scriptPath], {
      cwd: path.join(__dirname, 'server', 'battle-service'),
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout?.on('data', (d) => {
      const msg = d.toString().trim();
      if (msg && (msg.includes('Uvicorn running') || msg.includes('Battle Service ready'))) {
        console.log('[FastAPI Voice/Battle]', msg);
      }
    });
    child.on('error', (err) => {
      console.warn('[FastAPI Voice] Auto-start warning:', err?.message || err);
    });
    const stopChild = () => { try { child.kill(); } catch {} };
    process.once('exit', stopChild);
    process.once('SIGINT', () => { stopChild(); process.exit(0); });
    process.once('SIGTERM', () => { stopChild(); process.exit(0); });
    console.log('🎙️ Launching FastAPI Voice & Battle HTTP/2 service on :8001...');
  } catch (err) {
    console.warn('[FastAPI Voice] Could not spawn Python service:', err?.message || err);
  }
}

// In-memory battle rooms and matchmaking queues
const matchmakingQueues = {}; // { mode_difficulty: [{ socketId, userId, name, avatar }] }
const battleRooms = {};       // { roomId: { players, scores, status, questions, currentQ } }
const chatRooms = {};         // { roomId: [{ socketId, userId, name }] }

app.prepare().then(() => {
  ensureFastApiVoiceService().catch(() => {});

  const httpServer = createServer((req, res) => {
    const parsedUrl = parse(req.url, true);
    handle(req, res, parsedUrl);
  });

 const io = new Server(httpServer, {
  cors: {
    origin: process.env.CLIENT_URL || "http://localhost:3000",
    methods: ["GET", "POST"],
    credentials: true,
  },
  path: "/socket.io",
});

  // Expose io globally for API routes
  global.io = io;

  // Initialize isolated 3D Multiplayer Battle Arena namespace (/arena-3d)
  initArena3DService(io);

  // Nightly 1:00 AM automatic restore & chat purge (12h TTL)
  let lastPurgeDate = '';
  setInterval(() => {
    const now = new Date();
    const currentDateStr = now.toISOString().slice(0, 10);
    if (now.getHours() === 1 && now.getMinutes() === 0 && lastPurgeDate !== currentDateStr) {
      lastPurgeDate = currentDateStr;
      console.log(`[Chat] Nightly 1:00 AM auto-restore triggered: ${currentDateStr}`);
      io.emit('chat-nightly-restored', { timestamp: now.toISOString() });
    }
  }, 30000);

  io.on('connection', (socket) => {
    console.log(`[Arena] Client connected: ${socket.id}`);

    // ---- JOIN ARENA LOBBY ----
    socket.on('join-lobby', ({ userId, name, avatar }) => {
      socket.data.userId = userId;
      socket.data.name = name;
      socket.data.avatar = avatar;
      socket.join('arena-lobby');
      
      const onlineCount = io.sockets.adapter.rooms.get('arena-lobby')?.size || 0;
      io.to('arena-lobby').emit('lobby-update', { onlineCount });
      console.log(`[Lobby] ${name} joined. Online: ${onlineCount}`);
    });

    // ---- MATCHMAKING ----
    socket.on('find-match', ({ userId, name, avatar, mode, difficulty, battleType }) => {
      const queueKey = `${mode}_${difficulty}`;
      if (!matchmakingQueues[queueKey]) matchmakingQueues[queueKey] = [];
      
      // Remove if already in queue
      matchmakingQueues[queueKey] = matchmakingQueues[queueKey].filter(p => p.userId !== userId);
      
      const player = {
  socketId: socket.id,
  userId,
  name,
  avatar,
  mode,
 difficulty,
  battleType,
};
      matchmakingQueues[queueKey].push(player);
      socket.emit('matchmaking-status', { status: 'searching', queueSize: matchmakingQueues[queueKey].length });
      
      // Try to match
      if (matchmakingQueues[queueKey].length >= 2) {
        const p1 = matchmakingQueues[queueKey].shift();
        const p2 = matchmakingQueues[queueKey].shift();
        const roomId = `battle-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        
        battleRooms[roomId] = {
          players: [p1, p2],
          scores: { [p1.userId]: 0, [p2.userId]: 0 },
          correct: { [p1.userId]: 0, [p2.userId]: 0 },
          status: 'active',
          mode,
          difficulty,
          startTime: Date.now(),
          currentQuestion: 0,
          answers: {},
        };

        // Notify both players
        [p1, p2].forEach((p, i) => {
          const opponent = i === 0 ? p2 : p1;
          io.to(p.socketId).emit('match-found', {
            roomId,
            opponent: { userId: opponent.userId, name: opponent.name, avatar: opponent.avatar },
            mode,
            difficulty,
          });
          const s = io.sockets.sockets.get(p.socketId);
          if (s) s.join(roomId);
        });

        console.log(`[Battle] Room ${roomId} created: ${p1.name} vs ${p2.name}`);
      }
    });

    // ---- CANCEL MATCHMAKING ----
    socket.on('cancel-matchmaking', ({ userId }) => {
      Object.keys(matchmakingQueues).forEach(key => {
        matchmakingQueues[key] = matchmakingQueues[key].filter(p => p.userId !== userId);
      });
    });

    // ---- PVE BATTLE (vs AI — instant start) ----
    socket.on('start-pve', ({ userId, name, avatar, mode, difficulty }) => {
      const roomId = `pve-${Date.now()}-${socket.id.substr(0,6)}`;
      battleRooms[roomId] = {
        players: [{ socketId: socket.id, userId, name, avatar }],
        scores: { [userId]: 0, AI_BOT: 0 },
        correct: { [userId]: 0, AI_BOT: 0 },
        status: 'active',
        mode,
        difficulty,
        startTime: Date.now(),
        isPvE: true,
      };
      socket.join(roomId);
      socket.emit('pve-started', {
        roomId,
        opponent: { userId: 'AI_BOT', name: 'AI Overlord', avatar: '' },
        mode,
        difficulty,
      });
    });

    // ---- SUBMIT ANSWER ----
    socket.on('submit-answer', ({ roomId, userId, isCorrect, score, accuracy, questionIndex }) => {
      const room = battleRooms[roomId];
      if (!room) return;

      room.scores[userId] = (room.scores[userId] || 0) + (isCorrect ? score : 0);
      if (isCorrect) room.correct[userId] = (room.correct[userId] || 0) + 1;
      
      // Broadcast updated scores to room
      io.to(roomId).emit('score-update', {
        userId,
        score: room.scores[userId],
        correct: room.correct[userId],
        accuracy,
        questionIndex,
      });
    });

    // ---- BATTLE FINISHED ----
    socket.on('battle-complete', ({ roomId, userId, finalScore, accuracy, timeTaken }) => {
      const room = battleRooms[roomId];
      if (!room) return;
      
      if (!room.results) room.results = {};
      room.results[userId] = { finalScore, accuracy, timeTaken, finishedAt: Date.now() };
      
      const allDone = room.players.every(p => room.results[p.userId]);
      if (allDone || room.isPvE) {
        // Determine winner
        let winnerId = null;
        let maxScore = -1;
        Object.entries(room.scores).forEach(([uid, sc]) => {
          if (uid !== 'AI_BOT' && sc > maxScore) {
            maxScore = sc;
            winnerId = uid;
          }
        });
        
        io.to(roomId).emit('battle-ended', {
          winnerId,
          scores: room.scores,
          results: room.results,
        });
        
        // Cleanup after 30s
        setTimeout(() => { delete battleRooms[roomId]; }, 30000);
      }
    });

    // ---- ARENA CHAT ----
    socket.on('join-chat-room', ({ roomId, userId, name }) => {
      socket.join(`chat-${roomId}`);
      if (!chatRooms[roomId]) chatRooms[roomId] = [];
      chatRooms[roomId] = chatRooms[roomId].filter(u => u.userId !== userId);
      chatRooms[roomId].push({ socketId: socket.id, userId, name });
    });

    socket.on('send-message', ({ roomId, userId, name, avatar, message, type }) => {
      const msg = {
        id: Date.now().toString(),
        senderId: userId,
        senderName: name,
        senderAvatar: avatar,
        message,
        type,
        roomId,
        timestamp: new Date().toISOString(),
      };
      io.to(`chat-${roomId}`).emit('new-message', msg);

      // Secure real-time notification to all connected users
      io.emit('chat-notification', {
        id: msg.id,
        roomId,
        senderId: userId,
        senderName: name,
        senderAvatar: avatar,
        message: typeof message === 'string' ? message.slice(0, 100) : '',
        timestamp: msg.timestamp,
      });
    });

    socket.on('leave-chat-room', ({ roomId, userId }) => {
      socket.leave(`chat-${roomId}`);
      if (chatRooms[roomId]) {
        chatRooms[roomId] = chatRooms[roomId].filter(u => u.userId !== userId);
      }
    });

    // -----------------------
    // DISCONNECT
    // -----------------------
    socket.on("disconnect", () => {
      console.log(
        `[Arena] Client disconnected: ${socket.id} (${socket.data.name || "Unknown"})`
      );

      // Remove from matchmaking
      Object.keys(matchmakingQueues).forEach((key) => {
        matchmakingQueues[key] = matchmakingQueues[key].filter(
          (p) => p.socketId !== socket.id
        );
      });

      // Update lobby count
      setTimeout(() => {
        const onlineCount =
          io.sockets.adapter.rooms.get("arena-lobby")?.size || 0;

        io.to("arena-lobby").emit("lobby-update", {
          onlineCount,
        });
      }, 500);
    });

  });

  httpServer.listen(port, () => {
    console.log(`\n🚀 Smart Lab Battle Arena server ready on http://${hostname}:${port}`);
    console.log(`⚡ Socket.IO real-time engine active\n`);
  });
});
