"""
Lightweight PDF & Lecture Notes Text Extractor for the Manim Video Service.
Uses PyMuPDF (pymupdf) with pypdf fallback to extract clean readable text.
"""

from io import BytesIO
from typing import Tuple


def extract_text_from_pdf_bytes(pdf_bytes: bytes, max_chars: int = 12000) -> Tuple[str, int]:
    """Extract text and page count from raw PDF bytes."""
    if not pdf_bytes:
        return "", 0

    # 1. Primary: PyMuPDF
    try:
        import pymupdf

        doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
        pages = len(doc)
        chunks = []
        for idx, page in enumerate(doc):
            txt = (page.get_text("text") or "").strip()
            if txt:
                chunks.append(f"[Page {idx + 1}]\n{txt}")
            if sum(len(c) for c in chunks) >= max_chars:
                break
        doc.close()
        combined = "\n\n".join(chunks).strip()
        if combined:
            return combined[:max_chars], pages
    except Exception:
        pass

    # 2. Fallback: pypdf
    try:
        from pypdf import PdfReader

        reader = PdfReader(BytesIO(pdf_bytes))
        pages = len(reader.pages)
        chunks = []
        for idx, page in enumerate(reader.pages):
            txt = (page.extract_text() or "").strip()
            if txt:
                chunks.append(f"[Page {idx + 1}]\n{txt}")
            if sum(len(c) for c in chunks) >= max_chars:
                break
        combined = "\n\n".join(chunks).strip()
        return combined[:max_chars], pages
    except Exception:
        return "", 0


def merge_pdf_and_pasted_content(
    pdf_text: str,
    pasted_text: str,
    max_chars: int = 12000,
) -> str:
    """Combine uploaded PDF extracted content and student pasted notes cleanly."""
    parts = []
    if pasted_text and pasted_text.strip():
        parts.append(pasted_text.strip())
    if pdf_text and pdf_text.strip():
        parts.append(pdf_text.strip())
    merged = "\n\n".join(parts).strip()
    return merged[:max_chars]
