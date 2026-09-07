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
    """Strip HTML tags to plain text (for word counting and AI prompt)."""
    text = re.sub(r"<[^>]+>", " ", html_str or "")
    return re.sub(r"\s+", " ", text).strip()


def count_words(text: str) -> int:
    return len([w for w in (text or "").split() if len(w) > 1])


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
    extract_kwargs = dict(
        url=req.url or None,
        favor_recall=False,
        favor_precision=True,
        include_tables=True,
        include_comments=False,
        no_fallback=False,
        # deduplicate MUST stay False. Trafilatura's deduplication keeps a
        # process-global LRU of text segments and drops any segment it has seen
        # more than twice - across different documents, not just within one.
        # That is built for corpus-scale crawling, where dropping repeated
        # boilerplate once is the goal. Here it makes extraction stateful: the
        # same URL yields different text depending on what was analysed before
        # it, sibling pages of one site cannibalise each other, and a restart
        # silently changes results. Measured: an identical page returned 440
        # words on a cold cache and 256 words on a warm one, with no error and
        # no change of extractionMethod. It also strips repeated text before
        # the Content Repetition metric can measure it.
        deduplicate=False,
    )

    # ── Primary: HTML output preserves headings, lists, paragraphs ───────────
    # This is the key difference vs plain text — structure flows through to
    # the downstream Turndown markdown conversion, producing formatted output.
    html_out = trafilatura.extract(req.html, output_format="html", **extract_kwargs)

    # ── Derive plain text from the structured HTML (for word counting + AI) ──
    text = html_to_text(html_out) if html_out else ""

    # ── Internal fallback: retry with recall favoured if the result is thin ──
    # Precision-first extraction can return almost nothing on pages whose body
    # is not in a recognisable article container. Retry favouring recall rather
    # than giving up.
    if not html_out or count_words(text) < 20:
        method = "trafilatura-fallback"
        html_out = trafilatura.extract(
            req.html, output_format="html",
            **{**extract_kwargs, "favor_precision": False, "favor_recall": True}
        )
        text = html_to_text(html_out) if html_out else ""

    html_out = html_out or ""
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
