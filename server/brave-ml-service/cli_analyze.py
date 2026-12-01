"""
Direct CLI Bridge for Isolated Brave Search + Python ML Pattern Discovery.
Reads JSON job path as argv[1] and prints structured JSON to stdout.
"""

import json
import sys
from pathlib import Path

from ml_pattern_engine import analyze_patterns_with_ml, run_brave_ml_pipeline


def main() -> int:
    if len(sys.argv) < 2:
        print(json.dumps({"success": False, "error": "Missing job payload path"}))
        return 1

    payload_path = Path(sys.argv[1])
    try:
        payload = json.loads(payload_path.read_text(encoding="utf-8-sig"))
    except Exception as exc:
        print(json.dumps({"success": False, "error": f"Invalid job payload: {exc}"}))
        return 1

    query = str(payload.get("query") or "")
    focus_pattern = str(payload.get("focusPattern") or "")
    docs = payload.get("documents")

    if isinstance(docs, list) and len(docs) > 0:
        analysis = analyze_patterns_with_ml(query, docs, focus_pattern=focus_pattern)
        print(
            json.dumps(
                {
                    "success": True,
                    "query": query,
                    "normalizedQuery": query.strip().lower(),
                    "source": str(payload.get("source") or "brave-api"),
                    "totalResults": len(analysis["results"]),
                    **analysis,
                }
            )
        )
        return 0

    result = run_brave_ml_pipeline(
        query=query,
        api_key=payload.get("apiKey") or None,
        count=int(payload.get("count") or 12),
        freshness=str(payload.get("freshness") or ""),
        focus_pattern=focus_pattern,
    )
    print(json.dumps(result))
    return 0 if result.get("success") else 1


if __name__ == "__main__":
    raise SystemExit(main())
