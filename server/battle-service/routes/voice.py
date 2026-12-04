"""
FastAPI HTTP/2 Voice Chat & Matchmaking Router.
Replaces gRPC signaling with HTTP/2 SSE + FastAPI async signaling backed by MongoDB
(with in-memory async queues for 0ms local SSE delivery and multi-instance DB sync).
"""

import asyncio
import json
import random
import string
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel

router = APIRouter(prefix="/api/v1/voice", tags=["Voice HTTP/2"])

PEER_STALE_SEC = 25.0
SIGNAL_STALE_SEC = 30.0
QUEUE_STALE_SEC = 20.0
MATCH_TTL_SEC = 180.0

PEERS_COL = "arena_voice_peers"
SIGNALS_COL = "arena_voice_signals"
ROOMS_COL = "arena_voice_custom_rooms"
MATCH_QUEUE_COL = "arena_voice_match_queue"
MATCHES_COL = "arena_voice_matches"

# Local async fan-out for instant 0ms SSE delivery in single-instance / FastAPI mode
_STREAM_QUEUES: Dict[str, asyncio.Queue] = {}
_MEM_PEERS: Dict[str, Dict[str, Dict[str, Any]]] = {}  # roomId -> { peerId: peer }
_MEM_SIGNALS: Dict[str, List[Dict[str, Any]]] = {}
_MEM_ROOMS: Dict[str, Dict[str, Any]] = {}
_MEM_MATCH_QUEUE: Dict[str, List[Dict[str, Any]]] = {"random": [], "1v1": []}
_MEM_MATCHES: Dict[str, Dict[str, Any]] = {}


def _now_ms() -> int:
    return int(time.time() * 1000)


def _get_db(request: Request):
    base_db = getattr(request.app.state, "db", None)
    if base_db is None:
        return None
    try:
        # Match Mongoose's database resolution (URI path DB name, else "test") so
        # FastAPI HTTP/2 voice endpoints and Next.js serverless fallbacks share the exact collections.
        return base_db.client.get_default_database("test")
    except Exception:
        return base_db


def _peer_dto(p: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": str(p.get("peerId") or p.get("id") or ""),
        "userId": str(p.get("userId") or ""),
        "name": str(p.get("name") or "Student"),
        "avatar": str(p.get("avatar") or ""),
        "rank": str(p.get("rank") or "Unranked"),
        "isMuted": bool(p.get("isMuted", False)),
        "isSpeaking": bool(p.get("isSpeaking", False)),
        "speakingLevel": int(p.get("speakingLevel") or 0),
    }


def _push_local_event(peer_id: str, event_name: str, payload: Any) -> bool:
    q = _STREAM_QUEUES.get(peer_id)
    if not q:
        return False
    try:
        q.put_nowait((event_name, payload))
        return True
    except Exception:
        return False


def _broadcast_local_room(room_id: str, exclude_peer_id: str, event_name: str, payload: Any):
    room_map = _MEM_PEERS.get(room_id, {})
    for pid in list(room_map.keys()):
        if pid != exclude_peer_id:
            _push_local_event(pid, event_name, payload)


_LAST_VOICE_PRUNE_AT = 0.0


async def _prune_db(db, force: bool = False):
    global _LAST_VOICE_PRUNE_AT
    if db is None:
        return
    now_s = time.time()
    if not force and (now_s - _LAST_VOICE_PRUNE_AT) < 5.0:
        return
    _LAST_VOICE_PRUNE_AT = now_s
    peer_cutoff = datetime.fromtimestamp(now_s - PEER_STALE_SEC, tz=timezone.utc)
    sig_cutoff = datetime.fromtimestamp(now_s - SIGNAL_STALE_SEC, tz=timezone.utc)
    try:
        await asyncio.gather(
            db[PEERS_COL].delete_many({"updatedAt": {"$lt": peer_cutoff}}),
            db[SIGNALS_COL].delete_many({"createdAt": {"$lt": sig_cutoff}}),
        )
    except Exception:
        pass


def _prune_mem():
    cutoff_ms = _now_ms() - int(PEER_STALE_SEC * 1000)
    for rid in list(_MEM_PEERS.keys()):
        room_map = _MEM_PEERS[rid]
        for pid in list(room_map.keys()):
            if pid not in _STREAM_QUEUES and room_map[pid].get("_lastSeenMs", 0) < cutoff_ms:
                departed = room_map.pop(pid)
                _broadcast_local_room(rid, pid, "peer_left", {
                    "peerId": pid,
                    "peer": _peer_dto(departed),
                    "timestamp": _now_ms(),
                })
        if not room_map:
            _MEM_PEERS.pop(rid, None)


