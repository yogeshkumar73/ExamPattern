"""
Lightweight Python 3D Arena Player Controller & Real-Time Physics Engine.
Uses NumPy + AsyncIO + FastAPI WebSockets for 30Hz authoritative player movement,
pillar/boundary collision resolution, combat hit detection, and AI bot steering.
"""

from __future__ import annotations

import asyncio
import math
import random
import time
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from fastapi import WebSocket

ARENA_RADIUS = 18.5
PLAYER_RADIUS = 0.75
WALK_SPEED = 6.8
RUN_SPEED = 10.6
BLOCK_SPEED = 3.4
DODGE_SPEED = 16.0
DODGE_DURATION_S = 0.28
DODGE_COOLDOWN_S = 0.95
JUMP_VELOCITY = 9.2
GRAVITY = 24.0
MAX_ENERGY = 100.0
ENERGY_REGEN_PER_SEC = 8.0
BLOCK_REDUCTION = 0.70
TICK_HZ = 30
TICK_DT = 1.0 / TICK_HZ

PILLARS_XY = np.array(
    [
        [7.5, 7.5],
        [-7.5, 7.5],
        [7.5, -7.5],
        [-7.5, -7.5],
    ],
    dtype=np.float64,
)
PILLAR_RADIUS = 1.35

SPAWN_POINTS = [
    {"x": 0.0, "z": -11.0, "rotY": 0.0},
    {"x": 0.0, "z": 11.0, "rotY": math.pi},
    {"x": -11.0, "z": 0.0, "rotY": math.pi / 2},
    {"x": 11.0, "z": 0.0, "rotY": -math.pi / 2},
    {"x": -8.0, "z": -8.0, "rotY": math.pi / 4},
    {"x": 8.0, "z": 8.0, "rotY": -3 * math.pi / 4},
]

ATTACK_SPECS: Dict[str, Dict[str, float]] = {
    "punch": {
        "damage": 5.0,
        "cooldown_s": 0.40,
        "range": 2.55,
        "cone_cos": 0.15,
        "energy_gain": 6.0,
        "energy_cost": 0.0,
        "anim_s": 0.26,
    },
    "kick": {
        "damage": 10.0,
        "cooldown_s": 0.70,
        "range": 2.95,
        "cone_cos": 0.25,
        "energy_gain": 10.0,
        "energy_cost": 0.0,
        "anim_s": 0.36,
    },
    "special": {
        "damage": 20.0,
        "cooldown_s": 2.50,
        "range": 4.35,
        "cone_cos": -1.0,
        "energy_gain": 0.0,
        "energy_cost": 40.0,
        "anim_s": 0.52,
    },
}

BOT_CHARACTERS = [
    ("cyber-striker", "Kael Volt (AI)"),
    ("titan-vanguard", "Brutus Core (AI)"),
    ("shadow-ronin", "Vex Kage (AI)"),
    ("nova-spark", "Aria Solaris (AI)"),
]

DIFFICULTY_PROFILES = {
    "beginner": {"aggression": 0.42, "block_prob": 0.12, "speed_mult": 0.78, "attack_cd_mult": 1.45},
    "intermediate": {"aggression": 0.65, "block_prob": 0.25, "speed_mult": 0.92, "attack_cd_mult": 1.1},
    "advanced": {"aggression": 0.80, "block_prob": 0.36, "speed_mult": 1.0, "attack_cd_mult": 0.95},
    "expert": {"aggression": 0.88, "block_prob": 0.45, "speed_mult": 1.04, "attack_cd_mult": 0.88},
    "master": {"aggression": 0.94, "block_prob": 0.52, "speed_mult": 1.06, "attack_cd_mult": 0.82},
    "grandmaster": {"aggression": 0.98, "block_prob": 0.60, "speed_mult": 1.08, "attack_cd_mult": 0.76},
}


