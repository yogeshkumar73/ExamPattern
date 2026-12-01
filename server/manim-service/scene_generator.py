"""
Lightweight LLM + Deterministic Storyboard & Manim Code Generator.
Uses local Ollama lightweight model (qwen3:4b by default) with automatic fallback
and strict AST safety validation for Manim Scene scripts (no LaTeX required).
"""

import ast
import json
import os
import re
from typing import Any, Dict, List, Optional, Tuple
import requests


OLLAMA_URL = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434")
LIGHTWEIGHT_MODEL = os.getenv("MANIM_LIGHTWEIGHT_MODEL", "qwen3:4b")

DISALLOWED_MODULES = {
    "os", "sys", "subprocess", "shutil", "socket", "http", "urllib",
    "requests", "httpx", "pathlib", "ctypes", "importlib", "pty", "multiprocessing",
}
DISALLOWED_CALLS = {"eval", "exec", "compile", "__import__", "open", "input"}

ACCENT_PALETTE = ["#38BDF8", "#A855F7", "#34D399", "#F59E0B"]


def _wrap_text(text: str, max_chars: int = 52) -> str:
    words = re.sub(r"\s+", " ", str(text or "")).strip().split(" ")
    lines: List[str] = []
    cur: List[str] = []
    for w in words:
        if not w:
            continue
        candidate = (" ".join(cur + [w])).strip()
        if len(candidate) > max_chars and cur:
            lines.append(" ".join(cur))
            cur = [w]
        else:
            cur.append(w)
    if cur:
        lines.append(" ".join(cur))
    return "\n".join(lines[:3])


def _clean_line(text: str, max_len: int = 110) -> str:
    cleaned = re.sub(r"\s+", " ", str(text or "")).strip()
    if len(cleaned) > max_len:
        return cleaned[: max_len - 3].rstrip() + "..."
    return cleaned


def _extract_json_block(raw: str) -> Optional[Dict[str, Any]]:
    if not raw:
        return None
    # Strip <think>...</think> if emitted by reasoning models
    no_think = re.sub(r"<think>[\s\S]*?</think>", "", raw, flags=re.IGNORECASE).strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", no_think)
    candidate = fence.group(1).strip() if fence else no_think
    start = candidate.find("{")
    end = candidate.rfind("}")
    if start == -1 or end == -1 or end <= start:
        return None
    try:
        parsed = json.loads(candidate[start : end + 1])
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None


def check_ollama_available() -> Dict[str, Any]:
    try:
        res = requests.get(f"{OLLAMA_URL}/api/tags", timeout=1.5)
        if res.status_code == 200:
            models = [m.get("name", "") for m in res.json().get("models", [])]
            chosen = LIGHTWEIGHT_MODEL
            if models and chosen not in models:
                qwen_models = [m for m in models if "qwen" in m.lower() or "mini" in m.lower() or "3b" in m.lower() or "4b" in m.lower()]
                chosen = qwen_models[0] if qwen_models else models[0]
            return {"available": True, "model": chosen, "models": models}
    except Exception:
        pass
    return {"available": False, "model": None, "models": []}


def call_lightweight_llm_storyboard(
    source_text: str,
    title: str = "",
    style: str = "concept-flow",
) -> Tuple[Optional[Dict[str, Any]], str]:
    """Use local lightweight Ollama model (qwen3:4b) to structure PDF content into Manim storyboard JSON."""
    status = check_ollama_available()
    if not status["available"] or not status["model"]:
        return None, "deterministic-parser"

    model_name = status["model"]
    excerpt = re.sub(r"\s+", " ", source_text).strip()[:4500]
    system_msg = (
        "You convert student PDF notes into concise, accurate educational animation storyboards. "
        "Return ONLY valid JSON with no markdown or commentary. Use plain Unicode symbols (like x^2, ->, pi, sum), NOT LaTeX commands."
    )
    user_msg = (
        f"Topic hint: {title or 'Auto-detect from notes'}\n"
        f"Animation style: {style}\n"
        f"PDF Content:\n{excerpt}\n\n"
        "Output strict JSON matching:\n"
        "{\n"
        '  "topicTitle": "Short clear title (<= 48 chars)",\n'
        '  "summary": "One crisp takeaway sentence (<= 110 chars)",\n'
        '  "scenes": [\n'
        "    {\n"
        '      "heading": "Slide 1 heading (<= 40 chars)",\n'
        '      "bullets": ["Point 1 (<= 75 chars)", "Point 2 (<= 75 chars)", "Point 3 (<= 75 chars)"],\n'
        '      "formulaOrCode": "Optional short formula or key expression (<= 55 chars, or empty string)",\n'
        '      "diagramNodes": ["Step A", "Step B", "Step C"]\n'
        "    }\n"
        "  ]\n"
        "}\n"
        "Create 3 educational scenes covering the main ideas accurately."
    )

    try:
        payload = {
            "model": model_name,
            "messages": [
                {"role": "system", "content": system_msg},
                {"role": "user", "content": user_msg},
            ],
            "stream": False,
            "think": False,
            "format": "json",
            "options": {
                "temperature": 0.2,
                "num_predict": 850,
            },
        }
        res = requests.post(f"{OLLAMA_URL}/api/chat", json=payload, timeout=60.0)
        if res.status_code == 200:
            content = res.json().get("message", {}).get("content", "")
            parsed = _extract_json_block(content)
            if parsed and isinstance(parsed.get("scenes"), list) and len(parsed["scenes"]) > 0:
                return parsed, f"ollama:{model_name}"
    except Exception:
        pass

    return None, "deterministic-parser"