async def _pop_db_signals(db, target_peer_id: str, limit: int = 30) -> List[Dict[str, Any]]:
    if db is None:
        return []
    cutoff = datetime.fromtimestamp(time.time() - SIGNAL_STALE_SEC, tz=timezone.utc)
    out: List[Dict[str, Any]] = []
    for _ in range(limit):
        try:
            doc = await db[SIGNALS_COL].find_one_and_delete(
                {"targetId": target_peer_id},
                sort=[("createdAt", 1)],
            )
            if not doc:
                break
            created = doc.get("createdAt")
            if isinstance(created, datetime):
                if created.tzinfo is None:
                    created = created.replace(tzinfo=timezone.utc)
                if created < cutoff:
                    continue
            payload = doc.get("payload")
            if isinstance(payload, str):
                try:
                    payload = json.loads(payload)
                except Exception:
                    pass
            out.append({
                "fromId": str(doc.get("fromId") or ""),
                "type": str(doc.get("type") or ""),
                "payload": payload,
                "timestamp": int(created.timestamp() * 1000) if isinstance(created, datetime) else _now_ms(),
            })
        except Exception:
            break
    return out


class VoiceActionRequest(BaseModel):
    action: str
    roomId: Optional[str] = ""
    peerId: Optional[str] = ""
    userId: Optional[str] = ""
    name: Optional[str] = "Student"
    avatar: Optional[str] = ""
    rank: Optional[str] = "Unranked"
    isMuted: Optional[bool] = None
    isSpeaking: Optional[bool] = None
    speakingLevel: Optional[int] = None
    fromId: Optional[str] = ""
    targetId: Optional[str] = ""
    type: Optional[str] = ""
    payload: Any = None
    room: Optional[Dict[str, Any]] = None
    sentAt: Optional[int] = None


class VoiceMatchRequest(BaseModel):
    action: str
    mode: Optional[str] = "random"
    userId: str
    peerId: Optional[str] = ""
    name: Optional[str] = "Student"
    avatar: Optional[str] = ""
    rank: Optional[str] = "Unranked"
    excludeUserId: Optional[str] = ""


@router.get("/counts")
async def voice_counts(request: Request):
    db = _get_db(request)
    _prune_mem()
    counts: Dict[str, int] = {rid: len(pmap) for rid, pmap in _MEM_PEERS.items()}
    custom_map: Dict[str, Dict[str, Any]] = dict(_MEM_ROOMS)

    if db is not None:
        await _prune_db(db)
        try:
            agg_cursor = db[PEERS_COL].aggregate([{"$group": {"_id": "$roomId", "count": {"$sum": 1}}}])
            async for row in agg_cursor:
                rid = row.get("_id")
                if rid:
                    counts[rid] = max(counts.get(rid, 0), int(row.get("count", 0)))
            async for r in db[ROOMS_COL].find({}).limit(30):
                rid = r.get("id")
                if rid:
                    custom_map[rid] = {
                        "id": rid,
                        "name": r.get("name", ""),
                        "desc": r.get("desc", ""),
                        "emoji": r.get("emoji", "🎙️"),
                        "createdBy": r.get("createdBy", "Student"),
                        "createdAt": r.get("createdAt", _now_ms()),
                        "isCustom": True,
                    }
        except Exception:
            pass

    return JSONResponse(
        {
            "success": True,
            "protocol": "FastAPI-HTTP2",
            "counts": counts,
            "customRooms": list(custom_map.values()),
        },
        headers={"Cache-Control": "private, no-store", "X-Protocol": "FastAPI-HTTP2"},
    )


@router.get("/poll")
async def voice_poll(
    request: Request,
    roomId: str = Query(...),
    peerId: str = Query(...),
):
    db = _get_db(request)
    _prune_mem()
    now_ms = _now_ms()

    if roomId in _MEM_PEERS and peerId in _MEM_PEERS[roomId]:
        _MEM_PEERS[roomId][peerId]["_lastSeenMs"] = now_ms

    peer_map: Dict[str, Dict[str, Any]] = {}
    for pid, p in _MEM_PEERS.get(roomId, {}).items():
        if pid != peerId:
            peer_map[pid] = _peer_dto(p)

    signals: List[Dict[str, Any]] = []
    mem_sigs = _MEM_SIGNALS.pop(peerId, [])
    for s in mem_sigs:
        if now_ms - s.get("_ts", 0) < int(SIGNAL_STALE_SEC * 1000):
            signals.append({"fromId": s["fromId"], "type": s["type"], "payload": s["payload"]})

    if db is not None:
        now_dt = datetime.now(timezone.utc)
        try:
            async def _fetch_peers():
                return await db[PEERS_COL].find({"roomId": roomId, "peerId": {"$ne": peerId}}).to_list(length=100)

            asyncio.create_task(_prune_db(db))
            _, docs, db_sigs = await asyncio.gather(
                db[PEERS_COL].update_one(
                    {"roomId": roomId, "peerId": peerId},
                    {"$set": {"updatedAt": now_dt}},
                ),
                _fetch_peers(),
                _pop_db_signals(db, peerId),
            )
            for doc in docs:
                dto = _peer_dto(doc)
                if dto["id"]:
                    peer_map[dto["id"]] = dto
            for s in db_sigs:
                signals.append({"fromId": s["fromId"], "type": s["type"], "payload": s["payload"]})
        except Exception:
            pass

    return JSONResponse(
        {
            "success": True,
            "protocol": "FastAPI-HTTP2",
            "peers": list(peer_map.values()),
            "signals": signals,
        },
        headers={"Cache-Control": "private, no-store", "X-Protocol": "FastAPI-HTTP2"},
    )


