"""VectorDash-compatible Streamable HTTP MCP server for Recall (`search_files`, `file_info`, `index_status`)."""

from __future__ import annotations

import hmac
import json
import logging
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Optional

from backend.app.database.connection import SessionLocal
from backend.app.models.file import ExtractedContent, File
from backend.app.services.search_service import quick_search

logger = logging.getLogger(__name__)


def _read_mcp_settings() -> dict[str, Any]:
    defaults = {
        "mcpEnabled": False,
        "mcpPort": 8790,
        "mcpAuth": True,
        "mcpToken": "",
    }
    try:
        appdata = os.environ.get("APPDATA", "")
        if appdata or os.getenv("RECALL_SETTINGS_PATH"):
            p = Path(os.getenv("RECALL_SETTINGS_PATH") or Path(appdata) / "Recall" / "settings.json")
            if p.exists():
                raw = json.loads(p.read_text(encoding="utf-8"))
                defaults.update({k: raw[k] for k in defaults if k in raw})
    except Exception:
        pass
    return defaults


def _handle_rpc(payload: dict[str, Any]) -> Optional[dict[str, Any]]:
    req_id = payload.get("id")
    method = payload.get("method", "")
    params = payload.get("params") or {}

    if method == "notifications/initialized":
        return None

    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": "2025-03-26",
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "recall-mcp", "version": "0.1.0"},
            },
        }

    if method == "tools/list":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "tools": [
                    {
                        "name": "search_files",
                        "description": "Search Recall's local file index (filenames, OCR text, PDFs, notes, filters like ext:pdf).",
                        "inputSchema": {
                            "type": "object",
                            "properties": {
                                "query": {"type": "string", "description": "Search query"},
                                "limit": {"type": "integer", "minimum": 1, "maximum": 100, "default": 10},
                                "file_type": {"type": "string", "description": "Optional: image, pdf, note, document"},
                            },
                            "required": ["query"],
                        },
                    },
                    {
                        "name": "file_info",
                        "description": "Get bounded indexed metadata and extracted snippet for an indexed local path.",
                        "inputSchema": {
                            "type": "object",
                            "properties": {
                                "path": {"type": "string", "description": "Absolute local file path"},
                            },
                            "required": ["path"],
                        },
                    },
                    {
                        "name": "index_status",
                        "description": "Get current Recall local index counts and indexer status.",
                        "inputSchema": {"type": "object", "properties": {}},
                    },
                ]
            },
        }

    if method == "tools/call":
        name = params.get("name")
        args = params.get("arguments") or {}
        db = SessionLocal()
        try:
            if name == "search_files":
                q = str(args.get("query") or "").strip()
                lim = max(1, min(int(args.get("limit") or 10), 100))
                ftype = args.get("file_type")
                hits, total = quick_search(db, q, file_type=ftype, limit=lim)
                data = {
                    "total": total,
                    "results": [
                        {
                            "filename": h.filename,
                            "file_type": h.file_type,
                            "local_path": h.local_path,
                            "snippet": h.content_snippet,
                            "score": round(h.score, 2),
                        }
                        for h in hits
                    ],
                }
            elif name == "file_info":
                fpath = os.path.normcase(os.path.abspath(str(args.get("path") or "")))
                row = db.query(File).filter(File.local_path == fpath).first()
                if not row:
                    data = {"error": "File is not in Recall's indexed sources."}
                else:
                    ec = (
                        db.query(ExtractedContent)
                        .filter(ExtractedContent.file_id == row.id)
                        .order_by(ExtractedContent.extracted_at.desc())
                        .first()
                    )
                    data = {
                        "id": row.id,
                        "filename": row.filename,
                        "file_type": row.file_type,
                        "file_size": row.file_size,
                        "local_path": row.local_path,
                        "indexing_status": row.indexing_status,
                        "snippet": (ec.content_text[:2000] if ec and ec.content_text else ""),
                    }
            elif name == "index_status":
                from backend.app.indexing.indexer import indexer

                st = indexer.get_status()
                data = {
                    "status": st.get("status"),
                    "files_discovered": st.get("files_discovered"),
                    "files_indexed": st.get("files_indexed"),
                    "files_pending": st.get("files_pending"),
                    "roots": [r.get("path") for r in st.get("roots") or []],
                }
            else:
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {"code": -32601, "message": f"Unknown tool: {name}"},
                }

            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(data, ensure_ascii=False, indent=2)}],
                },
            }
        finally:
            db.close()

    return {
        "jsonrpc": "2.0",
        "id": req_id,
        "error": {"code": -32601, "message": f"Method not found: {method}"},
    }


class MCPManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._server: Optional[ThreadingHTTPServer] = None
        self._thread: Optional[threading.Thread] = None
        self._running = False
        self._port = 8790
        self._error: Optional[str] = None

    def status(self) -> dict[str, Any]:
        with self._lock:
            return {
                "running": self._running,
                "port": self._port,
                "url": f"http://127.0.0.1:{self._port}/mcp",
                "error": self._error,
            }

    def stop(self) -> None:
        with self._lock:
            srv = self._server
            self._server = None
            self._running = False
        if srv:
            try:
                srv.shutdown()
                srv.server_close()
            except Exception:
                pass

    def reload_from_settings(self) -> dict[str, Any]:
        cfg = _read_mcp_settings()
        self.stop()
        if not cfg.get("mcpEnabled"):
            with self._lock:
                self._error = None
            return self.status()

        port = int(cfg.get("mcpPort") or 8790)
        require_auth = bool(cfg.get("mcpAuth", True))
        expected_token = str(cfg.get("mcpToken") or "")

        if require_auth and len(expected_token) < 16:
            with self._lock:
                self._error = "Generate a strong MCP token before starting."
            return self.status()

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, fmt: str, *args: Any) -> None:
                pass

            def _send_json(self, code: int, body: Any) -> None:
                raw = b"" if code == 204 else json.dumps(body).encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                if raw:
                    self.wfile.write(raw)

            def do_HEAD(self) -> None:
                self.send_response(405)
                self.end_headers()

            def do_GET(self) -> None:
                self._send_json(405, {"error": "Use Streamable HTTP POST on /mcp"})

            def do_POST(self) -> None:
                if self.path != "/mcp":
                    self._send_json(404, {"error": "Not found"})
                    return
                host = (self.headers.get("Host") or "").lower()
                if host not in (f"127.0.0.1:{port}", f"localhost:{port}"):
                    self._send_json(403, {"error": "Invalid Host"})
                    return
                if require_auth:
                    auth = self.headers.get("Authorization") or ""
                    expected = f"Bearer {expected_token}"
                    if not hmac.compare_digest(auth.encode("utf-8"), expected.encode("utf-8")):
                        self._send_json(401, {"error": "Bearer authentication required"})
                        return
                length = min(int(self.headers.get("Content-Length") or "0"), 1024 * 1024)
                raw = self.rfile.read(length) if length > 0 else b"{}"
                try:
                    req_obj = json.loads(raw.decode("utf-8"))
                except Exception:
                    self._send_json(400, {"error": "Invalid JSON"})
                    return
                res = _handle_rpc(req_obj)
                if res is None:
                    self._send_json(204, None)
                else:
                    self._send_json(200, res)

        try:
            srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
            t = threading.Thread(target=srv.serve_forever, daemon=True, name="recall-mcp")
            t.start()
            with self._lock:
                self._server = srv
                self._thread = t
                self._port = port
                self._running = True
                self._error = None
            logger.info("Recall MCP server listening on http://127.0.0.1:%d/mcp", port)
        except Exception as exc:
            with self._lock:
                self._error = str(exc)
                self._running = False
        return self.status()


mcp_manager = MCPManager()