def resolve_arena_collisions_np(x: float, z: float) -> Tuple[float, float]:
    """Vectorized NumPy pillar + circular boundary collision resolution."""
    pos = np.array([x, z], dtype=np.float64)
    diffs = pos - PILLARS_XY
    dists = np.linalg.norm(diffs, axis=1)
    min_dist = PILLAR_RADIUS + PLAYER_RADIUS

    for idx in np.where(dists < min_dist)[0]:
        d = dists[idx]
        if d < 1e-4:
            pos[0] = PILLARS_XY[idx, 0] + min_dist
            pos[1] = PILLARS_XY[idx, 1]
        else:
            pos = PILLARS_XY[idx] + (diffs[idx] / d) * min_dist

    max_r = ARENA_RADIUS - PLAYER_RADIUS
    center_dist = float(np.linalg.norm(pos))
    if center_dist > max_r:
        pos *= max_r / center_dist

    return round(float(pos[0]), 4), round(float(pos[1]), 4)


def is_target_in_range(attacker: Dict[str, Any], target: Dict[str, Any], attack_type: str) -> bool:
    if target.get("eliminated") or target.get("hp", 0) <= 0:
        return False
    spec = ATTACK_SPECS[attack_type]
    dx = float(target["x"]) - float(attacker["x"])
    dz = float(target["z"]) - float(attacker["z"])
    dy = abs(float(target["y"]) - float(attacker["y"]))
    if dy > 2.2:
        return False

    dist = math.hypot(dx, dz)
    if dist > spec["range"]:
        return False
    if spec["cone_cos"] <= -0.99 or dist < 0.35:
        return True

    rot_y = float(attacker["rotY"])
    fx = math.sin(rot_y)
    fz = math.cos(rot_y)
    dot = (dx / dist) * fx + (dz / dist) * fz
    return dot >= spec["cone_cos"]