@router.get("/stream")
async def voice_stream(
    request: Request,
    roomId: str = Query(...),
    peerId: str = Query(...),
):
    db = _get_db(request)
    q: asyncio.Queue = asyncio.Queue(maxsize=200)
    _STREAM_QUEUES[peerId] = q

    async def event_generator():
        known_peers: Dict[str, Dict[str, Any]] = {}
        try:
            yield f"event: connected\ndata: {json.dumps({'protocol': 'FastAPI-HTTP2-Stream', 'roomId': roomId, 'peerId': peerId})}\n\n"

            # Initial snapshot (merge memory + MongoDB)
            snap_map: Dict[str, Dict[str, Any]] = {}
            for pid, p in _MEM_PEERS.get(roomId, {}).items():
                if pid != peerId:
                    snap_map[pid] = _peer_dto(p)
            if db is not None:
                try:
                    cutoff = datetime.fromtimestamp(time.time() - PEER_STALE_SEC, tz=timezone.utc)
                    async for doc in db[PEERS_COL].find({
                        "roomId": roomId,
                        "peerId": {"$ne": peerId},
                        "updatedAt": {"$gte": cutoff},
                    }):
                        dto = _peer_dto(doc)
                        if dto["id"]:
                            snap_map[dto["id"]] = dto
                except Exception:
                    pass

            known_peers = dict(snap_map)
            yield f"event: peers_snapshot\ndata: {json.dumps({'peers': list(snap_map.values()), 'timestamp': _now_ms()})}\n\n"

            # Flush queued signals
            for s in _MEM_SIGNALS.pop(peerId, []):
                yield f"event: signal\ndata: {json.dumps({'fromId': s['fromId'], 'type': s['type'], 'payload': s['payload'], 'timestamp': s.get('_ts', _now_ms())})}\n\n"
            for s in await _pop_db_signals(db, peerId):
                yield f"event: signal\ndata: {json.dumps(s)}\n\n"

            last_db_sync = time.time()
            last_hb = time.time()

            while True:
                if await request.is_disconnected():
                    break
                try:
                    ev_name, ev_payload = await asyncio.wait_for(q.get(), timeout=0.65)
                    if ev_name == "peer_joined" and ev_payload.get("peer", {}).get("id"):
                        p_obj = ev_payload["peer"]
                        known_peers[p_obj["id"]] = p_obj
                    elif ev_name == "peer_left" and ev_payload.get("peerId"):
                        known_peers.pop(ev_payload["peerId"], None)
                    elif ev_name == "peer_state" and ev_payload.get("peer", {}).get("id"):
                        p_obj = ev_payload["peer"]
                        known_peers[p_obj["id"]] = p_obj
                    yield f"event: {ev_name}\ndata: {json.dumps(ev_payload)}\n\n"
                except asyncio.TimeoutError:
                    pass

                now = time.time()
                if now - last_db_sync >= 0.7:
                    last_db_sync = now
                    if roomId in _MEM_PEERS and peerId in _MEM_PEERS[roomId]:
                        _MEM_PEERS[roomId][peerId]["_lastSeenMs"] = _now_ms()
                    if db is not None:
                        try:
                            now_dt = datetime.now(timezone.utc)
                            await db[PEERS_COL].update_one(
                                {"roomId": roomId, "peerId": peerId},
                                {"$set": {"updatedAt": now_dt}},
                            )
                            cutoff = datetime.fromtimestamp(now - PEER_STALE_SEC, tz=timezone.utc)
                            db_map: Dict[str, Dict[str, Any]] = {}
                            async for doc in db[PEERS_COL].find({
                                "roomId": roomId,
                                "peerId": {"$ne": peerId},
                                "updatedAt": {"$gte": cutoff},
                            }):
                                dto = _peer_dto(doc)
                                if dto["id"]:
                                    db_map[dto["id"]] = dto

                            for pid, p_obj in db_map.items():
                                prev = known_peers.get(pid)
                                if prev is None:
                                    known_peers[pid] = p_obj
                                    yield f"event: peer_joined\ndata: {json.dumps({'peer': p_obj, 'timestamp': _now_ms()})}\n\n"
                                elif (
                                    prev.get("isMuted") != p_obj.get("isMuted")
                                    or prev.get("isSpeaking") != p_obj.get("isSpeaking")
                                    or prev.get("speakingLevel") != p_obj.get("speakingLevel")
                                ):
                                    known_peers[pid] = p_obj
                                    yield f"event: peer_state\ndata: {json.dumps({'peer': p_obj, 'timestamp': _now_ms()})}\n\n"

                            for known_id in list(known_peers.keys()):
                                if known_id not in db_map and known_id not in _MEM_PEERS.get(roomId, {}):
                                    left_peer = known_peers.pop(known_id)
                                    yield f"event: peer_left\ndata: {json.dumps({'peerId': known_id, 'peer': left_peer, 'timestamp': _now_ms()})}\n\n"

                            for s in await _pop_db_signals(db, peerId):
                                yield f"event: signal\ndata: {json.dumps(s)}\n\n"
                        except Exception:
                            pass

                if now - last_hb >= 10.0:
                    last_hb = now
                    yield f"event: heartbeat\ndata: {json.dumps({'timestamp': _now_ms()})}\n\n"
        finally:
            if _STREAM_QUEUES.get(peerId) is q:
                _STREAM_QUEUES.pop(peerId, None)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
            "X-Protocol": "FastAPI-HTTP2-Stream",
        },
    )


