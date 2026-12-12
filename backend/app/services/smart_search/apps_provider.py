"""Windows system and Start Menu application discovery for Recall."""

from __future__ import annotations

import json
import logging
import os
import re
import subprocess
import threading
import time
from dataclasses import dataclass

logger = logging.getLogger(__name__)

_CACHE_TTL_SECONDS = 600.0

_ALIASES: dict[str, tuple[str, ...]] = {
    "calculator": ("calc", "math"),
    "visual studio code": ("vscode", "vs code", "code"),
    "command prompt": ("cmd", "command line", "shell"),
    "windows powershell": ("powershell", "ps", "pwsh"),
    "terminal": ("wt", "windows terminal", "console", "shell"),
    "file explorer": ("explorer", "files", "this pc", "my computer"),
    "settings": ("windows settings", "system settings", "preferences", "config"),
    "control panel": ("control", "cpl"),
    "task manager": ("taskmgr", "processes", "performance"),
    "notepad": ("editor", "text editor"),
    "paint": ("mspaint", "draw", "sketch"),
    "snipping tool": ("snip", "screenshot", "capture"),
    "microsoft edge": ("edge", "browser"),
    "brave": ("browser",),
    "google chrome": ("chrome", "browser"),
    "microsoft store": ("store", "apps"),
    "photos": ("gallery", "image viewer"),
    "camera": ("webcam",),
    "clock": ("alarm", "timer", "stopwatch"),
    "registry editor": ("regedit",),
    "device manager": ("devmgmt", "drivers"),
}

_BUILTIN_FALLBACKS: list[tuple[str, str]] = [
    ("Settings", "windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel"),
    ("Calculator", "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App"),
    ("Notepad", "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App"),
    ("Paint", "Microsoft.Paint_8wekyb3d8bbwe!App"),
    ("File Explorer", "Microsoft.Windows.Explorer"),
    ("Terminal", "Microsoft.WindowsTerminal_8wekyb3d8bbwe!App"),
    ("Command Prompt", r"{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\cmd.exe"),
    ("Windows PowerShell", r"{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe"),
    ("Task Manager", "sys:taskmgr.exe"),
    ("Control Panel", "Microsoft.Windows.ControlPanel"),
    ("Registry Editor", "sys:regedit.exe"),
    ("Device Manager", "sys:devmgmt.msc"),
]

_NOISE_PATTERNS = ("uninstall", "release notes", "releasenotes", "documentation", "manual", "visit ", "website")


@dataclass
class WindowsApp:
    name: str
    app_id: str
    aliases: tuple[str, ...]
    is_noise: bool
    is_ubuntu_or_secondary: bool


_lock = threading.Lock()
_cached_apps: list[WindowsApp] = []
_cached_at: float = 0.0
_refreshing: bool = False


def _clean_app_name(raw_name: str) -> str:
    name = (raw_name or "").strip()
    if name.lower().endswith(".lnk"):
        name = name[:-4].strip()
    return name


def _load_start_apps() -> list[WindowsApp]:
    if os.name != "nt":
        return []

    raw_items: list[dict[str, str]] = []
    try:
        out = subprocess.check_output(
            [
                "powershell",
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "Get-StartApps | Select-Object Name, AppID | ConvertTo-Json -Compress",
            ],
            creationflags=0x08000000,  # CREATE_NO_WINDOW
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=8,
        )
        parsed = json.loads(out) if out.strip() else []
        if isinstance(parsed, dict):
            parsed = [parsed]
        if isinstance(parsed, list):
            raw_items = parsed
    except Exception as exc:
        logger.warning("Get-StartApps enumeration failed (%s); using built-in fallbacks", exc)

    seen_names: set[str] = set()
    apps: list[WindowsApp] = []

    def _add(name_raw: str, app_id: str) -> None:
        name = _clean_app_name(name_raw)
        aid = (app_id or "").strip()
        if not name or not aid:
            return
        key = name.lower()
        if key in seen_names:
            return
        seen_names.add(key)
        aliases = _ALIASES.get(key, ())
        is_noise = any(p in key for p in _NOISE_PATTERNS) or aid.lower().endswith(".html")
        is_secondary = "(ubuntu)" in key or key.startswith("about ") or "check for updates" in key
        apps.append(
            WindowsApp(
                name=name,
                app_id=aid,
                aliases=aliases,
                is_noise=is_noise,
                is_ubuntu_or_secondary=is_secondary,
            )
        )

    for item in raw_items:
        _add(str(item.get("Name") or ""), str(item.get("AppID") or ""))

    for fb_name, fb_id in _BUILTIN_FALLBACKS:
        _add(fb_name, fb_id)

    return apps


