"""VectorDash-style AI Chat endpoint (Ollama, OpenAI, Gemini + optional Local Search & Web Search + Vision)."""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from typing import Any, Literal, Optional
from urllib.parse import quote

import httpx
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from backend.app.database.connection import get_db
from backend.app.services.mcp_server import mcp_manager
from backend.app.services.search_service import quick_search
from backend.app.services.smart_search.web_provider import search_web

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/ai", tags=["ai"])


class ChatMessageIn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field("", max_length=24000)
    image_b64: Optional[str] = None  # optional data:image/...;base64,...


class AIChatRequest(BaseModel):
    messages: list[ChatMessageIn] = Field(..., min_length=1, max_length=30)
    response_length: Literal["brief", "medium", "full"] = "medium"
    use_local_search: bool = False
    use_web_search: bool = False


def _read_settings() -> dict[str, Any]:
    try:
        from dotenv import load_dotenv
        load_dotenv()
    except Exception:
        pass

    data: dict[str, Any] = {}
    try:
        appdata = os.environ.get("APPDATA", "")
        if appdata or os.getenv("RECALL_SETTINGS_PATH"):
            p = Path(os.getenv("RECALL_SETTINGS_PATH") or Path(appdata) / "Recall" / "settings.json")
            if p.exists():
                data = json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        pass
    return data


def _strip_data_url(data_url: str) -> tuple[str, str]:
    if data_url.startswith("data:") and ";base64," in data_url:
        header, b64 = data_url.split(";base64,", 1)
        mime = header[5:] or "image/png"
        return mime, b64
    return "image/png", data_url