@router.post("")
async def voice_action(request: Request, body: VoiceActionRequest):
    db = _get_db(request)
    action = body.action

    if action == "join":
        room_id = str(body.roomId or "").strip()[:128]
        peer_id = str(body.peerId or "").strip()[:128]
        user_id = str(body.userId or "").strip()[:128]
        if not room_id or not peer_id or not user_id:
            raise HTTPException(status_code=400, detail="roomId, peerId, and userId are required")

        _prune_mem()
        peer_rec = {
            "roomId": room_id,
            "peerId": peer_id,
            "userId": user_id,
            "name": str(body.name or "Student")[:64],
            "avatar": str(body.avatar or "")[:320],
            "rank": str(body.rank or "Unranked")[:32],
            "isMuted": bool(body.isMuted),
            "isSpeaking": False,
            "speakingLevel": 0,
            "_lastSeenMs": _now_ms(),
        }
        _MEM_PEERS.setdefault(room_id, {})[peer_id] = peer_rec
        dto = _peer_dto(peer_rec)
        _broadcast_local_room(room_id, peer_id, "peer_joined", {"peer": dto, "timestamp": _now_ms()})

        peers_map: Dict[str, Dict[str, Any]] = {
            pid: _peer_dto(p)
            for pid, p in _MEM_PEERS.get(room_id, {}).items()
            if pid != peer_id
        }

        if db is not None:
            now_dt = datetime.now(timezone.utc)
            cutoff = datetime.fromtimestamp(time.time() - PEER_STALE_SEC, tz=timezone.utc)
            try:
                asyncio.create_task(_prune_db(db))

                async def _fetch_other_peers():
                    return await db[PEERS_COL].find({
                        "roomId": room_id,
                        "peerId": {"$ne": peer_id},
                        "updatedAt": {"$gte": cutoff},
                    }).to_list(length=100)

                _, docs = await asyncio.gather(
                    db[PEERS_COL].update_one(
                        {"roomId": room_id, "peerId": peer_id},
                        {
                            "$set": {
                                "roomId": room_id,
                                "peerId": peer_id,
                                "userId": user_id,
                                "name": peer_rec["name"],
                                "avatar": peer_rec["avatar"],
                                "rank": peer_rec["rank"],
                                "isMuted": peer_rec["isMuted"],
                                "isSpeaking": False,
                                "speakingLevel": 0,
                                "updatedAt": now_dt,
                            }
                        },
                        upsert=True,
                    ),
                    _fetch_other_peers(),
                )
                for doc in docs:
                    d_dto = _peer_dto(doc)
                    if d_dto["id"]:
                        peers_map[d_dto["id"]] = d_dto
            except Exception:
                pass

        return JSONResponse(
            {"success": True, "protocol": "FastAPI-HTTP2", "peers": list(peers_map.values())},
            headers={"X-Protocol": "FastAPI-HTTP2"},
        )

    if action == "leave":
        peer_id = str(body.peerId or "").strip()
        room_id = str(body.roomId or "").strip()
        if not peer_id:
            raise HTTPException(status_code=400, detail="peerId is required")

        target_rooms = [room_id] if room_id else list(_MEM_PEERS.keys())
        for rid in target_rooms:
            rm = _MEM_PEERS.get(rid)
            if rm and peer_id in rm:
                departing = rm.pop(peer_id)
                _broadcast_local_room(rid, peer_id, "peer_left", {
                    "peerId": peer_id,
                    "peer": _peer_dto(departing),
                    "timestamp": _now_ms(),
                })
                if not rm:
                    _MEM_PEERS.pop(rid, None)
        _MEM_SIGNALS.pop(peer_id, None)

        if db is not None:
            try:
                q = {"roomId": room_id, "peerId": peer_id} if room_id else {"peerId": peer_id}
                await asyncio.gather(
                    db[PEERS_COL].delete_many(q),
                    db[SIGNALS_COL].delete_many({"targetId": peer_id}),
                )
            except Exception:
                pass

        return JSONResponse({"success": True, "protocol": "FastAPI-HTTP2"})

    if action == "signal":
        p_obj = body.payload if isinstance(body.payload, dict) else {}
        target_id = str(body.targetId or p_obj.get("targetId") or p_obj.get("target") or "").strip()
        from_id = str(body.fromId or p_obj.get("fromId") or p_obj.get("from") or "").strip()
        room_id = str(body.roomId or p_obj.get("roomId") or "").strip()
        sig_type = str(body.type or p_obj.get("type") or "").strip()
        if not target_id or not from_id or not sig_type or body.payload is None:
            raise HTTPException(status_code=400, detail="Missing signal fields")

        if room_id in _MEM_PEERS and from_id in _MEM_PEERS[room_id]:
            _MEM_PEERS[room_id][from_id]["_lastSeenMs"] = _now_ms()

        delivered_local = _push_local_event(
            target_id,
            "signal",
            {"fromId": from_id, "type": sig_type, "payload": body.payload, "timestamp": _now_ms()},
        )
        if not delivered_local:
            if db is not None:
                try:
                    await db[SIGNALS_COL].insert_one({
                        "roomId": room_id,
                        "fromId": from_id,
                        "targetId": target_id,
                        "type": sig_type,
                        "payload": body.payload,
                        "createdAt": datetime.now(timezone.utc),
                    })
                except Exception:
                    _MEM_SIGNALS.setdefault(target_id, []).append({
                        "fromId": from_id,
                        "type": sig_type,
                        "payload": body.payload,
                        "_ts": _now_ms(),
                    })
            else:
                _MEM_SIGNALS.setdefault(target_id, []).append({
                    "fromId": from_id,
                    "type": sig_type,
                    "payload": body.payload,
                    "_ts": _now_ms(),
                })

        return JSONResponse({"success": True, "protocol": "FastAPI-HTTP2"})

    if action == "peer-state":
        room_id = str(body.roomId or "").strip()
        peer_id = str(body.peerId or "").strip()
        if not room_id or not peer_id:
            raise HTTPException(status_code=400, detail="roomId and peerId are required")

        peer_rec = _MEM_PEERS.get(room_id, {}).get(peer_id)
        if peer_rec:
            peer_rec["_lastSeenMs"] = _now_ms()
            if isinstance(body.isMuted, bool):
                peer_rec["isMuted"] = body.isMuted
            if isinstance(body.isSpeaking, bool):
                peer_rec["isSpeaking"] = body.isSpeaking
                peer_rec["speakingLevel"] = int(body.speakingLevel or 0)
            _broadcast_local_room(room_id, peer_id, "peer_state", {
                "peer": _peer_dto(peer_rec),
                "timestamp": _now_ms(),
            })

        if db is not None:
            patch: Dict[str, Any] = {"updatedAt": datetime.now(timezone.utc)}
            if isinstance(body.isMuted, bool):
                patch["isMuted"] = body.isMuted
            if isinstance(body.isSpeaking, bool):
                patch["isSpeaking"] = body.isSpeaking
                patch["speakingLevel"] = int(body.speakingLevel or 0)
            try:
                await db[PEERS_COL].update_one({"roomId": room_id, "peerId": peer_id}, {"$set": patch})
            except Exception:
                pass

        return JSONResponse({"success": True, "protocol": "FastAPI-HTTP2"})

    if action == "create-room":
        r = body.room or {}
        if not r.get("id") or not r.get("name"):
            raise HTTPException(status_code=400, detail="room.id and room.name are required")
        saved = {
            "id": str(r["id"]),
            "name": str(r["name"]),
            "desc": str(r.get("desc") or "Student-created custom study room"),
            "emoji": str(r.get("emoji") or "🎙️"),
            "createdBy": str(r.get("createdBy") or "Student"),
            "createdAt": _now_ms(),
            "isCustom": True,
        }
        _MEM_ROOMS[saved["id"]] = saved
        if db is not None:
            try:
                await db[ROOMS_COL].update_one({"id": saved["id"]}, {"$set": saved}, upsert=True)
            except Exception:
                pass
        return JSONResponse({"success": True, "protocol": "FastAPI-HTTP2", "room": saved})

    if action == "ping":
        return JSONResponse({
            "success": True,
            "protocol": "FastAPI-HTTP2",
            "sentAt": body.sentAt or _now_ms(),
            "serverTime": _now_ms(),
        })

    raise HTTPException(status_code=400, detail="Unknown FastAPI voice action")


