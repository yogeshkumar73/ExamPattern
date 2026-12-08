"""
FastAPI 3D Multiplayer Battle Arena & Multicast Full-Duplex Voice Router.
Provides room management, host rule configuration, authoritative combat/team logic,
SSE multicast room streaming, and full-duplex voice WebRTC signaling.
"""

import asyncio
import json
import math
import random
import string
import time
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from services.arena_3d_engine import arena_3d_engine

router = APIRouter(prefix="/api/v1/arena-3d", tags=["3D Arena & Voice"])

SPAWN_POINTS = [
    {"x": 0.0, "z": -11.0, "rotY": 0.0},
    {"x": 0.0, "z": 11.0, "rotY": math.pi},
    {"x": -11.0, "z": 0.0, "rotY": math.pi / 2},
    {"x": 11.0, "z": 0.0, "rotY": -math.pi / 2},
    {"x": -8.0, "z": -8.0, "rotY": math.pi / 4},
    {"x": 8.0, "z": 8.0, "rotY": -3 * math.pi / 4},
]

ATTACKS = {
    "punch": {"damage": 5.0, "cooldownMs": 400, "range": 2.5, "coneCos": 0.15, "energyGain": 6.0, "energyCost": 0.0},
    "kick": {"damage": 10.0, "cooldownMs": 700, "range": 2.9, "coneCos": 0.25, "energyGain": 10.0, "energyCost": 0.0},
    "special": {"damage": 20.0, "cooldownMs": 2500, "range": 4.3, "coneCos": -1.0, "energyGain": 0.0, "energyCost": 40.0},
}

_ROOMS: Dict[str, Dict[str, Any]] = {}
_SUBSCRIBERS: Dict[str, List[asyncio.Queue]] = {}
_VOICE_PEERS: Dict[str, Dict[str, Dict[str, Any]]] = {}
_VOICE_QUEUES: Dict[str, Dict[str, List[Dict[str, Any]]]] = {}


class RoomRulesInput(BaseModel):
    teamMode: str = "ffa"  # ffa | team
    difficulty: str = "intermediate"
    matchDurationSeconds: int = Field(default=180, ge=30, le=900)
    countdownSeconds: int = Field(default=10, ge=3, le=30)
    maxPlayers: int = Field(default=4, ge=2, le=6)
    startingHp: int = Field(default=100, ge=50, le=300)
    friendlyFire: bool = False
    specialEnergyCost: int = Field(default=40, ge=10, le=100)
    allowBots: bool = True


class CreateRoomRequest(BaseModel):
    isPrivate: bool = False
    userId: str
    name: str = "Host"
    avatar: str = ""
    characterId: str = "cyber-striker"
    rules: RoomRulesInput = Field(default_factory=RoomRulesInput)


class JoinRoomRequest(BaseModel):
    roomCode: Optional[str] = None
    userId: str
    playerId: Optional[str] = None
    name: str = "Fighter"
    avatar: str = ""
    characterId: str = "cyber-striker"
    team: Optional[str] = None
    spectate: bool = False


class RoomActionRequest(BaseModel):
    playerId: str
    action: str
    payload: Dict[str, Any] = Field(default_factory=dict)


class VoiceSignalRequest(BaseModel):
    roomId: str
    peerId: str
    userId: str = ""
    name: str = "Fighter"
    team: str = "solo"
    action: str  # join | leave | signal | state
    targetId: Optional[str] = None
    signalType: Optional[str] = None
    payload: Any = None
    isMuted: Optional[bool] = None
    isSpeaking: Optional[bool] = None


def _gen_code() -> str:
    chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    return "3D-" + "".join(random.choice(chars) for _ in range(4))


async def _broadcast(room_id: str, event_name: str, data: Any):
    queues = _SUBSCRIBERS.get(room_id, [])
    msg = {"event": event_name, "data": data}
    for q in list(queues):
        try:
            q.put_nowait(msg)
        except Exception:
            pass