class Arena3DPythonEngine:
    """Manages live 30Hz player control, combat, and AI bot loops over WebSockets."""

    def __init__(self) -> None:
        self.sessions: Dict[str, Dict[str, Any]] = {}
        self.inputs: Dict[str, Dict[str, Dict[str, Any]]] = {}
        self.ws_clients: Dict[str, Dict[str, WebSocket]] = {}
        self._tasks: Dict[str, asyncio.Task] = {}
        self._bot_meta: Dict[str, Dict[str, Dict[str, Any]]] = {}

    def get_stats(self) -> Dict[str, Any]:
        total_sockets = sum(len(m) for m in self.ws_clients.values())
        active_sessions = sum(1 for s in self.sessions.values() if s.get("status") in ("countdown", "active"))
        return {
            "engine": "python-fastapi-numpy",
            "library": "fastapi+numpy+asyncio-websockets",
            "tickHz": TICK_HZ,
            "sessions": len(self.sessions),
            "activeSessions": active_sessions,
            "connectedSockets": total_sockets,
        }

    def create_solo_session(
        self,
        user_id: str,
        name: str,
        character_id: str,
        bot_count: int = 2,
        rules: Optional[Dict[str, Any]] = None,
    ) -> Tuple[str, str, Dict[str, Any]]:
        rules = rules or {}
        team_mode = "team" if rules.get("teamMode") == "team" else "ffa"
        difficulty = str(rules.get("difficulty") or "intermediate")
        if difficulty not in DIFFICULTY_PROFILES:
            difficulty = "intermediate"
        match_duration = max(30, min(900, int(rules.get("matchDurationSeconds") or 180)))
        countdown = max(2, min(30, int(rules.get("countdownSeconds") or 3)))
        starting_hp = float(max(50, min(300, int(rules.get("startingHp") or 100))))
        special_cost = float(max(10, min(100, int(rules.get("specialEnergyCost") or 40))))
        friendly_fire = bool(rules.get("friendlyFire", False))
        clamped_bots = max(1, min(3, int(bot_count)))

        room_id = f"py3d_{int(time.time() * 1000)}_{random.randint(1000, 9999)}"
        player_id = f"p3d_py_{user_id}"

        sp0 = SPAWN_POINTS[0]
        human = {
            "playerId": player_id,
            "userId": user_id,
            "name": name[:28] or "Player",
            "avatar": "",
            "characterId": character_id,
            "team": "alpha" if team_mode == "team" else "solo",
            "isBot": False,
            "status": "ready",
            "ready": True,
            "disconnected": False,
            "x": sp0["x"],
            "y": 0.0,
            "z": sp0["z"],
            "vx": 0.0,
            "vy": 0.0,
            "vz": 0.0,
            "rotY": sp0["rotY"],
            "hp": starting_hp,
            "maxHp": starting_hp,
            "energy": MAX_ENERGY,
            "maxEnergy": MAX_ENERGY,
            "isBlocking": False,
            "isSprinting": False,
            "action": "idle",
            "actionUntil": 0,
            "kills": 0,
            "damageDealt": 0.0,
            "eliminated": False,
            "eliminatedAt": None,
            "_lastAttack": {"punch": 0.0, "kick": 0.0, "special": 0.0},
            "_lastDodge": 0.0,
            "_dodgeUntil": 0.0,
            "_dodgeDir": (0.0, 1.0),
        }

        players = [human]
        bot_pool = [b for b in BOT_CHARACTERS if b[0] != character_id]
        self._bot_meta[room_id] = {}

        for i in range(clamped_bots):
            b_char, b_name = bot_pool[i % len(bot_pool)]
            sp = SPAWN_POINTS[(i + 1) % len(SPAWN_POINTS)]
            bid = f"bot_{i + 1}"
            players.append(
                {
                    "playerId": bid,
                    "userId": bid,
                    "name": b_name,
                    "avatar": "",
                    "characterId": b_char,
                    "team": ("beta" if i % 2 == 0 else "alpha") if team_mode == "team" else "solo",
                    "isBot": True,
                    "status": "ready",
                    "ready": True,
                    "disconnected": False,
                    "x": sp["x"],
                    "y": 0.0,
                    "z": sp["z"],
                    "vx": 0.0,
                    "vy": 0.0,
                    "vz": 0.0,
                    "rotY": sp["rotY"],
                    "hp": starting_hp,
                    "maxHp": starting_hp,
                    "energy": MAX_ENERGY,
                    "maxEnergy": MAX_ENERGY,
                    "isBlocking": False,
                    "isSprinting": False,
                    "action": "idle",
                    "actionUntil": 0,
                    "kills": 0,
                    "damageDealt": 0.0,
                    "eliminated": False,
                    "eliminatedAt": None,
                    "_lastAttack": {"punch": 0.0, "kick": 0.0, "special": 0.0},
                    "_lastDodge": 0.0,
                    "_dodgeUntil": 0.0,
                    "_dodgeDir": (0.0, 1.0),
                }
            )
            self._bot_meta[room_id][bid] = {
                "strafeDir": 1.0 if i % 2 == 0 else -1.0,
                "nextDecisionAt": 0.0,
            }

        session = {
            "roomId": room_id,
            "roomCode": "PY-LIVE",
            "isPrivate": True,
            "hostPlayerId": player_id,
            "status": "countdown",
            "countdownSeconds": countdown,
            "matchTimerSeconds": match_duration,
            "maxPlayers": clamped_bots + 1,
            "minPlayers": 2,
            "players": players,
            "spectatorCount": 0,
            "winnerId": None,
            "winnerName": None,
            "winnerTeam": None,
            "isDraw": False,
            "winReason": None,
            "rules": {
                "teamMode": team_mode,
                "difficulty": difficulty,
                "matchDurationSeconds": match_duration,
                "countdownSeconds": countdown,
                "maxPlayers": clamped_bots + 1,
                "startingHp": int(starting_hp),
                "friendlyFire": friendly_fire,
                "specialEnergyCost": int(special_cost),
                "allowBots": True,
            },
            "paused": False,
            "_lastSecTick": time.monotonic(),
            "_startedAt": None,
        }
        self.sessions[room_id] = session
        self.inputs[room_id] = {}
        self.ws_clients[room_id] = {}
        self._ensure_loop(room_id)
        return room_id, player_id, self.serialize_session(session)

    def serialize_session(self, session: Dict[str, Any]) -> Dict[str, Any]:
        return {
            "roomId": session["roomId"],
            "roomCode": session["roomCode"],
            "isPrivate": session["isPrivate"],
            "hostPlayerId": session["hostPlayerId"],
            "status": session["status"],
            "countdownSeconds": session["countdownSeconds"],
            "matchTimerSeconds": session["matchTimerSeconds"],
            "maxPlayers": session["maxPlayers"],
            "minPlayers": session["minPlayers"],
            "spectatorCount": session["spectatorCount"],
            "winnerId": session["winnerId"],
            "winnerName": session["winnerName"],
            "winnerTeam": session["winnerTeam"],
            "isDraw": session["isDraw"],
            "winReason": session["winReason"],
            "rules": session["rules"],
            "players": [
                {k: v for k, v in p.items() if not k.startswith("_")}
                for p in session["players"]
            ],
        }

    def _ensure_loop(self, room_id: str) -> None:
        existing = self._tasks.get(room_id)
        if existing and not existing.done():
            return
        try:
            loop = asyncio.get_running_loop()
            self._tasks[room_id] = loop.create_task(self._run_loop(room_id))
        except RuntimeError:
            pass

    def register_ws(self, room_id: str, player_id: str, ws: WebSocket) -> None:
        self.ws_clients.setdefault(room_id, {})[player_id] = ws
        if room_id in self.sessions:
            self._ensure_loop(room_id)

    def unregister_ws(self, room_id: str, player_id: str) -> None:
        clients = self.ws_clients.get(room_id)
        if clients:
            clients.pop(player_id, None)
        if not clients and room_id in self.sessions:
            # Auto-clean solo room when disconnected
            if room_id.startswith("py3d_"):
                self.stop_session(room_id)

    def stop_session(self, room_id: str) -> None:
        task = self._tasks.pop(room_id, None)
        if task and not task.done():
            task.cancel()
        self.sessions.pop(room_id, None)
        self.inputs.pop(room_id, None)
        self.ws_clients.pop(room_id, None)
        self._bot_meta.pop(room_id, None)

    def set_paused(self, room_id: str, paused: bool) -> None:
        session = self.sessions.get(room_id)
        if session:
            session["paused"] = paused

    def update_player_input(self, room_id: str, player_id: str, data: Dict[str, Any]) -> None:
        room_inputs = self.inputs.setdefault(room_id, {})
        room_inputs[player_id] = {
            "ix": max(-1.0, min(1.0, float(data.get("ix", 0.0)))),
            "iz": max(-1.0, min(1.0, float(data.get("iz", 0.0)))),
            "yaw": float(data.get("yaw", 0.0)),
            "sprint": bool(data.get("sprint", False)),
            "block": bool(data.get("block", False)),
            "seq": int(data.get("seq", 0)),
        }

    async def handle_player_action(self, room_id: str, player_id: str, action: str, data: Dict[str, Any]) -> None:
        session = self.sessions.get(room_id)
        if not session or session["status"] != "active" or session.get("paused"):
            return
        player = next((p for p in session["players"] if p["playerId"] == player_id), None)
        if not player or player["eliminated"] or player["hp"] <= 0:
            return

        now_mono = time.monotonic()
        now_ms = int(time.time() * 1000)

        if action == "jump":
            if player["y"] <= 0.06:
                player["vy"] = JUMP_VELOCITY
                await self._broadcast_ws(room_id, {"type": "sfx", "key": "jump", "characterId": player["characterId"], "x": player["x"], "z": player["z"]})
            return

        if action == "dodge":
            if now_mono - player["_lastDodge"] < DODGE_COOLDOWN_S:
                return
            player["_lastDodge"] = now_mono
            player["_dodgeUntil"] = now_mono + DODGE_DURATION_S
            rot_y = float(data.get("rotY", player["rotY"]))
            player["rotY"] = rot_y
            player["_dodgeDir"] = (math.sin(rot_y), math.cos(rot_y))
            player["action"] = "dodge"
            player["actionUntil"] = now_ms + int(DODGE_DURATION_S * 1000)
            await self._broadcast_ws(room_id, {"type": "sfx", "key": "dodge", "characterId": player["characterId"], "x": player["x"], "z": player["z"]})
            return

        if action in ATTACK_SPECS:
            if "rotY" in data:
                player["rotY"] = float(data["rotY"])
            await self._execute_attack(session, player, action, now_mono, now_ms)

    async def _execute_attack(
        self,
        session: Dict[str, Any],
        attacker: Dict[str, Any],
        attack_type: str,
        now_mono: float,
        now_ms: int,
    ) -> None:
        room_id = session["roomId"]
        spec = ATTACK_SPECS[attack_type]
        if now_mono - attacker["_lastAttack"][attack_type] < spec["cooldown_s"]:
            return

        energy_cost = float(session["rules"]["specialEnergyCost"]) if attack_type == "special" else spec["energy_cost"]
        if attacker["energy"] < energy_cost:
            return

        attacker["_lastAttack"][attack_type] = now_mono
        attacker["energy"] = max(0.0, round(attacker["energy"] - energy_cost, 1))
        attacker["isBlocking"] = False
        attacker["action"] = attack_type
        attacker["actionUntil"] = now_ms + int(spec["anim_s"] * 1000)

        await self._broadcast_ws(
            room_id,
            {
                "type": "attack_fx",
                "payload": {
                    "attackerId": attacker["playerId"],
                    "characterId": attacker["characterId"],
                    "x": attacker["x"],
                    "y": attacker["y"],
                    "z": attacker["z"],
                    "rotY": attacker["rotY"],
                    "attackType": attack_type,
                },
            },
        )

        team_mode = session["rules"]["teamMode"]
        friendly_fire = session["rules"]["friendlyFire"]

        for target in session["players"]:
            if target["playerId"] == attacker["playerId"]:
                continue
            if team_mode == "team" and not friendly_fire and target["team"] == attacker["team"]:
                continue
            if not is_target_in_range(attacker, target, attack_type):
                continue

            blocked = bool(target["isBlocking"])
            raw_dmg = spec["damage"]
            dmg = round(raw_dmg * (1.0 - BLOCK_REDUCTION) if blocked else raw_dmg, 1)
            target["hp"] = max(0.0, round(target["hp"] - dmg, 1))
            attacker["damageDealt"] = round(attacker["damageDealt"] + dmg, 1)
            if spec["energy_gain"] > 0:
                attacker["energy"] = min(MAX_ENERGY, round(attacker["energy"] + spec["energy_gain"], 1))

            eliminated_now = target["hp"] <= 0
            hit_ev = {
                "id": f"pyhit_{now_ms}_{random.randint(100, 999)}",
                "attackerId": attacker["playerId"],
                "attackerName": attacker["name"],
                "attackerCharacterId": attacker["characterId"],
                "targetId": target["playerId"],
                "targetName": target["name"],
                "targetCharacterId": target["characterId"],
                "attackType": attack_type,
                "damage": dmg,
                "blocked": blocked,
                "x": target["x"],
                "y": target["y"] + 1.25,
                "z": target["z"],
                "eliminated": eliminated_now,
                "timestamp": now_ms,
            }
            await self._broadcast_ws(room_id, {"type": "hit", "payload": hit_ev})

            if eliminated_now:
                target["hp"] = 0.0
                target["eliminated"] = True
                target["status"] = "eliminated"
                target["isBlocking"] = False
                target["action"] = "defeat"
                target["actionUntil"] = now_ms + 60000
                target["eliminatedAt"] = now_ms
                attacker["kills"] += 1
                await self._broadcast_ws(
                    room_id,
                    {
                        "type": "elimination",
                        "payload": {
                            "attackerId": attacker["playerId"],
                            "attackerName": attacker["name"],
                            "targetId": target["playerId"],
                            "targetName": target["name"],
                            "targetCharacterId": target["characterId"],
                            "timestamp": now_ms,
                        },
                    },
                )
            else:
                target["action"] = "block" if blocked else "hit"
                target["actionUntil"] = now_ms + 220

        await self._check_match_end(session)

    async def _check_match_end(self, session: Dict[str, Any], timer_expired: bool = False) -> None:
        if session["status"] == "finished":
            return

        players = session["players"]
        team_mode = session["rules"]["teamMode"]
        alive = [p for p in players if not p["eliminated"] and p["hp"] > 0]

        should_finish = timer_expired or len(alive) <= 1
        if team_mode == "team" and not should_finish:
            alpha_alive = any(p["team"] == "alpha" for p in alive)
            beta_alive = any(p["team"] == "beta" for p in alive)
            if not alpha_alive or not beta_alive:
                should_finish = True

        if not should_finish:
            return

        winner_id = None
        winner_name = None
        winner_team = None
        is_draw = False
        reason = "last_standing"

        if len(alive) == 0:
            is_draw = True
            reason = "mutual_elimination"
        elif team_mode == "team":
            alpha_alive = [p for p in alive if p["team"] == "alpha"]
            beta_alive = [p for p in alive if p["team"] == "beta"]
            if alpha_alive and not beta_alive:
                winner_team = "alpha"
                winner_name = "Team Alpha"
                winner_id = max([p for p in players if p["team"] == "alpha"], key=lambda x: (x["kills"], x["damageDealt"]))["playerId"]
                reason = "team_last_standing"
            elif beta_alive and not alpha_alive:
                winner_team = "beta"
                winner_name = "Team Beta"
                winner_id = max([p for p in players if p["team"] == "beta"], key=lambda x: (x["kills"], x["damageDealt"]))["playerId"]
                reason = "team_last_standing"
            else:
                ahp = sum(p["hp"] for p in alpha_alive)
                bhp = sum(p["hp"] for p in beta_alive)
                ak = sum(p["kills"] for p in players if p["team"] == "alpha")
                bk = sum(p["kills"] for p in players if p["team"] == "beta")
                if ahp == bhp and ak == bk:
                    is_draw = True
                    reason = "timer_draw"
                else:
                    winner_team = "alpha" if (ahp > bhp or (ahp == bhp and ak > bk)) else "beta"
                    winner_name = "Team Alpha" if winner_team == "alpha" else "Team Beta"
                    winner_id = max([p for p in players if p["team"] == winner_team], key=lambda x: (x["kills"], x["hp"]))["playerId"]
                    reason = "team_highest_hp" if ahp != bhp else "team_kill_tiebreaker"
        elif len(alive) == 1:
            winner_id = alive[0]["playerId"]
            winner_name = alive[0]["name"]
            winner_team = "solo"
            reason = "last_standing"
        else:
            ranked = sorted(alive, key=lambda p: (-p["hp"], -p["kills"], -p["damageDealt"]))
            if ranked[0]["hp"] == ranked[1]["hp"] and ranked[0]["kills"] == ranked[1]["kills"]:
                is_draw = True
                reason = "timer_draw"
            else:
                winner_id = ranked[0]["playerId"]
                winner_name = ranked[0]["name"]
                winner_team = "solo"
                reason = "highest_hp" if ranked[0]["hp"] != ranked[1]["hp"] else "kill_tiebreaker"

        session["status"] = "finished"
        session["winnerId"] = winner_id
        session["winnerName"] = winner_name
        session["winnerTeam"] = winner_team
        session["isDraw"] = is_draw
        session["winReason"] = reason

        duration_s = max(1, int(time.monotonic() - (session.get("_startedAt") or time.monotonic())))
        sorted_players = sorted(
            players,
            key=lambda p: (
                0 if (team_mode == "team" and winner_team and p["team"] == winner_team) else 1,
                0 if p["playerId"] == winner_id else 1,
                1 if p["eliminated"] else 0,
                -p["hp"],
                -p["kills"],
            ),
        )

        rankings = []
        for idx, p in enumerate(sorted_players):
            is_winner = not is_draw and (
                p["team"] == winner_team if team_mode == "team" else p["playerId"] == winner_id
            )
            rankings.append(
                {
                    "playerId": p["playerId"],
                    "userId": p["userId"],
                    "name": p["name"],
                    "characterId": p["characterId"],
                    "team": p.get("team", "solo"),
                    "isBot": p["isBot"],
                    "placement": idx + 1,
                    "score": round(p["kills"] * 120 + p["damageDealt"] * 1.5 + p["hp"] * 2 + (200 if is_winner else 0)),
                    "kills": p["kills"],
                    "damageDealt": round(p["damageDealt"]),
                    "hpRemaining": p["hp"],
                    "eliminated": p["eliminated"],
                    "xpGained": (110 + p["kills"] * 30) if is_winner else (40 + p["kills"] * 20),
                    "coinsGained": (50 + p["kills"] * 15) if is_winner else (15 + p["kills"] * 5),
                }
            )

        summary = {
            "roomId": session["roomId"],
            "mode": "offline",
            "teamMode": team_mode,
            "winnerId": winner_id,
            "winnerName": winner_name,
            "winnerTeam": winner_team,
            "isDraw": is_draw,
            "reason": reason,
            "durationSeconds": duration_s,
            "rankings": rankings,
        }
        await self._broadcast_ws(session["roomId"], {"type": "match_end", "payload": summary, "room": self.serialize_session(session)})

    async def _broadcast_ws(self, room_id: str, msg: Dict[str, Any]) -> None:
        clients = self.ws_clients.get(room_id)
        if not clients:
            return
        dead: List[str] = []
        for pid, ws in list(clients.items()):
            try:
                await ws.send_json(msg)
            except Exception:
                dead.append(pid)
        for pid in dead:
            clients.pop(pid, None)

    async def _run_loop(self, room_id: str) -> None:
        try:
            while room_id in self.sessions:
                t0 = time.monotonic()
                session = self.sessions.get(room_id)
                if not session or session["status"] == "finished":
                    break

                if not session.get("paused"):
                    await self._step_session(session, t0)

                await self._broadcast_ws(
                    room_id,
                    {"type": "state_tick", "room": self.serialize_session(session)},
                )

                elapsed = time.monotonic() - t0
                await asyncio.sleep(max(0.004, TICK_DT - elapsed))
        except asyncio.CancelledError:
            pass

    async def _step_session(self, session: Dict[str, Any], now_mono: float) -> None:
        now_ms = int(time.time() * 1000)

        if session["status"] == "countdown":
            if now_mono - session["_lastSecTick"] >= 1.0:
                session["_lastSecTick"] = now_mono
                session["countdownSeconds"] -= 1
                if session["countdownSeconds"] <= 0:
                    session["status"] = "active"
                    session["_startedAt"] = now_mono
                    await self._broadcast_ws(session["roomId"], {"type": "match_start", "room": self.serialize_session(session)})
                else:
                    await self._broadcast_ws(session["roomId"], {"type": "countdown", "seconds": session["countdownSeconds"]})
            return

        if session["status"] != "active":
            return

        if now_mono - session["_lastSecTick"] >= 1.0:
            session["_lastSecTick"] = now_mono
            session["matchTimerSeconds"] = max(0, session["matchTimerSeconds"] - 1)
            if session["matchTimerSeconds"] <= 0:
                await self._check_match_end(session, timer_expired=True)
                return

        room_id = session["roomId"]
        room_inputs = self.inputs.get(room_id, {})
        diff_profile = DIFFICULTY_PROFILES.get(session["rules"]["difficulty"], DIFFICULTY_PROFILES["intermediate"])

        # Step human players from live input vector
        for p in session["players"]:
            if p["isBot"] or p["eliminated"] or p["hp"] <= 0:
                continue

            p["energy"] = min(MAX_ENERGY, round(p["energy"] + ENERGY_REGEN_PER_SEC * TICK_DT, 2))
            inp = room_inputs.get(p["playerId"]) or {"ix": 0.0, "iz": 0.0, "yaw": 0.0, "sprint": False, "block": False}

            is_blocking = bool(inp["block"])
            is_sprinting = bool(inp["sprint"]) and not is_blocking

            if now_mono < p["_dodgeUntil"]:
                dx, dz = p["_dodgeDir"]
                p["vx"] = dx * DODGE_SPEED
                p["vz"] = dz * DODGE_SPEED
            else:
                ix = float(inp["ix"])
                iz = float(inp["iz"])
                mag = math.hypot(ix, iz)
                if mag > 0.05:
                    nx = ix / mag
                    nz = iz / mag
                    yaw = float(inp["yaw"])
                    wx = nz * math.sin(yaw) - nx * math.cos(yaw)
                    wz = nz * math.cos(yaw) + nx * math.sin(yaw)
                    spd = BLOCK_SPEED if is_blocking else (RUN_SPEED if is_sprinting else WALK_SPEED)
                    p["vx"] = wx * spd
                    p["vz"] = wz * spd
                    p["rotY"] = math.atan2(wx, wz)
                else:
                    # Smooth velocity damping for fluid feel
                    p["vx"] *= 0.65
                    p["vz"] *= 0.65

            nx, nz = resolve_arena_collisions_np(p["x"] + p["vx"] * TICK_DT, p["z"] + p["vz"] * TICK_DT)
            p["x"], p["z"] = nx, nz

            p["vy"] -= GRAVITY * TICK_DT
            p["y"] += p["vy"] * TICK_DT
            if p["y"] <= 0.0:
                p["y"] = 0.0
                p["vy"] = 0.0

            p["isBlocking"] = is_blocking and now_ms > p["actionUntil"]
            p["isSprinting"] = is_sprinting
            if now_ms > p["actionUntil"]:
                if p["isBlocking"]:
                    p["action"] = "block"
                elif p["y"] > 0.12:
                    p["action"] = "jump"
                elif math.hypot(p["vx"], p["vz"]) > 0.45:
                    p["action"] = "run" if is_sprinting else "walk"
                else:
                    p["action"] = "idle"

        # Step AI bots with NumPy-guided steering and tactical combat
        alive = [p for p in session["players"] if not p["eliminated"] and p["hp"] > 0]
        bot_meta_map = self._bot_meta.get(room_id, {})
        team_mode = session["rules"]["teamMode"]

        for bot in session["players"]:
            if not bot["isBot"] or bot["eliminated"] or bot["hp"] <= 0:
                continue

            bot["energy"] = min(MAX_ENERGY, round(bot["energy"] + ENERGY_REGEN_PER_SEC * TICK_DT, 2))
            targets = [t for t in alive if t["playerId"] != bot["playerId"] and (team_mode != "team" or t["team"] != bot["team"])]
            if not targets:
                continue

            nearest = min(targets, key=lambda t: math.hypot(t["x"] - bot["x"], t["z"] - bot["z"]))
            dx = nearest["x"] - bot["x"]
            dz = nearest["z"] - bot["z"]
            dist = math.hypot(dx, dz)
            bot["rotY"] = math.atan2(dx, dz)

            meta = bot_meta_map.setdefault(bot["playerId"], {"strafeDir": 1.0, "nextDecisionAt": 0.0})
            if now_mono > meta["nextDecisionAt"]:
                meta["nextDecisionAt"] = now_mono + random.uniform(0.45, 0.9)
                if random.random() < 0.28:
                    meta["strafeDir"] *= -1.0
                enemy_attacking = nearest["action"] in ("punch", "kick", "special")
                bot["isBlocking"] = dist < 3.4 and enemy_attacking and random.random() < diff_profile["block_prob"]

            if dist > 2.35:
                spd = (RUN_SPEED * 0.88 if dist > 5.8 else WALK_SPEED) * diff_profile["speed_mult"]
                nx, nz = resolve_arena_collisions_np(
                    bot["x"] + (dx / max(0.01, dist)) * spd * TICK_DT,
                    bot["z"] + (dz / max(0.01, dist)) * spd * TICK_DT,
                )
                bot["x"], bot["z"] = nx, nz
                if now_ms > bot["actionUntil"]:
                    bot["action"] = "run" if spd > 7.2 else "walk"
            else:
                sx = (-dz / max(0.01, dist)) * meta["strafeDir"] * 3.1
                sz = (dx / max(0.01, dist)) * meta["strafeDir"] * 3.1
                nx, nz = resolve_arena_collisions_np(bot["x"] + sx * TICK_DT, bot["z"] + sz * TICK_DT)
                bot["x"], bot["z"] = nx, nz

                if not bot["isBlocking"] and random.random() < diff_profile["aggression"]:
                    sp_cost = float(session["rules"]["specialEnergyCost"])
                    cd_m = diff_profile["attack_cd_mult"]
                    if bot["energy"] >= sp_cost and (now_mono - bot["_lastAttack"]["special"]) >= 2.8 * cd_m and random.random() < 0.32:
                        await self._execute_attack(session, bot, "special", now_mono, now_ms)
                    elif (now_mono - bot["_lastAttack"]["kick"]) >= 0.95 * cd_m and random.random() < 0.45:
                        await self._execute_attack(session, bot, "kick", now_mono, now_ms)
                    elif (now_mono - bot["_lastAttack"]["punch"]) >= 0.55 * cd_m:
                        await self._execute_attack(session, bot, "punch", now_mono, now_ms)
                elif now_ms > bot["actionUntil"]:
                    bot["action"] = "block" if bot["isBlocking"] else "idle"


arena_3d_engine = Arena3DPythonEngine()