# ── Random User & 1v1 Voice Matchmaking ───────────────────────────────────────
def _norm_mode(raw: Optional[str]) -> str:
    return "1v1" if raw == "1v1" else "random"


def _gen_room_id(mode: str) -> str:
    prefix = "voice_1v1" if mode == "1v1" else "voice_rand"
    suffix = "".join(random.choices(string.ascii_lowercase + string.digits, k=5))
    return f"{prefix}_{int(time.time())}_{suffix}"


_LAST_MATCH_PRUNE_AT = 0.0


async def _prune_match_db(db, force: bool = False):
    global _LAST_MATCH_PRUNE_AT
    if db is None:
        return
    now_s = time.time()
    if not force and (now_s - _LAST_MATCH_PRUNE_AT) < 5.0:
        return
    _LAST_MATCH_PRUNE_AT = now_s
    now_ms = _now_ms()
    try:
        await asyncio.gather(
            db[MATCH_QUEUE_COL].delete_many({"lastSeen": {"$lt": now_ms - int(QUEUE_STALE_SEC * 1000)}}),
            db[MATCHES_COL].delete_many({"createdAt": {"$lt": now_ms - int(MATCH_TTL_SEC * 1000)}}),
        )
    except Exception:
        pass


def _prune_match_mem():
    now_ms = _now_ms()
    for m in ("random", "1v1"):
        _MEM_MATCH_QUEUE[m] = [
            e for e in _MEM_MATCH_QUEUE[m] if now_ms - e["lastSeen"] < int(QUEUE_STALE_SEC * 1000)
        ]
    for mid in list(_MEM_MATCHES.keys()):
        if now_ms - _MEM_MATCHES[mid]["createdAt"] > int(MATCH_TTL_SEC * 1000):
            _MEM_MATCHES.pop(mid, None)


