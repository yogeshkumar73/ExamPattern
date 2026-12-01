"""
Isolated FastAPI Microservice for PDF-to-Manim AI Video Generation (port 8002).
Does NOT modify or depend on ports 8000 / 8001 services.
"""

import uuid
from pathlib import Path
from typing import Optional
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel

from pdf_extractor import extract_text_from_pdf_bytes, merge_pdf_and_pasted_content
from scene_generator import (
    check_ollama_available,
    generate_storyboard_and_manim_code,
    validate_manim_code_safety,
)
from renderer import OUTPUT_VIDEOS_DIR, ensure_ffmpeg_available, render_manim_script


app = FastAPI(title="Aura Manim PDF-to-Video Animation Service", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ScriptRenderRequest(BaseModel):
    manimCode: str
    quality: str = "low"
    jobId: Optional[str] = None


@app.get("/health")
def health():
    ollama_status = check_ollama_available()
    ffmpeg_path = ensure_ffmpeg_available()
    return {
        "status": "ok",
        "service": "manim-pdf-video",
        "port": 8002,
        "ffmpegReady": bool(ffmpeg_path),
        "ollama": ollama_status,
    }


@app.post("/generate-video")
async def generate_video(
    file: Optional[UploadFile] = File(default=None),
    pastedText: str = Form(default=""),
    title: str = Form(default=""),
    style: str = Form(default="concept-flow"),
    quality: str = Form(default="low"),
    mode: str = Form(default="full"),  # full | script-only | render-code
    customCode: str = Form(default=""),
):
    if mode == "render-code":
        ok, reason = validate_manim_code_safety(customCode)
        if not ok:
            raise HTTPException(status_code=400, detail=reason)
        job_id = f"manim-{uuid.uuid4().hex[:10]}"
        render_res = render_manim_script(customCode, job_id=job_id, quality=quality)
        if not render_res.get("success"):
            raise HTTPException(status_code=500, detail=render_res.get("error", "Manim render failed"))
        return {
            "success": True,
            "jobId": job_id,
            "videoFilename": render_res["videoFilename"],
            "sizeBytes": render_res["sizeBytes"],
            "manimCode": customCode,
            "engine": "custom-manim-script",
        }

    pdf_text = ""
    page_count = 0
    if file is not None:
        raw_bytes = await file.read()
        if raw_bytes:
            filename_lower = (file.filename or "").lower()
            if filename_lower.endswith(".txt") or filename_lower.endswith(".md"):
                pdf_text = raw_bytes.decode("utf-8", errors="ignore")[:12000]
                page_count = 1
            else:
                pdf_text, page_count = extract_text_from_pdf_bytes(raw_bytes)

    combined_text = merge_pdf_and_pasted_content(pdf_text, pastedText)
    if len(combined_text.strip()) < 20:
        raise HTTPException(
            status_code=400,
            detail="Please upload a readable PDF or paste at least 20 characters of study notes.",
        )

    gen = generate_storyboard_and_manim_code(combined_text, title=title, style=style)
    manim_code = gen["manimCode"]

    if mode == "script-only":
        return {
            "success": True,
            "extractedPreview": combined_text[:600],
            "pageCount": page_count,
            "storyboard": gen["storyboard"],
            "manimCode": manim_code,
            "engine": gen["engine"],
        }

    job_id = f"manim-{uuid.uuid4().hex[:10]}"
    render_res = render_manim_script(manim_code, job_id=job_id, quality=quality)
    if not render_res.get("success"):
        raise HTTPException(status_code=500, detail=render_res.get("error", "Manim render failed"))

    return {
        "success": True,
        "jobId": job_id,
        "videoFilename": render_res["videoFilename"],
        "sizeBytes": render_res["sizeBytes"],
        "extractedPreview": combined_text[:600],
        "pageCount": page_count,
        "storyboard": gen["storyboard"],
        "manimCode": manim_code,
        "engine": gen["engine"],
    }


@app.post("/render-script")
def render_script_endpoint(payload: ScriptRenderRequest):
    ok, reason = validate_manim_code_safety(payload.manimCode)
    if not ok:
        raise HTTPException(status_code=400, detail=reason)
    job_id = payload.jobId or f"manim-{uuid.uuid4().hex[:10]}"
    render_res = render_manim_script(payload.manimCode, job_id=job_id, quality=payload.quality)
    if not render_res.get("success"):
        raise HTTPException(status_code=500, detail=render_res.get("error", "Manim render failed"))
    return {
        "success": True,
        "jobId": job_id,
        "videoFilename": render_res["videoFilename"],
        "sizeBytes": render_res["sizeBytes"],
        "manimCode": payload.manimCode,
        "engine": "custom-manim-script",
    }


@app.get("/video/{filename}")
def get_video(filename: str):
    safe_name = Path(filename).name
    target = OUTPUT_VIDEOS_DIR / safe_name
    if not target.exists() or not safe_name.endswith(".mp4"):
        raise HTTPException(status_code=404, detail="Video file not found")
    return FileResponse(path=str(target), media_type="video/mp4", filename=safe_name)


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="127.0.0.1", port=8002, reload=False)
