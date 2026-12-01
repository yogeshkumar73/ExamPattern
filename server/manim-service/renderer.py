"""
Isolated Manim Video Renderer.
Executes generated Manim Python scenes and produces MP4 outputs using bundled ffmpeg.
"""

import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Dict, Any, Optional


SERVICE_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = SERVICE_DIR.parent.parent
OUTPUT_VIDEOS_DIR = SERVICE_DIR / "generated_videos"
JOBS_WORK_DIR = SERVICE_DIR / "work_jobs"

QUALITY_FLAGS = {
    "low": "-ql",      # 480p15 - fast lightweight preview
    "medium": "-qm",   # 720p30 - crisp presentation quality
    "high": "-qh",     # 1080p60
}


def ensure_ffmpeg_available() -> Optional[str]:
    """Ensure ffmpeg.exe from imageio-ffmpeg is resolvable in PATH."""
    OUTPUT_VIDEOS_DIR.mkdir(parents=True, exist_ok=True)
    JOBS_WORK_DIR.mkdir(parents=True, exist_ok=True)

    existing = shutil.which("ffmpeg")
    if existing:
        return existing

    try:
        import imageio_ffmpeg

        bundled = Path(imageio_ffmpeg.get_ffmpeg_exe())
        if bundled.exists():
            scripts_dir = Path(sys.executable).resolve().parent
            target_ffmpeg = scripts_dir / "ffmpeg.exe"
            if not target_ffmpeg.exists():
                shutil.copy2(str(bundled), str(target_ffmpeg))
            os.environ["PATH"] = f"{scripts_dir}{os.pathsep}{bundled.parent}{os.pathsep}{os.environ.get('PATH', '')}"
            os.environ["IMAGEIO_FFMPEG_EXE"] = str(bundled)
            return str(target_ffmpeg if target_ffmpeg.exists() else bundled)
    except Exception:
        pass
    return None


def detect_scene_class_name(code: str) -> str:
    match = re.search(r"class\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(\s*Scene\s*\)", code)
    return match.group(1) if match else "GeneratedLessonScene"


def render_manim_script(
    manim_code: str,
    job_id: str,
    quality: str = "low",
    timeout_seconds: int = 150,
) -> Dict[str, Any]:
    """Compile and render a validated Manim Scene script to MP4."""
    ffmpeg_path = ensure_ffmpeg_available()
    safe_job_id = re.sub(r"[^a-zA-Z0-9_-]", "", job_id) or "job"
    job_dir = JOBS_WORK_DIR / safe_job_id
    media_dir = job_dir / "media"
    job_dir.mkdir(parents=True, exist_ok=True)

    scene_file = job_dir / "scene.py"
    scene_file.write_text(manim_code, encoding="utf-8")

    scene_name = detect_scene_class_name(manim_code)
    q_flag = QUALITY_FLAGS.get((quality or "low").lower(), "-ql")
    output_mp4 = OUTPUT_VIDEOS_DIR / f"{safe_job_id}.mp4"

    env = os.environ.copy()
    scripts_dir = str(Path(sys.executable).resolve().parent)
    env["PATH"] = f"{scripts_dir}{os.pathsep}{env.get('PATH', '')}"
    if ffmpeg_path:
        env["IMAGEIO_FFMPEG_EXE"] = ffmpeg_path

    cmd = [
        sys.executable,
        "-m",
        "manim",
        q_flag,
        "--disable_caching",
        "--media_dir",
        str(media_dir),
        str(scene_file),
        scene_name,
    ]

    proc = subprocess.run(
        cmd,
        cwd=str(job_dir),
        env=env,
        capture_output=True,
        text=True,
        timeout=timeout_seconds,
    )

    if proc.returncode != 0:
        err_tail = (proc.stderr or proc.stdout or "Unknown Manim render failure")[-1200:]
        return {
            "success": False,
            "error": err_tail,
            "returncode": proc.returncode,
        }

    # Find rendered mp4 inside media/videos
    mp4_candidates = list((media_dir / "videos").rglob("*.mp4")) if (media_dir / "videos").exists() else []
    # Prefer final combined scene mp4 over partial movie files
    final_candidates = [p for p in mp4_candidates if "partial_movie_files" not in str(p)]
    chosen = final_candidates[0] if final_candidates else (mp4_candidates[0] if mp4_candidates else None)

    if not chosen or not chosen.exists():
        return {
            "success": False,
            "error": "Manim completed without producing an MP4 file.",
            "stdout": (proc.stdout or "")[-600:],
        }

    shutil.copy2(str(chosen), str(output_mp4))

    # Clean intermediate work job directory to save disk space
    try:
        shutil.rmtree(job_dir, ignore_errors=True)
    except Exception:
        pass

    return {
        "success": True,
        "videoPath": str(output_mp4),
        "videoFilename": output_mp4.name,
        "sizeBytes": output_mp4.stat().st_size,
        "sceneClass": scene_name,
        "quality": quality,
    }