@router.get("/match")
async def voice_match_status(request: Request):
    db = _get_db(request)
    if db is not None:
        await _prune_match_db(db)
        try:
            r_cnt, o_cnt, m_cnt = await asyncio.gather(
                db[MATCH_QUEUE_COL].count_documents({"mode": "random"}),
                db[MATCH_QUEUE_COL].count_documents({"mode": "1v1"}),
                db[MATCHES_COL].count_documents({}),
            )
            return JSONResponse(
                {
                    "success": True,
                    "protocol": "FastAPI-HTTP2",
                    "queues": {"random": r_cnt, "1v1": o_cnt},
                    "activeMatches": m_cnt,
                },
                headers={"Cache-Control": "private, no-store"},
            )
        except Exception:
            pass

    _prune_match_mem()
    return JSONResponse(
        {
            "success": True,
            "protocol": "FastAPI-HTTP2",
            "queues": {"random": len(_MEM_MATCH_QUEUE["random"]), "1v1": len(_MEM_MATCH_QUEUE["1v1"])},
            "activeMatches": len(_MEM_MATCHES),
        },
        headers={"Cache-Control": "private, no-store"},
    )


@router.post("/match")
async def voice_match_action(request: Request, body: VoiceMatchRequest):
    db = _get_db(request)
    action = (body.action or "").strip()
    mode = _norm_mode(body.mode)
    user_id = str(body.userId or "").strip()[:128]
    peer_id = str(body.peerId or "").strip()[:128] or user_id
    name = str(body.name or "Student").strip()[:48] or "Student"
    avatar = str(body.avatar or "").strip()[:320]
    rank = str(body.rank or "Unranked").strip()[:32] or "Unranked"
    exclude_uid = str(body.excludeUserId or "").strip()[:128]
    now_ms = _now_ms()

    if not user_id:
        raise HTTPException(status_code=400, detail="userId is required")

    if db is not None:
        asyncio.create_task(_prune_match_db(db))
        q_col = db[MATCH_QUEUE_COL]
        m_col = db[MATCHES_COL]

        if action == "cancel":
            await asyncio.gather(
                q_col.delete_many({"$or": [{"peerId": peer_id}, {"userId": user_id}]}),
                m_col.delete_many({"$or": [{"peerIds": peer_id}, {"userIds": user_id}]}),
            )
            r_cnt, o_cnt = await asyncio.gather(
                q_col.count_documents({"mode": "random"}),
                q_col.count_documents({"mode": "1v1"}),
            )
            return {"success": True, "protocol": "FastAPI-HTTP2", "status": "cancelled", "queues": {"random": r_cnt, "1v1": o_cnt}}

        async def _claim_partner():
            min_seen = now_ms - int(QUEUE_STALE_SEC * 1000)
            candidates = await (
                q_col.find({
                    "mode": mode,
                    "peerId": {"$ne": peer_id},
                    "lastSeen": {"$gte": min_seen},
                })
                .sort("enqueuedAt", 1)
                .to_list(length=8)
            )
            if not candidates:
                return None

            # Pick best tier in memory (1: distinct user not excluded, 2: distinct user, 3: distinct peer/tab)
            tier1 = next(
                (
                    c
                    for c in candidates
                    if c.get("userId") != user_id
                    and c.get("userId") != exclude_uid
                    and c.get("excludeUserId") != user_id
                ),
                None,
            )
            tier2 = tier1 or next((c for c in candidates if c.get("userId") != user_id), None)
            chosen = tier2 or (candidates[0] if peer_id != user_id else None)
            if not chosen:
                return None

            claimed = await q_col.find_one_and_delete({"_id": chosen["_id"]})
            if claimed:
                return claimed
            # Single retry with generic claim if another worker grabbed chosen["_id"] simultaneously
            return await q_col.find_one_and_delete(
                {"mode": mode, "peerId": {"$ne": peer_id}, "lastSeen": {"$gte": min_seen}},
                sort=[("enqueuedAt", 1)],
            )

        if action == "enqueue":
            await asyncio.gather(
                q_col.delete_many({"peerId": peer_id}),
                m_col.delete_many({"peerIds": peer_id}),
            )
            partner = await _claim_partner()
            if partner:
                room_id = _gen_room_id(mode)
                self_u = {"userId": user_id, "peerId": peer_id, "name": name, "avatar": avatar, "rank": rank}
                part_u = {
                    "userId": partner["userId"],
                    "peerId": partner.get("peerId") or partner["userId"],
                    "name": partner.get("name", "Student"),
                    "avatar": partner.get("avatar", ""),
                    "rank": partner.get("rank", "Unranked"),
                }
                await m_col.insert_one({
                    "matchId": room_id,
                    "roomId": room_id,
                    "mode": mode,
                    "users": [part_u, self_u],
                    "userIds": [part_u["userId"], self_u["userId"]],
                    "peerIds": [part_u["peerId"], self_u["peerId"]],
                    "createdAt": now_ms,
                })
                r_cnt, o_cnt = await asyncio.gather(
                    q_col.count_documents({"mode": "random"}),
                    q_col.count_documents({"mode": "1v1"}),
                )
                return {
                    "success": True,
                    "protocol": "FastAPI-HTTP2",
                    "status": "matched",
                    "mode": mode,
                    "matchId": room_id,
                    "roomId": room_id,
                    "partner": part_u,
                    "queues": {"random": r_cnt, "1v1": o_cnt},
                }

            await q_col.insert_one({
                "userId": user_id,
                "peerId": peer_id,
                "name": name,
                "avatar": avatar,
                "rank": rank,
                "mode": mode,
                "excludeUserId": exclude_uid or None,
                "enqueuedAt": now_ms,
                "lastSeen": now_ms,
            })
            r_cnt, o_cnt = await asyncio.gather(
                q_col.count_documents({"mode": "random"}),
                q_col.count_documents({"mode": "1v1"}),
            )
            return {
                "success": True,
                "protocol": "FastAPI-HTTP2",
                "status": "waiting",
                "mode": mode,
                "queuePosition": o_cnt if mode == "1v1" else r_cnt,
                "queues": {"random": r_cnt, "1v1": o_cnt},
            }

        if action == "poll":
            match = await m_col.find_one({"peerIds": peer_id}, sort=[("createdAt", -1)])
            if not match:
                match = await m_col.find_one({"userIds": user_id}, sort=[("createdAt", -1)])
            if match and isinstance(match.get("users"), list):
                partner = next((u for u in match["users"] if u.get("peerId") != peer_id), None) or next(
                    (u for u in match["users"] if u.get("userId") != user_id), match["users"][0]
                )
                r_cnt, o_cnt = await asyncio.gather(
                    q_col.count_documents({"mode": "random"}),
                    q_col.count_documents({"mode": "1v1"}),
                )
                return {
                    "success": True,
                    "protocol": "FastAPI-HTTP2",
                    "status": "matched",
                    "mode": match["mode"],
                    "matchId": match["matchId"],
                    "roomId": match["roomId"],
                    "partner": partner,
                    "queues": {"random": r_cnt, "1v1": o_cnt},
                }

            self_entry = await q_col.find_one_and_update(
                {"mode": mode, "peerId": peer_id},
                {"$set": {"lastSeen": now_ms, "name": name, "avatar": avatar, "rank": rank}},
            )
            if self_entry:
                partner = await _claim_partner()
                if partner:
                    await q_col.delete_many({"peerId": peer_id})
                    room_id = _gen_room_id(mode)
                    self_u = {"userId": user_id, "peerId": peer_id, "name": name, "avatar": avatar, "rank": rank}
                    part_u = {
                        "userId": partner["userId"],
                        "peerId": partner.get("peerId") or partner["userId"],
                        "name": partner.get("name", "Student"),
                        "avatar": partner.get("avatar", ""),
                        "rank": partner.get("rank", "Unranked"),
                    }
                    await m_col.insert_one({
                        "matchId": room_id,
                        "roomId": room_id,
                        "mode": mode,
                        "users": [part_u, self_u],
                        "userIds": [part_u["userId"], self_u["userId"]],
                        "peerIds": [part_u["peerId"], self_u["peerId"]],
                        "createdAt": now_ms,
                    })
                    r_cnt, o_cnt = await asyncio.gather(
                        q_col.count_documents({"mode": "random"}),
                        q_col.count_documents({"mode": "1v1"}),
                    )
                    return {
                        "success": True,
                        "protocol": "FastAPI-HTTP2",
                        "status": "matched",
                        "mode": mode,
                        "matchId": room_id,
                        "roomId": room_id,
                        "partner": part_u,
                        "queues": {"random": r_cnt, "1v1": o_cnt},
                    }
                r_cnt, o_cnt = await asyncio.gather(
                    q_col.count_documents({"mode": "random"}),
                    q_col.count_documents({"mode": "1v1"}),
                )
                return {
                    "success": True,
                    "protocol": "FastAPI-HTTP2",
                    "status": "waiting",
                    "mode": mode,
                    "queuePosition": 1,
                    "queues": {"random": r_cnt, "1v1": o_cnt},
                }

            r_cnt, o_cnt = await asyncio.gather(
                q_col.count_documents({"mode": "random"}),
                q_col.count_documents({"mode": "1v1"}),
            )
            return {
                "success": True,
                "protocol": "FastAPI-HTTP2",
                "status": "expired",
                "mode": mode,
                "queues": {"random": r_cnt, "1v1": o_cnt},
            }

    # In-memory fallback when MongoDB is unavailable
    _prune_match_mem()
    q = _MEM_MATCH_QUEUE[mode]
    if action == "cancel":
        _MEM_MATCH_QUEUE["random"] = [e for e in _MEM_MATCH_QUEUE["random"] if e["peerId"] != peer_id]
        _MEM_MATCH_QUEUE["1v1"] = [e for e in _MEM_MATCH_QUEUE["1v1"] if e["peerId"] != peer_id]
        return {"success": True, "protocol": "FastAPI-HTTP2", "status": "cancelled", "queues": {"random": len(_MEM_MATCH_QUEUE["random"]), "1v1": len(_MEM_MATCH_QUEUE["1v1"])}}

    if action == "enqueue":
        _MEM_MATCH_QUEUE[mode] = [e for e in q if e["peerId"] != peer_id]
        idx = next((i for i, e in enumerate(_MEM_MATCH_QUEUE[mode]) if e["peerId"] != peer_id and e["userId"] != user_id), -1)
        if idx == -1 and peer_id != user_id:
            idx = next((i for i, e in enumerate(_MEM_MATCH_QUEUE[mode]) if e["peerId"] != peer_id), -1)
        if idx != -1:
            partner = _MEM_MATCH_QUEUE[mode].pop(idx)
            room_id = _gen_room_id(mode)
            self_u = {"userId": user_id, "peerId": peer_id, "name": name, "avatar": avatar, "rank": rank}
            part_u = {"userId": partner["userId"], "peerId": partner["peerId"], "name": partner["name"], "avatar": partner["avatar"], "rank": partner["rank"]}
            _MEM_MATCHES[room_id] = {"matchId": room_id, "roomId": room_id, "mode": mode, "users": [part_u, self_u], "createdAt": now_ms}
            return {"success": True, "protocol": "FastAPI-HTTP2", "status": "matched", "mode": mode, "matchId": room_id, "roomId": room_id, "partner": part_u, "queues": {"random": len(_MEM_MATCH_QUEUE["random"]), "1v1": len(_MEM_MATCH_QUEUE["1v1"])}}
        _MEM_MATCH_QUEUE[mode].append({"userId": user_id, "peerId": peer_id, "name": name, "avatar": avatar, "rank": rank, "enqueuedAt": now_ms, "lastSeen": now_ms})
        return {"success": True, "protocol": "FastAPI-HTTP2", "status": "waiting", "mode": mode, "queuePosition": len(_MEM_MATCH_QUEUE[mode]), "queues": {"random": len(_MEM_MATCH_QUEUE["random"]), "1v1": len(_MEM_MATCH_QUEUE["1v1"])}}

    if action == "poll":
        for m in _MEM_MATCHES.values():
            if any(u["peerId"] == peer_id for u in m["users"]):
                partner = next((u for u in m["users"] if u["peerId"] != peer_id), m["users"][0])
                return {"success": True, "protocol": "FastAPI-HTTP2", "status": "matched", "mode": m["mode"], "matchId": m["matchId"], "roomId": m["roomId"], "partner": partner, "queues": {"random": len(_MEM_MATCH_QUEUE["random"]), "1v1": len(_MEM_MATCH_QUEUE["1v1"])}}
        for e in q:
            if e["peerId"] == peer_id:
                e["lastSeen"] = now_ms
                return {"success": True, "protocol": "FastAPI-HTTP2", "status": "waiting", "mode": mode, "queuePosition": 1, "queues": {"random": len(_MEM_MATCH_QUEUE["random"]), "1v1": len(_MEM_MATCH_QUEUE["1v1"])}}
        return {"success": True, "protocol": "FastAPI-HTTP2", "status": "expired", "mode": mode, "queues": {"random": len(_MEM_MATCH_QUEUE["random"]), "1v1": len(_MEM_MATCH_QUEUE["1v1"])}}

    raise HTTPException(status_code=400, detail="Unknown match action")