def _serialize_room(room: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "roomId": room["roomId"],
        "roomCode": room["roomCode"],
        "isPrivate": room["isPrivate"],
        "hostPlayerId": room["hostPlayerId"],
        "status": room["status"],
        "countdownSeconds": room["countdownSeconds"],
        "matchTimerSeconds": room["matchTimerSeconds"],
        "maxPlayers": room["rules"]["maxPlayers"],
        "minPlayers": 2,
        "players": room["players"],
        "spectatorCount": len(room.get("spectators", [])),
        "winnerId": room.get("winnerId"),
        "winnerName": room.get("winnerName"),
        "winnerTeam": room.get("winnerTeam"),
        "isDraw": room.get("isDraw", False),
        "winReason": room.get("winReason"),
        "rules": room["rules"],
    }


@router.get("/rooms")
async def list_rooms(roomCode: Optional[str] = Query(default=None)):
    if roomCode:
        code = roomCode.strip().upper()
        for r in _ROOMS.values():
            if r["roomCode"] == code or r["roomId"] == roomCode:
                return {"success": True, "room": _serialize_room(r)}
        raise HTTPException(status_code=404, detail="Room not found")

    public_rooms = [
        {
            "roomId": r["roomId"],
            "roomCode": r["roomCode"],
            "status": r["status"],
            "playerCount": len(r["players"]),
            "maxPlayers": r["rules"]["maxPlayers"],
            "teamMode": r["rules"]["teamMode"],
            "difficulty": r["rules"]["difficulty"],
            "matchDurationSeconds": r["rules"]["matchDurationSeconds"],
        }
        for r in _ROOMS.values()
        if not r["isPrivate"] and r["status"] in ("waiting", "active")
    ]
    return {"success": True, "rooms": public_rooms}


@router.post("/rooms")
async def create_room(req: CreateRoomRequest):
    room_id = f"a3d_{int(time.time() * 1000)}_{''.join(random.choices(string.ascii_lowercase + string.digits, k=5))}"
    code = _gen_code()
    rules = req.rules.model_dump()
    player_id = f"p3d_{req.userId}_{''.join(random.choices(string.ascii_lowercase + string.digits, k=4))}"
    spawn = SPAWN_POINTS[0]

    host_player = {
        "playerId": player_id,
        "userId": req.userId,
        "name": req.name[:28],
        "avatar": req.avatar,
        "characterId": req.characterId,
        "team": "alpha" if rules["teamMode"] == "team" else "solo",
        "isBot": False,
        "status": "ready",
        "ready": True,
        "disconnected": False,
        "x": spawn["x"],
        "y": 0.0,
        "z": spawn["z"],
        "vx": 0.0,
        "vy": 0.0,
        "vz": 0.0,
        "rotY": spawn["rotY"],
        "hp": float(rules["startingHp"]),
        "maxHp": float(rules["startingHp"]),
        "energy": 100.0,
        "maxEnergy": 100.0,
        "isBlocking": False,
        "isSprinting": False,
        "action": "idle",
        "actionUntil": 0,
        "kills": 0,
        "damageDealt": 0.0,
        "eliminated": False,
        "eliminatedAt": None,
    }

    room = {
        "roomId": room_id,
        "roomCode": code,
        "isPrivate": req.isPrivate,
        "hostPlayerId": player_id,
        "status": "waiting",
        "countdownSeconds": rules["countdownSeconds"],
        "matchTimerSeconds": rules["matchDurationSeconds"],
        "rules": rules,
        "players": [host_player],
        "spectators": [],
        "winnerId": None,
        "winnerName": None,
        "winnerTeam": None,
        "isDraw": False,
        "winReason": None,
        "createdAt": time.time(),
    }
    _ROOMS[room_id] = room
    return {"success": True, "playerId": player_id, "room": _serialize_room(room)}


