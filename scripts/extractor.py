#!/home/petko/extractor-venv/bin/python3.14
"""
Trafilatura extraction sidecar for GenReady analysis pipeline.

Simulates how Camp A AI crawlers (GPTBot, ClaudeBot, PerplexityBot) extract
content from raw HTML — the most common real-world AI bot extraction method.

Run via PM2 (see ecosystem.config.cjs).
Direct: /home/petko/extractor-venv/bin/uvicorn scripts.extractor:app --port 5001
"""

import logging
import re
from contextlib import asynccontextmanager
from typing import Optional

import trafilatura
import trafilatura.metadata
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

logging.basicConfig(level=logging.INFO, format="%(asctime)s [extractor] %(message)s")
log = logging.getLogger(__name__)


# ── Request / Response models ──────────────────────────────────────────────

class ExtractRequest(BaseModel):
    html: str
    url: str = ""


class ExtractResponse(BaseModel):
    text: str
    html: str
    title: Optional[str] = None
    author: Optional[str] = None
    publishedDate: Optional[str] = None
    lastUpdatedDate: Optional[str] = None
    wordCount: int
    extractionMethod: str  # "trafilatura" or "trafilatura-fallback"
    success: bool


# ── App ────────────────────────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    log.info("Trafilatura extractor sidecar ready (trafilatura %s)", trafilatura.__version__)
    yield
    log.info("Trafilatura extractor sidecar shutting down")

app = FastAPI(title="GenReady Extractor", lifespan=lifespan)


# ── Helpers ────────────────────────────────────────────────────────────────

def html_to_text(html_str: str) -> str:
    """Strip HTML tags to plain text for word counting."""
    text = re.sub(r"<[^>]+>", " ", html_str or "")
    return re.sub(r"\s+", " ", text).strip()


def count_words(text: str) -> int:
    return len([w for w in (text or "").split() if len(w) > 1])


def text_to_html(text: str) -> str:
    """Wrap plain text paragraphs in <p> tags for downstream HTML processing."""
    if not text:
        return ""
    paragraphs = [p.strip() for p in text.split("\n\n") if p.strip()]
    if not paragraphs:
        paragraphs = [text.strip()]
    return "\n".join(f"<p>{p}</p>" for p in paragraphs)


def extract_metadata(html: str, url: str) -> dict:
    """Extract title, author, and dates from HTML metadata."""
    try:
        meta = trafilatura.extract_metadata(html, default_url=url or None)
        if meta:
            return {
                "title": meta.title or None,
                "author": meta.author or None,
                "publishedDate": meta.date or None,
                "lastUpdatedDate": None,  # trafilatura extracts one date — use for published
            }
    except Exception as e:
        log.warning("Metadata extraction failed: %s", e)
    return {"title": None, "author": None, "publishedDate": None, "lastUpdatedDate": None}


# ── Routes ─────────────────────────────────────────────────────────────────

@app.get("/health")
def health():
    return {"status": "ok", "trafilatura": trafilatura.__version__}


@app.post("/extract", response_model=ExtractResponse)
def extract(req: ExtractRequest):
    if not req.html or not req.html.strip():
        raise HTTPException(status_code=400, detail="html is required")

    method = "trafilatura"

    # ── Primary extraction: favor_recall to match AI indexing bot behavior ──
    # favor_recall=True: gets MORE content (matches what AI bots want to index)
    # include_tables=True: tables contain data AI bots care about (pricing, comparisons)
    # no_fallback=False: use trafilatura's internal fallback for edge cases
    # deduplicate=True: remove repeated boilerplate trafilatura accidentally captures
    extracted_text = trafilatura.extract(
        req.html,
        url=req.url or None,
        favor_recall=True,
        include_tables=True,
        include_comments=False,
        no_fallback=False,
        deduplicate=True,
    )

    # ── Internal fallback: if primary returned nothing, try with no dedup ──
    if not extracted_text or count_words(extracted_text) < 20:
        method = "trafilatura-fallback"
        extracted_text = trafilatura.extract(
            req.html,
            url=req.url or None,
            favor_recall=True,
            include_tables=True,
            include_comments=False,
            no_fallback=False,
            deduplicate=False,
        )

    text = extracted_text or ""
    html_out = text_to_html(text)
    word_count = count_words(text)
    meta = extract_metadata(req.html, req.url)

    log.info("Extracted %d words via %s from %s", word_count, method, req.url or "(no url)")

    return ExtractResponse(
        text=text,
        html=html_out,
        title=meta["title"],
        author=meta["author"],
        publishedDate=meta["publishedDate"],
        lastUpdatedDate=meta["lastUpdatedDate"],
        wordCount=word_count,
        extractionMethod=method,
        success=True,
    )