def extract_fallback_storyboard(
    source_text: str,
    title: str = "",
    style: str = "concept-flow",
) -> Dict[str, Any]:
    """Deterministic fallback parser when Ollama is unavailable."""
    raw_lines = [ln.strip() for ln in source_text.splitlines() if ln.strip() and not ln.strip().startswith("[Page ")]
    sentences: List[str] = []
    for ln in raw_lines:
        clean = re.sub(r"^[•\-\*\d\.\)\s]+", "", ln).strip()
        if len(clean) >= 12:
            sentences.append(_clean_line(clean, 85))

    if not sentences:
        sentences = [
            "Uploaded study material structured into visual concepts",
            "Break complex theory into step-by-step mental models",
            "Connect core definitions, formulas, and practical outputs",
        ]

    topic_title = _clean_line(title or sentences[0], 46)
    summary = _clean_line(sentences[min(1, len(sentences) - 1)], 105)

    # Detect any equation-like line for formula highlight
    formula_line = ""
    for ln in raw_lines:
        if any(sym in ln for sym in ["=", "->", "=>", "O(", "+", "/"]) and len(ln) <= 65:
            formula_line = _clean_line(ln, 58)
            break

    scenes: List[Dict[str, Any]] = []
    chunk_size = max(2, (len(sentences) + 2) // 3)
    headings = [
        "Core Foundations & Overview",
        "Mechanism & Visual Flow",
        "Key Takeaways & Exam Summary",
    ]
    for idx in range(3):
        slice_items = sentences[idx * chunk_size : (idx + 1) * chunk_size][:3]
        if not slice_items:
            slice_items = sentences[: min(3, len(sentences))]
        nodes = [
            _clean_line(item.split(":")[0][:22], 22)
            for item in slice_items[:3]
        ]
        if len(nodes) < 2:
            nodes = ["Input Concepts", "Core Process", "Key Result"]
        scenes.append({
            "heading": headings[idx],
            "bullets": slice_items,
            "formulaOrCode": formula_line if idx == 1 else "",
            "diagramNodes": nodes,
        })

    return {
        "topicTitle": topic_title,
        "summary": summary,
        "style": style,
        "scenes": scenes,
    }


def normalize_storyboard(raw_board: Dict[str, Any], title: str, style: str) -> Dict[str, Any]:
    topic_title = _clean_line(raw_board.get("topicTitle") or title or "Visual Concept Lesson", 48)
    summary = _clean_line(raw_board.get("summary") or "Interactive Manim concept breakdown from student notes", 110)
    raw_scenes = raw_board.get("scenes") or []

    scenes: List[Dict[str, Any]] = []
    for idx, sc in enumerate(raw_scenes[:4]):
        if not isinstance(sc, dict):
            continue
        heading = _clean_line(sc.get("heading") or f"Concept {idx + 1}", 42)
        bullets = [
            _clean_line(b, 80)
            for b in (sc.get("bullets") or [])
            if isinstance(b, str) and b.strip()
        ][:4]
        if not bullets:
            bullets = ["Key concept extracted from your study document"]
        formula = _clean_line(sc.get("formulaOrCode") or "", 60)
        nodes = [
            _clean_line(n, 24)
            for n in (sc.get("diagramNodes") or [])
            if isinstance(n, str) and n.strip()
        ][:4]
        if len(nodes) < 2:
            nodes = ["Concept", "Method", "Outcome"]
        scenes.append({
            "heading": heading,
            "bullets": bullets,
            "formulaOrCode": formula,
            "diagramNodes": nodes,
            "accentColor": ACCENT_PALETTE[idx % len(ACCENT_PALETTE)],
        })

    if not scenes:
        return extract_fallback_storyboard(summary, topic_title, style)

    return {
        "topicTitle": topic_title,
        "summary": summary,
        "style": style,
        "scenes": scenes,
    }


def build_manim_script_from_storyboard(storyboard: Dict[str, Any]) -> str:
    """Generate a clean, reliable, LaTeX-free Manim Python Scene script from storyboard JSON."""
    serialized = json.dumps(storyboard, ensure_ascii=False, indent=2)
    return f'''from manim import *

STORYBOARD = {serialized}


def wrap_label(text: str, max_chars: int = 48) -> str:
    words = str(text or "").split()
    lines, cur = [], []
    for w in words:
        cand = " ".join(cur + [w])
        if len(cand) > max_chars and cur:
            lines.append(" ".join(cur))
            cur = [w]
        else:
            cur.append(w)
    if cur:
        lines.append(" ".join(cur))
    return "\\n".join(lines[:3])


class GeneratedLessonScene(Scene):
    def construct(self):
        self.camera.background_color = "#0B1120"

        # 1. Intro Title Card
        badge = RoundedRectangle(
            corner_radius=0.18, width=4.4, height=0.52,
            color="#38BDF8", fill_color="#0F172A", fill_opacity=0.95
        ).shift(UP * 2.1)
        badge_txt = Text("AURA MANIM STUDY VIDEO", font_size=18, color="#38BDF8", weight=BOLD).move_to(badge)

        title = Text(
            wrap_label(STORYBOARD.get("topicTitle", "Study Visualization"), 32),
            font_size=40,
            color=WHITE,
            weight=BOLD,
        ).shift(UP * 0.6)

        summary = Text(
            wrap_label(STORYBOARD.get("summary", ""), 56),
            font_size=22,
            color="#CBD5E1",
        ).next_to(title, DOWN, buff=0.55)

        accent_line = Line(LEFT * 4.5, RIGHT * 4.5, color="#818CF8", stroke_width=4).next_to(title, DOWN, buff=0.22)

        self.play(FadeIn(badge), FadeIn(badge_txt), run_time=0.6)
        self.play(Write(title), Create(accent_line), run_time=1.0)
        self.play(FadeIn(summary, shift=UP * 0.2), run_time=0.8)
        self.wait(1.4)
        self.play(FadeOut(VGroup(badge, badge_txt, title, accent_line, summary)), run_time=0.6)

        # 2. Animated Concept & Flow Scenes
        scenes = STORYBOARD.get("scenes", [])
        for idx, sc in enumerate(scenes):
            accent = sc.get("accentColor", "#38BDF8")
            step_tag = Text(f"PART {{idx + 1}}", font_size=18, color=accent, weight=BOLD).to_corner(UL, buff=0.45)
            heading = Text(
                wrap_label(sc.get("heading", f"Section {{idx + 1}}"), 40),
                font_size=32,
                color=WHITE,
                weight=BOLD,
            ).to_edge(UP, buff=0.55)
            header_rule = Line(LEFT * 5.8, RIGHT * 5.8, color=accent, stroke_width=2.5).next_to(heading, DOWN, buff=0.18)

            self.play(FadeIn(step_tag), Write(heading), Create(header_rule), run_time=0.75)

            # Animated Diagram Flow Row
            nodes = sc.get("diagramNodes", [])[:4]
            node_groups = VGroup()
            arrows = VGroup()
            for n_label in nodes:
                box = RoundedRectangle(
                    corner_radius=0.16,
                    width=2.8,
                    height=0.88,
                    color=accent,
                    fill_color="#1E293B",
                    fill_opacity=0.95,
                    stroke_width=2.2,
                )
                lbl = Text(wrap_label(n_label, 18), font_size=17, color=WHITE, weight=BOLD).move_to(box)
                node_groups.add(VGroup(box, lbl))

            if len(node_groups) > 0:
                node_groups.arrange(RIGHT, buff=0.65).next_to(header_rule, DOWN, buff=0.42)
                if node_groups.width > 12.2:
                    node_groups.scale_to_fit_width(12.2)
                for k in range(len(node_groups) - 1):
                    arr = Arrow(
                        node_groups[k].get_right(),
                        node_groups[k + 1].get_left(),
                        buff=0.08,
                        color=accent,
                        stroke_width=3,
                        max_tip_length_to_length_ratio=0.18,
                    )
                    arrows.add(arr)

                for k, ng in enumerate(node_groups):
                    self.play(FadeIn(ng, scale=0.92), run_time=0.35)
                    if k < len(arrows):
                        self.play(GrowArrow(arrows[k]), run_time=0.28)

            # Animated Bullet Card
            bullets = sc.get("bullets", [])[:3]
            bullet_mobs = VGroup()
            for b in bullets:
                dot = Dot(color=accent, radius=0.07)
                txt = Text(wrap_label(b, 58), font_size=21, color="#E2E8F0")
                row = VGroup(dot, txt).arrange(RIGHT, buff=0.22, aligned_edge=UP)
                bullet_mobs.add(row)

            formula_group = VGroup()
            formula_txt = str(sc.get("formulaOrCode", "") or "").strip()
            if formula_txt:
                f_box = RoundedRectangle(
                    corner_radius=0.14,
                    width=10.8,
                    height=0.78,
                    color="#F59E0B",
                    fill_color="#172554",
                    fill_opacity=0.9,
                )
                f_lbl = Text(wrap_label(formula_txt, 56), font_size=21, color="#FDE68A", weight=BOLD).move_to(f_box)
                formula_group = VGroup(f_box, f_lbl)

            if len(bullet_mobs) > 0:
                bullet_mobs.arrange(DOWN, aligned_edge=LEFT, buff=0.28)
                anchor = node_groups if len(node_groups) > 0 else header_rule
                bullet_mobs.next_to(anchor, DOWN, buff=0.45)
                if bullet_mobs.width > 11.8:
                    bullet_mobs.scale_to_fit_width(11.8)
                for bm in bullet_mobs:
                    self.play(FadeIn(bm, shift=RIGHT * 0.25), run_time=0.45)

            if len(formula_group) > 0:
                formula_group.to_edge(DOWN, buff=0.42)
                self.play(FadeIn(formula_group, scale=0.95), run_time=0.5)
                self.play(Indicate(formula_group[0], color="#FBBF24"), run_time=0.5)

            self.wait(1.6)
            to_clear = VGroup(step_tag, heading, header_rule, node_groups, arrows, bullet_mobs, formula_group)
            self.play(FadeOut(to_clear), run_time=0.5)

        # 3. Outro Key Takeaway
        done_circle = Circle(radius=0.65, color="#34D399", stroke_width=4).shift(UP * 1.1)
        done_check = Text("✓", font_size=44, color="#34D399", weight=BOLD).move_to(done_circle)
        outro_title = Text("Revision Complete", font_size=34, color=WHITE, weight=BOLD).next_to(done_circle, DOWN, buff=0.4)
        outro_sub = Text(
            wrap_label(STORYBOARD.get("topicTitle", "Key Concepts Mastered"), 46),
            font_size=22,
            color="#94A3B8",
        ).next_to(outro_title, DOWN, buff=0.25)

        self.play(Create(done_circle), FadeIn(done_check), run_time=0.6)
        self.play(Write(outro_title), FadeIn(outro_sub), run_time=0.7)
        self.wait(1.2)
'''


def validate_manim_code_safety(code: str) -> Tuple[bool, str]:
    """Validate Python AST so edited Manim scripts cannot run unsafe OS/network code."""
    if not code or not code.strip():
        return False, "Manim code cannot be empty."
    if "Scene" not in code:
        return False, "Manim script must define a Scene subclass (e.g. class GeneratedLessonScene(Scene):)."

    try:
        tree = ast.parse(code)
    except SyntaxError as err:
        return False, f"Python syntax error at line {err.lineno}: {err.msg}"

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                root_mod = alias.name.split(".")[0]
                if root_mod in DISALLOWED_MODULES:
                    return False, f"Disallowed module import: '{alias.name}'"
        elif isinstance(node, ast.ImportFrom):
            root_mod = (node.module or "").split(".")[0]
            if root_mod in DISALLOWED_MODULES:
                return False, f"Disallowed module import: '{node.module}'"
        elif isinstance(node, ast.Call):
            if isinstance(node.func, ast.Name) and node.func.id in DISALLOWED_CALLS:
                return False, f"Disallowed built-in call: '{node.func.id}'"
            if isinstance(node.func, ast.Attribute) and node.func.attr.startswith("__"):
                return False, "Disallowed dunder attribute access."

    return True, "ok"


def generate_storyboard_and_manim_code(
    source_text: str,
    title: str = "",
    style: str = "concept-flow",
) -> Dict[str, Any]:
    raw_board, engine_used = call_lightweight_llm_storyboard(source_text, title, style)
    if not raw_board:
        raw_board = extract_fallback_storyboard(source_text, title, style)
        engine_used = "deterministic-parser"

    storyboard = normalize_storyboard(raw_board, title, style)
    manim_code = build_manim_script_from_storyboard(storyboard)
    return {
        "storyboard": storyboard,
        "manimCode": manim_code,
        "engine": engine_used,
    }