@router.post("/rooms/{room_id}/join")
async def join_room(room_id: str, req: JoinRoomRequest):
    room = _ROOMS.get(room_id)
    if not room and req.roomCode:
        code = req.roomCode.strip().upper()
        room = next((r for r in _ROOMS.values() if r["roomCode"] == code), None)
    if not room:
        raise HTTPException(status_code=404, detail="Room not found")

    if req.spectate:
        if req.userId not in room["spectators"]:
            room["spectators"].append(req.userId)
        return {"success": True, "isSpectator": True, "room": _serialize_room(room)}

    existing = next((p for p in room["players"] if p["userId"] == req.userId), None)
    if existing:
        existing["disconnected"] = False
        await _broadcast(room["roomId"], "room_state", _serialize_room(room))
        return {"success": True, "playerId": existing["playerId"], "room": _serialize_room(room)}

    if room["status"] != "waiting":
        raise HTTPException(status_code=409, detail="Match already started")
    if len(room["players"]) >= room["rules"]["maxPlayers"]:
        raise HTTPException(status_code=409, detail="Room is full")

    idx = len(room["players"])
    spawn = SPAWN_POINTS[idx % len(SPAWN_POINTS)]
    team = "solo"
    if room["rules"]["teamMode"] == "team":
        alpha_n = sum(1 for p in room["players"] if p.get("team") == "alpha")
        beta_n = sum(1 for p in room["players"] if p.get("team") == "beta")
        team = req.team if req.team in ("alpha", "beta") else ("alpha" if alpha_n <= beta_n else "beta")

    pid = req.playerId or f"p3d_{req.userId}_{''.join(random.choices(string.ascii_lowercase + string.digits, k=4))}"
    player = {
        "playerId": pid,
        "userId": req.userId,
        "name": req.name[:28],
        "avatar": req.avatar,
        "characterId": req.characterId,
        "team": team,
        "isBot": False,
        "status": "waiting",
        "ready": False,
        "disconnected": False,
        "x": spawn["x"],
        "y": 0.0,
        "z": spawn["z"],
        "vx": 0.0,
        "vy": 0.0,
        "vz": 0.0,
        "rotY": spawn["rotY"],
        "hp": float(room["rules"]["startingHp"]),
        "maxHp": float(room["rules"]["startingHp"]),
        "energy": 100.0,
        "maxEnergy": 100.0,
        "isBlocking": False,
        "isSprinting": False,
        "action": "idle",
        "actionUntil": 0,
        "kills": 0,
        "damageDealt": 0.0,
        "eliminated": False,
        "eliminatedAt": None,
    }
    room["players"].append(player)
    await _broadcast(room["roomId"], "room_state", _serialize_room(room))
    return {"success": True, "playerId": pid, "room": _serialize_room(room)}


@router.get("/rooms/{room_id}/stream")
async def stream_room(room_id: str):
    if room_id not in _ROOMS:
        raise HTTPException(status_code=404, detail="Room not found")
    q: asyncio.Queue = asyncio.Queue(maxsize=100)
    _SUBSCRIBERS.setdefault(room_id, []).append(q)

    async def event_gen():
        try:
            yield f"event: room_state\ndata: {json.dumps(_serialize_room(_ROOMS[room_id]))}\n\n"
            while True:
                try:
                    msg = await asyncio.wait_for(q.get(), timeout=15.0)
                    yield f"event: {msg['event']}\ndata: {json.dumps(msg['data'])}\n\n"
                except asyncio.TimeoutError:
                    yield f"event: heartbeat\ndata: {json.dumps({'ts': int(time.time() * 1000)})}\n\n"
        finally:
            if room_id in _SUBSCRIBERS and q in _SUBSCRIBERS[room_id]:
                _SUBSCRIBERS[room_id].remove(q)

    return StreamingResponse(event_gen(), media_type="text/event-stream")


@router.post("/voice/signal")
async def voice_signal(req: VoiceSignalRequest):
    room_id = req.roomId
    peers = _VOICE_PEERS.setdefault(room_id, {})
    queues = _VOICE_QUEUES.setdefault(room_id, {})

    if req.action == "join":
        peers[req.peerId] = {
            "peerId": req.peerId,
            "userId": req.userId,
            "name": req.name,
            "team": req.team,
            "isMuted": False,
            "isSpeaking": False,
            "updatedAt": time.time(),
        }
        other_peers = [p for pid, p in peers.items() if pid != req.peerId]
        return {"success": True, "protocol": "FastAPI-Multicast-Voice", "peers": other_peers}

    if req.action == "leave":
        peers.pop(req.peerId, None)
        queues.pop(req.peerId, None)
        return {"success": True}

    if req.action == "state":
        if req.peerId in peers:
            if req.isMuted is not None:
                peers[req.peerId]["isMuted"] = req.isMuted
            if req.isSpeaking is not None:
                peers[req.peerId]["isSpeaking"] = req.isSpeaking
            peers[req.peerId]["updatedAt"] = time.time()
        return {"success": True}

    if req.action == "signal" and req.targetId:
        q = queues.setdefault(req.targetId, [])
        q.append({"fromId": req.peerId, "type": req.signalType, "payload": req.payload, "ts": time.time()})
        if len(q) > 50:
            q.pop(0)
        return {"success": True}

    return {"success": False, "error": "Unsupported voice action"}


