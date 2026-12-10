"""
Recall API – FastAPI application entry point.
"""

import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from backend.app.api.v1.router import v1_router
from backend.app.api.v1.endpoints.health import router as health_router
from backend.app.api.v1.endpoints import ai, clipboard, events, files, indexing, search, stats
from backend.app.database.connection import init_db

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s  %(levelname)-8s  %(name)s  %(message)s",
)
logger = logging.getLogger(__name__)


def _seed_default_roots(indexer) -> None:
    """
    On first launch (no roots configured), automatically add all major user
    folders so Recall works like macOS Spotlight — no manual setup needed.
    """
    if indexer.list_roots():
        return  # already configured by user

    home = Path.home()

    # Key user directories & installed Windows Applications (Start Menu)
    candidate_dirs = [
        home / "Documents",
        home / "Desktop",
        home / "Downloads",
        home / "Pictures",
        home / "Videos",
        home / "Music",
        home / "OneDrive",
        home / "OneDrive - Personal",
        home / "Google Drive",
        home / "Dropbox",
        home / "iCloudDrive",
    ]

    # Add Windows Applications (Start Menu programs) so all apps are searchable
    if os.name == "nt":
        appdata = os.environ.get("APPDATA", "")
        programdata = os.environ.get("PROGRAMDATA", "")
        if appdata:
            candidate_dirs.append(Path(appdata) / "Microsoft" / "Windows" / "Start Menu" / "Programs")
        if programdata:
            candidate_dirs.append(Path(programdata) / "Microsoft" / "Windows" / "Start Menu" / "Programs")

    added = []
    for d in candidate_dirs:
        try:
            if d.exists() and d.is_dir():
                root = indexer.add_root(str(d))
                added.append(str(d))
                logger.info("Auto-seeded index root: %s", d)
        except Exception as exc:
            logger.debug("Could not add root %s: %s", d, exc)

    if added:
        logger.info(
            "First-launch setup: added %d default index roots (%s…). "
            "Starting background scan.",
            len(added),
            added[0],
        )
    else:
        logger.warning("No default folders found to seed. User must add roots manually.")


# ------------------------------------------------------------------
# Lifespan handler (startup / shutdown)
# ------------------------------------------------------------------

@asynccontextmanager
async def lifespan(app: FastAPI):
    """Run database initialisation and local indexer on startup."""
    logger.info("Initialising database...")
    init_db()
    logger.info("Database ready.")

    from backend.app.indexing.indexer import indexer

    try:
        indexer.start()
        # First-launch: auto-seed all major user folders (like macOS Spotlight)
        if not indexer.list_roots():
            _seed_default_roots(indexer)
            indexer.start_scan(full=False)
        logger.info("Local indexer started.")
    except Exception:
        logger.exception("Failed to start local indexer")

    try:
        from backend.app.services.smart_search.apps_provider import warm_apps_cache

        warm_apps_cache()
    except Exception:
        logger.debug("App cache warmup skipped", exc_info=True)

    try:
        from backend.app.services.mcp_server import mcp_manager

        mcp_manager.reload_from_settings()
    except Exception:
        logger.debug("MCP server startup skipped", exc_info=True)

    yield

    try:
        from backend.app.services.mcp_server import mcp_manager

        mcp_manager.stop()
    except Exception:
        pass

    try:
        indexer.stop()
    except Exception:
        logger.exception("Error stopping indexer")
    logger.info("Shutting down Recall API.")


# ------------------------------------------------------------------
# Application factory
# ------------------------------------------------------------------

app = FastAPI(
    title="Recall API",
    description="Personal digital search engine – backend API",
    version="0.1.0",
    lifespan=lifespan,
)

# CORS – allow local development origins
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://localhost:5173",
        "http://localhost:8080",
        "http://127.0.0.1:3000",
        "http://127.0.0.1:5173",
        "http://127.0.0.1:8080",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount routers
app.include_router(health_router)           # /health at root level
app.include_router(v1_router)               # /api/v1/*
app.include_router(files.router)            # /files (alias)
app.include_router(search.router)           # /search (alias)
app.include_router(stats.router)            # /stats (alias)
app.include_router(indexing.router)         # /indexing (alias)
app.include_router(events.router)           # /events (alias)
app.include_router(clipboard.router)        # /clipboard (alias)
app.include_router(ai.router)               # /ai (alias)
