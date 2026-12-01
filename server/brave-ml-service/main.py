"""
Isolated FastAPI Container Service for Brave Search + Python ML Pattern Discovery (port 8003).
Completely isolated from other platform containers/services; stateless & multi-user safe.
"""

import os
from typing import Any, Dict, List, Optional
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from ml_pattern_engine import analyze_patterns_with_ml, run_brave_ml_pipeline


app = FastAPI(title="Aura Brave Search + Python ML Pattern Container", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


class BraveSearchAnalyzeRequest(BaseModel):
    query: str = Field(..., min_length=2, max_length=240)
    count: int = Field(default=12, ge=3, le=20)
    freshness: str = Field(default="")
    focusPattern: str = Field(default="", max_length=120)
    userId: Optional[str] = Field(default=None, max_length=120)
    documents: Optional[List[Dict[str, Any]]] = None


@app.get("/health")
def health():
    return {
        "status": "ok",
        "service": "brave-ml-pattern-container",
        "port": 8003,
        "braveApiKeyConfigured": bool(os.getenv("BRAVE_SEARCH_API_KEY")),
        "mlEngine": "scikit-learn:Tfidf+KMeans+Cosine",
    }


@app.post("/search-analyze")
def search_analyze(
    payload: BraveSearchAnalyzeRequest,
    x_brave_key: Optional[str] = Header(default=None),
):
    if payload.documents:
        analysis = analyze_patterns_with_ml(
            payload.query,
            payload.documents,
            focus_pattern=payload.focusPattern,
        )
        return {
            "success": True,
            "query": payload.query,
            "normalizedQuery": payload.query.strip().lower(),
            "source": "brave-api",
            "totalResults": len(analysis["results"]),
            **analysis,
        }

    result = run_brave_ml_pipeline(
        query=payload.query,
        api_key=x_brave_key,
        count=payload.count,
        freshness=payload.freshness,
        focus_pattern=payload.focusPattern,
    )
    if not result.get("success"):
        raise HTTPException(status_code=400, detail=result.get("error", "Search failed"))
    return result


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="127.0.0.1", port=8003, reload=False)
