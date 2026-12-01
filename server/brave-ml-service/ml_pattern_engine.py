"""
Python Machine Learning Pattern Discovery Engine + Brave Search API Integration.
Uses scikit-learn (TfidfVectorizer + KMeans + Cosine Similarity) to discover recurring
topic clusters, high-signal n-gram patterns, and relevance rankings from web search results.
Isolated per-request (no shared mutable user state).
"""

import html
import os
import re
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote_plus, urlparse

import numpy as np
import requests
from sklearn.cluster import KMeans
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity


BRAVE_WEB_SEARCH_URL = "https://api.search.brave.com/res/v1/web/search"


def sanitize_http_url(url: str) -> str:
    try:
        parsed = urlparse(str(url or "").strip())
        if parsed.scheme in {"http", "https"} and parsed.netloc:
            return parsed.geturl()
    except Exception:
        pass
    return ""


def extract_domain(url: str) -> str:
    try:
        host = urlparse(url).netloc.lower()
        return host[4:] if host.startswith("www.") else host
    except Exception:
        return ""


def _strip_tags(raw: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", str(raw or "")))).strip()


def fetch_brave_search_api(
    query: str,
    api_key: str,
    count: int = 12,
    freshness: str = "",
) -> Tuple[List[Dict[str, Any]], str]:
    """Query official Brave Search Web API cleanly with caller/server subscription token."""
    headers = {
        "Accept": "application/json",
        "Accept-Encoding": "gzip",
        "X-Subscription-Token": api_key.strip(),
    }
    params: Dict[str, Any] = {
        "q": query,
        "count": max(3, min(20, int(count))),
        "text_decorations": False,
        "safesearch": "moderate",
    }
    if freshness in {"pd", "pw", "pm", "py"}:
        params["freshness"] = freshness

    res = requests.get(BRAVE_WEB_SEARCH_URL, headers=headers, params=params, timeout=12.0)
    res.raise_for_status()
    payload = res.json()
    web_items = payload.get("web", {}).get("results", []) or []

    parsed: List[Dict[str, Any]] = []
    for item in web_items:
        safe_url = sanitize_http_url(item.get("url", ""))
        if not safe_url:
            continue
        parsed.append({
            "title": _strip_tags(item.get("title", "")) or safe_url,
            "url": safe_url,
            "description": _strip_tags(item.get("description", "")),
            "age": str(item.get("age") or item.get("page_age") or "").strip(),
            "domain": extract_domain(safe_url),
        })
    return parsed, "brave-api"


def fetch_fallback_web_results(query: str, count: int = 10) -> Tuple[List[Dict[str, Any]], str]:
    """
    Lightweight public search fallback when BRAVE_SEARCH_API_KEY is not configured.
    Tries Brave Search HTML / Wikipedia OpenSearch / DuckDuckGo Instant API cleanly.
    """
    results: List[Dict[str, Any]] = []

    # 1. Try Wikipedia REST/Action Search API (reliable academic/topic JSON snippets)
    try:
        wiki_res = requests.get(
            "https://en.wikipedia.org/w/api.php",
            params={
                "action": "query",
                "list": "search",
                "srsearch": query,
                "srlimit": min(8, count),
                "format": "json",
            },
            headers={"User-Agent": "AuraStudyMLBot/1.0"},
            timeout=6.0,
        )
        if wiki_res.ok:
            for item in (wiki_res.json().get("query", {}).get("search", []) or []):
                title = _strip_tags(item.get("title", ""))
                desc = _strip_tags(item.get("snippet", ""))
                url = f"https://en.wikipedia.org/wiki/{quote_plus(title.replace(' ', '_'))}"
                results.append({
                    "title": title,
                    "url": url,
                    "description": desc,
                    "age": "encyclopedia",
                    "domain": "en.wikipedia.org",
                })
    except Exception:
        pass

    # 2. Try HackerNews / Algolia public tech search API for coding/AI/CS queries
    try:
        hn_res = requests.get(
            "https://hn.algolia.com/api/v1/search",
            params={"query": query, "hitsPerPage": min(6, count)},
            timeout=5.0,
        )
        if hn_res.ok:
            for hit in (hn_res.json().get("hits", []) or []):
                safe_url = sanitize_http_url(hit.get("url") or f"https://news.ycombinator.com/item?id={hit.get('objectID', '')}")
                title = _strip_tags(hit.get("title") or hit.get("story_title") or "")
                if not safe_url or not title:
                    continue
                if any(r["url"] == safe_url for r in results):
                    continue
                results.append({
                    "title": title,
                    "url": safe_url,
                    "description": _strip_tags(hit.get("story_text") or f"Discussion score {hit.get('points', 0)} with {hit.get('num_comments', 0)} comments covering {title}."),
                    "age": str(hit.get("created_at", ""))[:10],
                    "domain": extract_domain(safe_url),
                })
    except Exception:
        pass

    return results[:count], "fallback-public-index"


def analyze_patterns_with_ml(
    query: str,
    raw_results: List[Dict[str, Any]],
    focus_pattern: str = "",
) -> Dict[str, Any]:
    """
    Run scikit-learn TF-IDF vectorization, cosine relevance scoring, and K-Means clustering
    to surface recurring topic patterns, keywords, and semantic clusters across search results.
    """
    if not raw_results:
        return {
            "results": [],
            "clusters": [],
            "topKeywords": [],
            "insightsSummary": "No search documents returned to analyze.",
            "mlEngine": "scikit-learn:Tfidf+KMeans",
        }

    corpus = [
        f"{r.get('title', '')}. {r.get('description', '')}".strip()
        for r in raw_results
    ]

    focus_query = f"{query} {focus_pattern}".strip()
    n_docs = len(corpus)

    # Use n-gram TF-IDF vectorization on query + documents
    vectorizer = TfidfVectorizer(
        stop_words="english",
        ngram_range=(1, 2),
        max_features=300,
        sublinear_tf=True,
    )

    try:
        matrix = vectorizer.fit_transform([focus_query] + corpus)
        query_vec = matrix[0:1]
        doc_matrix = matrix[1:]
        feature_names = vectorizer.get_feature_names_out()
    except ValueError:
        # Fallback if all tokens were stop words
        vectorizer = TfidfVectorizer(ngram_range=(1, 1), max_features=100)
        matrix = vectorizer.fit_transform([focus_query] + corpus)
        query_vec = matrix[0:1]
        doc_matrix = matrix[1:]
        feature_names = vectorizer.get_feature_names_out()

    # Cosine similarity relevance per document relative to user's query/focus pattern
    similarities = cosine_similarity(query_vec, doc_matrix).flatten()

    # Determine optimal cluster count bounded cleanly to [1, min(4, n_docs)]
    n_clusters = 1
    if n_docs >= 6:
        n_clusters = 3
    elif n_docs >= 3:
        n_clusters = 2

    if n_clusters > 1:
        km = KMeans(n_clusters=n_clusters, n_init=5, random_state=42)
        labels = km.fit_predict(doc_matrix).tolist()
    else:
        labels = [0] * n_docs

    # Global top TF-IDF pattern keywords across all returned documents
    doc_arr = doc_matrix.toarray()
    mean_scores = np.mean(doc_arr, axis=0) if n_docs > 0 else np.zeros(len(feature_names))
    doc_freq = np.sum(doc_arr > 0, axis=0)

    top_indices = np.argsort(mean_scores)[::-1][:10]
    top_keywords: List[Dict[str, Any]] = []
    query_tokens = {tok.lower() for tok in re.findall(r"[a-zA-Z0-9]+", query)}

    for idx in top_indices:
        term = str(feature_names[idx])
        score = float(mean_scores[idx])
        if score <= 0:
            continue
        top_keywords.append({
            "term": term,
            "tfidfScore": round(score, 4),
            "frequency": int(doc_freq[idx]),
            "documentShare": round(float(doc_freq[idx]) / max(1, n_docs), 2),
        })

    # Per-cluster summary & top terms
    clusters: List[Dict[str, Any]] = []
    cluster_terms_map: Dict[int, List[str]] = {}

    for cid in range(n_clusters):
        member_indices = [i for i, lbl in enumerate(labels) if lbl == cid]
        if not member_indices:
            continue
        centroid = np.mean(doc_arr[member_indices], axis=0)
        best_term_idx = np.argsort(centroid)[::-1][:4]
        top_terms = [str(feature_names[i]) for i in best_term_idx if centroid[i] > 0]
        if not top_terms:
            top_terms = [k["term"] for k in top_keywords[:3]]
        cluster_terms_map[cid] = top_terms

        avg_sim = float(np.mean([similarities[i] for i in member_indices]))
        label_str = " / ".join([t.title() for t in top_terms[:2]]) or f"Pattern Cluster {cid + 1}"
        clusters.append({
            "clusterId": cid,
            "label": label_str,
            "topTerms": top_terms,
            "docCount": len(member_indices),
            "patternStrength": round(min(1.0, max(0.15, avg_sim + len(member_indices) / (2 * n_docs))), 2),
            "summary": f"{len(member_indices)} sources converge around {', '.join(top_terms[:3])}.",
        })

    clusters.sort(key=lambda c: (c["docCount"], c["patternStrength"]), reverse=True)

    # Enrich & sort results by ML relevance score (blend of cosine similarity + position prior + domain signals)
    enriched_results: List[Dict[str, Any]] = []
    for i, item in enumerate(raw_results):
        cid = int(labels[i])
        row_vec = doc_arr[i]
        row_top_idx = np.argsort(row_vec)[::-1][:4]
        matched_patterns = [
            str(feature_names[j])
            for j in row_top_idx
            if row_vec[j] > 0 and str(feature_names[j]) not in query_tokens
        ][:3]
        if not matched_patterns:
            matched_patterns = cluster_terms_map.get(cid, [])[:3]

        position_prior = max(0.05, 1.0 - (i / max(1, n_docs))) * 0.35
        sim_score = float(similarities[i]) * 0.65
        rel_score = round(min(0.99, max(0.12, position_prior + sim_score)), 3)

        enriched_results.append({
            "title": item.get("title", ""),
            "url": item.get("url", ""),
            "description": item.get("description", ""),
            "age": item.get("age", ""),
            "domain": item.get("domain", ""),
            "relevanceScore": rel_score,
            "clusterId": cid,
            "matchedPatterns": matched_patterns,
        })

    enriched_results.sort(key=lambda r: r["relevanceScore"], reverse=True)

    lead_terms = ", ".join([k["term"] for k in top_keywords[:4]]) or query
    insights = (
        f"Analyzed {n_docs} search documents into {len(clusters)} semantic cluster(s). "
        f"Strongest recurring ML patterns: {lead_terms}."
    )

    return {
        "results": enriched_results,
        "clusters": clusters,
        "topKeywords": top_keywords,
        "insightsSummary": insights,
        "mlEngine": "scikit-learn:Tfidf+KMeans+Cosine",
    }


def run_brave_ml_pipeline(
    query: str,
    api_key: Optional[str] = None,
    count: int = 12,
    freshness: str = "",
    focus_pattern: str = "",
) -> Dict[str, Any]:
    clean_query = re.sub(r"\s+", " ", str(query or "")).strip()[:240]
    if len(clean_query) < 2:
        return {"success": False, "error": "Please enter a valid search query (at least 2 characters)."}

    effective_key = (api_key or os.getenv("BRAVE_SEARCH_API_KEY") or "").strip()
    raw_results: List[Dict[str, Any]] = []
    source = "fallback-public-index"

    if effective_key:
        try:
            raw_results, source = fetch_brave_search_api(
                clean_query,
                api_key=effective_key,
                count=count,
                freshness=freshness,
            )
        except Exception:
            raw_results = []

    if not raw_results:
        raw_results, source = fetch_fallback_web_results(clean_query, count=count)

    analysis = analyze_patterns_with_ml(clean_query, raw_results, focus_pattern=focus_pattern)

    return {
        "success": True,
        "query": clean_query,
        "normalizedQuery": clean_query.lower(),
        "source": source,
        "totalResults": len(analysis["results"]),
        **analysis,
    }
