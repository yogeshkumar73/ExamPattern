"""
Direct CLI Bridge for Aura PDF-to-Manim Service.
Reads a JSON job payload path as argv[1] and prints a JSON result to stdout.
Allows Next.js /api/ai/manim-video to render locally on-demand without requiring
a pre-started background Python daemon.
"""

import json
import sys
import uuid
from pathlib import Path

from pdf_extractor import extract_text_from_pdf_bytes, merge_pdf_and_pasted_content
from scene_generator import (
    check_ollama_available,
    generate_storyboard_and_manim_code,
    validate_manim_code_safety,
)
from renderer import render_manim_script


def main() -> int:
    if len(sys.argv) < 2:
        print(json.dumps({"success": False, "error": "Missing payload file path"}))
        return 1

    payload_path = Path(sys.argv[1])
    try:
        payload = json.loads(payload_path.read_text(encoding="utf-8-sig"))
    except Exception as exc:
        print(json.dumps({"success": False, "error": f"Invalid job payload: {exc}"}))
        return 1

    action = payload.get("action", "full")
    if action == "health":
        print(json.dumps({"success": True, "ollama": check_ollama_available()}))
        return 0

    quality = payload.get("quality", "low")
    title = payload.get("title", "")
    style = payload.get("style", "concept-flow")
    mode = payload.get("mode", "full")
    pasted_text = payload.get("pastedText", "")
    custom_code = payload.get("customCode", "")
    pdf_path_str = payload.get("pdfPath", "")

    if mode == "render-code":
        ok, reason = validate_manim_code_safety(custom_code)
        if not ok:
            print(json.dumps({"success": False, "error": reason}))
            return 1
        job_id = payload.get("jobId") or f"manim-{uuid.uuid4().hex[:10]}"
        render_res = render_manim_script(custom_code, job_id=job_id, quality=quality)
        if not render_res.get("success"):
            print(json.dumps({"success": False, "error": render_res.get("error", "Render failed")}))
            return 1
        print(
            json.dumps(
                {
                    "success": True,
                    "jobId": job_id,
                    "videoFilename": render_res["videoFilename"],
                    "sizeBytes": render_res["sizeBytes"],
                    "manimCode": custom_code,
                    "engine": "custom-manim-script",
                }
            )
        )
        return 0

    pdf_text = ""
    page_count = 0
    if pdf_path_str:
        pdf_path = Path(pdf_path_str)
        if pdf_path.exists():
            raw_bytes = pdf_path.read_bytes()
            if pdf_path.suffix.lower() in {".txt", ".md"}:
                pdf_text = raw_bytes.decode("utf-8", errors="ignore")[:12000]
                page_count = 1
            else:
                pdf_text, page_count = extract_text_from_pdf_bytes(raw_bytes)

    combined = merge_pdf_and_pasted_content(pdf_text, pasted_text)
    if len(combined.strip()) < 20:
        print(
            json.dumps(
                {
                    "success": False,
                    "error": "Please upload a readable PDF or paste at least 20 characters of study notes.",
                }
            )
        )
        return 1

    gen = generate_storyboard_and_manim_code(combined, title=title, style=style)
    manim_code = gen["manimCode"]

    if mode == "script-only":
        print(
            json.dumps(
                {
                    "success": True,
                    "extractedPreview": combined[:600],
                    "pageCount": page_count,
                    "storyboard": gen["storyboard"],
                    "manimCode": manim_code,
                    "engine": gen["engine"],
                }
            )
        )
        return 0

    job_id = payload.get("jobId") or f"manim-{uuid.uuid4().hex[:10]}"
    render_res = render_manim_script(manim_code, job_id=job_id, quality=quality)
    if not render_res.get("success"):
        print(json.dumps({"success": False, "error": render_res.get("error", "Render failed")}))
        return 1

    print(
        json.dumps(
            {
                "success": True,
                "jobId": job_id,
                "videoFilename": render_res["videoFilename"],
                "sizeBytes": render_res["sizeBytes"],
                "extractedPreview": combined[:600],
                "pageCount": page_count,
                "storyboard": gen["storyboard"],
                "manimCode": manim_code,
                "engine": gen["engine"],
            }
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