@router.post("/chat")
async def ai_chat(
    req: AIChatRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    settings = _read_settings()
    provider = str(settings.get("aiProvider") or "ollama").lower()
    ollama_url = str(settings.get("ollamaEndpoint") or "http://127.0.0.1:11434").rstrip("/")
    ollama_model = str(settings.get("ollamaModel") or "llama3.2").strip()
    api_key = str(settings.get("apiKey") or "").strip()
    api_model = str(settings.get("apiModel") or "").strip()

    if provider == "gemini" and not api_key:
        api_key = (os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY") or "").strip()
    elif provider == "openai" and not api_key:
        api_key = (os.environ.get("OPENAI_API_KEY") or "").strip()

    last_user_msg = ""
    for m in reversed(req.messages):
        if m.role == "user" and m.content.strip():
            last_user_msg = m.content.strip()
            break

    local_sources: list[dict[str, Any]] = []
    web_sources: list[dict[str, Any]] = []
    context_blocks: list[str] = []

    if req.use_local_search and last_user_msg:
        hits, _ = quick_search(db, last_user_msg, limit=5)
        if hits:
            lines = []
            for i, h in enumerate(hits, 1):
                local_sources.append(
                    {
                        "filename": h.filename,
                        "local_path": h.local_path,
                        "file_type": h.file_type,
                        "snippet": h.content_snippet,
                    }
                )
                lines.append(f"[File {i}] {h.filename} ({h.local_path}): {h.content_snippet}")
            context_blocks.append("Relevant local files indexed by Recall:\n" + "\n".join(lines))

    if req.use_web_search and last_user_msg:
        web_res = await search_web(last_user_msg, limit=5)
        web_items = web_res.get("results") or []
        if web_items:
            lines = []
            for i, w in enumerate(web_items, 1):
                web_sources.append(
                    {
                        "title": w["title"],
                        "url": w["url"],
                        "domain": w.get("domain") or "",
                    }
                )
                lines.append(f"[Web {i}] {w['title']} ({w['url']}): {w.get('description', '')}")
            context_blocks.append("Live web search results:\n" + "\n".join(lines))

    length_instruction = {
        "brief": "Keep your response very concise (2-4 sentences or short bullets).",
        "medium": "Give a clear, well-structured answer in moderate detail.",
        "full": "Provide a thorough, well-formatted Markdown response with clear sections.",
    }[req.response_length]

    system_prompt = (
        "You are Recall AI, the user's helpful desktop assistant inside Recall (inspired by VectorDash). "
        + length_instruction
    )
    if context_blocks:
        system_prompt += (
            "\nUse the provided context accurately when relevant and cite file names or web links clearly. "
            "Never fabricate sources.\n\n" + "\n\n".join(context_blocks)
        )

    # 1. Gemini
    if provider == "gemini":
        if not api_key:
            return {
                "answer": "",
                "provider": "gemini",
                "model": api_model or "gemini-2.0-flash",
                "local_sources": local_sources,
                "web_sources": web_sources,
                "error": "No Gemini API key configured. Add it in Settings → AI Assistant or .env.",
            }
        model_name = api_model or "gemini-2.0-flash"
        contents: list[dict[str, Any]] = []
        for idx, m in enumerate(req.messages):
            role = "user" if m.role == "user" else "model"
            parts: list[dict[str, Any]] = []
            text_body = m.content
            if idx == 0 and role == "user":
                text_body = f"{system_prompt}\n\nUser: {text_body}"
            if text_body:
                parts.append({"text": text_body})
            if m.image_b64:
                mime, b64 = _strip_data_url(m.image_b64)
                parts.append({"inline_data": {"mime_type": mime, "data": b64}})
            contents.append({"role": role, "parts": parts})

        endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/{quote(model_name, safe='')}:generateContent"
        try:
            async with httpx.AsyncClient(timeout=25.0) as client:
                r = await client.post(endpoint, params={"key": api_key}, json={"contents": contents})
                if r.status_code >= 400:
                    return {
                        "answer": "",
                        "provider": "gemini",
                        "model": model_name,
                        "local_sources": local_sources,
                        "web_sources": web_sources,
                        "error": f"Gemini API error ({r.status_code}): {r.text[:200]}",
                    }
                payload = r.json()
                answer = (
                    payload.get("candidates", [{}])[0]
                    .get("content", {})
                    .get("parts", [{}])[0]
                    .get("text", "")
                    .strip()
                )
                return {
                    "answer": answer or "(Empty response)",
                    "provider": "gemini",
                    "model": model_name,
                    "local_sources": local_sources,
                    "web_sources": web_sources,
                    "error": None,
                }
        except Exception as exc:
            return {
                "answer": "",
                "provider": "gemini",
                "model": model_name,
                "local_sources": local_sources,
                "web_sources": web_sources,
                "error": f"Failed to reach Gemini API: {exc}",
            }

    # 2. OpenAI (or OpenAI-compatible)
    if provider == "openai":
        if not api_key:
            return {
                "answer": "",
                "provider": "openai",
                "model": api_model or "gpt-4o-mini",
                "local_sources": local_sources,
                "web_sources": web_sources,
                "error": "No OpenAI API key configured. Add it in Settings → AI Assistant.",
            }
        model_name = api_model or "gpt-4o-mini"
        msgs: list[dict[str, Any]] = [{"role": "system", "content": system_prompt}]
        for m in req.messages:
            if m.image_b64 and m.role == "user":
                msgs.append(
                    {
                        "role": "user",
                        "content": [
                            {"type": "text", "text": m.content or "Describe this image."},
                            {"type": "image_url", "image_url": {"url": m.image_b64}},
                        ],
                    }
                )
            else:
                msgs.append({"role": m.role, "content": m.content})
        try:
            async with httpx.AsyncClient(timeout=25.0) as client:
                r = await client.post(
                    "https://api.openai.com/v1/chat/completions",
                    headers={"Authorization": f"Bearer {api_key}"},
                    json={"model": model_name, "messages": msgs},
                )
                if r.status_code >= 400:
                    return {
                        "answer": "",
                        "provider": "openai",
                        "model": model_name,
                        "local_sources": local_sources,
                        "web_sources": web_sources,
                        "error": f"OpenAI API error ({r.status_code}): {r.text[:200]}",
                    }
                answer = (
                    r.json().get("choices", [{}])[0].get("message", {}).get("content", "").strip()
                )
                return {
                    "answer": answer or "(Empty response)",
                    "provider": "openai",
                    "model": model_name,
                    "local_sources": local_sources,
                    "web_sources": web_sources,
                    "error": None,
                }
        except Exception as exc:
            return {
                "answer": "",
                "provider": "openai",
                "model": model_name,
                "local_sources": local_sources,
                "web_sources": web_sources,
                "error": f"Failed to reach OpenAI API: {exc}",
            }

    # 3. Default / Ollama (or local built-in summary fallback if Ollama is unreachable)
    ollama_msgs: list[dict[str, Any]] = [{"role": "system", "content": system_prompt}]
    for m in req.messages:
        entry: dict[str, Any] = {"role": m.role, "content": m.content}
        if m.image_b64 and m.role == "user":
            _, b64 = _strip_data_url(m.image_b64)
            entry["images"] = [b64]
        ollama_msgs.append(entry)

    try:
        async with httpx.AsyncClient(timeout=25.0) as client:
            r = await client.post(
                f"{ollama_url}/api/chat",
                json={"model": ollama_model, "messages": ollama_msgs, "stream": False},
            )
            if r.status_code < 400:
                answer = (r.json().get("message", {}).get("content") or "").strip()
                return {
                    "answer": answer or "(Empty response)",
                    "provider": "ollama",
                    "model": ollama_model,
                    "local_sources": local_sources,
                    "web_sources": web_sources,
                    "error": None,
                }
            err_msg = f"Ollama returned HTTP {r.status_code}. Check model '{ollama_model}'."
    except Exception as exc:
        err_msg = (
            f"Could not connect to Ollama at {ollama_url} ({type(exc).__name__}). "
            "Start Ollama locally or switch to Google Gemini / OpenAI in Settings."
        )

    return {
        "answer": "",
        "provider": "ollama",
        "model": ollama_model,
        "local_sources": local_sources,
        "web_sources": web_sources,
        "error": err_msg,
    }


@router.get("/mcp/status")
def get_mcp_status() -> dict[str, Any]:
    return mcp_manager.status()


@router.post("/mcp/reload")
def reload_mcp_server() -> dict[str, Any]:
    return mcp_manager.reload_from_settings()