def _seed_builtin_apps() -> list[WindowsApp]:
    apps: list[WindowsApp] = []
    for fb_name, fb_id in _BUILTIN_FALLBACKS:
        key = fb_name.lower()
        apps.append(
            WindowsApp(
                name=fb_name,
                app_id=fb_id,
                aliases=_ALIASES.get(key, ()),
                is_noise=False,
                is_ubuntu_or_secondary=False,
            )
        )
    return apps


def get_installed_apps(force_refresh: bool = False) -> list[WindowsApp]:
    global _cached_apps, _cached_at
    now = time.monotonic()
    if not force_refresh:
        with _lock:
            if not _cached_apps:
                _cached_apps = _seed_builtin_apps()
            apps = _cached_apps
            needs_refresh = not _cached_at or (now - _cached_at) >= _CACHE_TTL_SECONDS
        if needs_refresh:
            warm_apps_cache()
        return apps

    loaded = _load_start_apps()
    with _lock:
        if loaded:
            _cached_apps = loaded
        elif not _cached_apps:
            _cached_apps = _seed_builtin_apps()
        _cached_at = time.monotonic()
        return _cached_apps


def warm_apps_cache() -> None:
    """Warm Windows StartApps cache in background without blocking requests."""
    global _refreshing
    with _lock:
        if _refreshing:
            return
        _refreshing = True

    def _run() -> None:
        global _refreshing
        try:
            get_installed_apps(force_refresh=True)
        finally:
            with _lock:
                _refreshing = False

    threading.Thread(
        target=_run,
        daemon=True,
        name="recall-apps-cache",
    ).start()


def _score_app(app: WindowsApp, query: str) -> float:
    q = query.lower().strip()
    if not q:
        return 0.0

    name_l = app.name.lower()
    score = 0.0

    if name_l == q:
        score = 120.0
    elif q in app.aliases:
        score = 116.0
    elif name_l.startswith(q):
        score = 108.0
    elif any(a.startswith(q) for a in app.aliases):
        score = 102.0
    else:
        words = [w for w in re.split(r"[\s_\-]+", name_l) if w]
        q_tokens = [t for t in re.split(r"[\s_\-]+", q) if t]
        if q_tokens and all(any(w.startswith(t) for w in words) for t in q_tokens):
            score = 96.0
        elif q in name_l:
            score = 86.0
        elif any(q in a for a in app.aliases):
            score = 82.0
        elif q_tokens and all(t in name_l for t in q_tokens):
            score = 78.0
        elif len(q) >= 2 and words:
            # Initials check e.g. "vsc" -> "Visual Studio Code"
            initials = "".join(w[0] for w in words if w)
            if initials.startswith(q):
                score = 76.0

    if score <= 0:
        return 0.0

    if app.is_noise and "uninstall" not in q and "help" not in q:
        score -= 45.0
    if app.is_ubuntu_or_secondary and "ubuntu" not in q:
        score -= 18.0

    return max(0.0, score)


def search_apps(
    query: str,
    *,
    limit: int = 6,
    min_score: float = 65.0,
) -> list[dict]:
    """Search installed Windows apps & system utilities."""
    apps = get_installed_apps()
    q = (query or "").strip()

    if not q:
        # When user explicitly runs `apps` with no query, show clean top primary apps
        clean = [a for a in apps if not a.is_noise and not a.is_ubuntu_or_secondary]
        clean.sort(key=lambda a: a.name.lower())
        return [
            {
                "file_id": f"app-{i}",
                "filename": a.name,
                "file_type": "app",
                "content_snippet": "Windows Application",
                "content_type": "app",
                "local_path": f"app://{a.app_id}",
                "score": 80.0,
            }
            for i, a in enumerate(clean[:limit])
        ]

    scored: list[tuple[float, WindowsApp]] = []
    for a in apps:
        sc = _score_app(a, q)
        if sc >= min_score:
            scored.append((sc, a))

    scored.sort(key=lambda pair: (-pair[0], len(pair[1].name), pair[1].name.lower()))
    return [
        {
            "file_id": f"app-{abs(hash(a.app_id))}",
            "filename": a.name,
            "file_type": "app",
            "content_snippet": "Windows Application",
            "content_type": "app",
            "local_path": f"app://{a.app_id}",
            "score": sc,
        }
        for sc, a in scored[:limit]
    ]