@router.get("/voice/stream")
async def voice_poll_or_stream(roomId: str, peerId: str):
    peers = _VOICE_PEERS.get(roomId, {})
    if peerId in peers:
        peers[peerId]["updatedAt"] = time.time()
    now = time.time()
    stale = [pid for pid, p in peers.items() if now - p["updatedAt"] > 20]
    for pid in stale:
        peers.pop(pid, None)
    signals = _VOICE_QUEUES.get(roomId, {}).pop(peerId, [])
    other_peers = [p for pid, p in peers.items() if pid != peerId]
    return {"success": True, "protocol": "FastAPI-Multicast-Voice", "peers": other_peers, "signals": signals}


# ── Lightweight Python Player Controller & WebSocket Engine ──────────────────


class SoloSessionRequest(BaseModel):
    userId: str
    name: str = "Player"
    characterId: str = "cyber-striker"
    botCount: int = Field(default=2, ge=1, le=3)
    rules: RoomRulesInput = Field(default_factory=RoomRulesInput)


class PlayerInputRequest(BaseModel):
    playerId: str
    ix: float = 0.0
    iz: float = 0.0
    yaw: float = 0.0
    sprint: bool = False
    block: bool = False
    seq: int = 0
    action: Optional[str] = None
    rotY: Optional[float] = None


@router.get("/engine/status")
async def get_python_engine_status():
    return {"success": True, **arena_3d_engine.get_stats()}


@router.post("/sessions/solo")
async def create_python_solo_session(req: SoloSessionRequest):
    room_id, player_id, room_snap = arena_3d_engine.create_solo_session(
        user_id=req.userId,
        name=req.name,
        character_id=req.characterId,
        bot_count=req.botCount,
        rules=req.rules.model_dump(),
    )
    return {
        "success": True,
        "engine": "python-fastapi-numpy",
        "roomId": room_id,
        "playerId": player_id,
        "room": room_snap,
    }


@router.post("/sessions/{room_id}/input")
async def push_python_player_input(room_id: str, req: PlayerInputRequest):
    if room_id not in arena_3d_engine.sessions:
        raise HTTPException(status_code=404, detail="Python arena session not found")
    arena_3d_engine.update_player_input(room_id, req.playerId, req.model_dump())
    if req.action:
        await arena_3d_engine.handle_player_action(
            room_id,
            req.playerId,
            req.action,
            {"rotY": req.rotY} if req.rotY is not None else {},
        )
    return {"success": True, "room": arena_3d_engine.serialize_session(arena_3d_engine.sessions[room_id])}


@router.websocket("/ws/{room_id}/{player_id}")
async def arena_3d_player_ws(websocket: WebSocket, room_id: str, player_id: str):
    await websocket.accept()
    arena_3d_engine.register_ws(room_id, player_id, websocket)
    try:
        session = arena_3d_engine.sessions.get(room_id)
        if session:
            await websocket.send_json({"type": "init", "room": arena_3d_engine.serialize_session(session)})

        while True:
            msg = await websocket.receive_json()
            mtype = msg.get("type")
            if mtype == "input":
                arena_3d_engine.update_player_input(room_id, player_id, msg)
            elif mtype == "action":
                await arena_3d_engine.handle_player_action(room_id, player_id, str(msg.get("action") or ""), msg)
            elif mtype == "pause":
                arena_3d_engine.set_paused(room_id, bool(msg.get("paused", False)))
            elif mtype == "ping":
                await websocket.send_json({"type": "pong", "ts": msg.get("ts")})
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        arena_3d_engine.unregister_ws(room_id, player_id)
