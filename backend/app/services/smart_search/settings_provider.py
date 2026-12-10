"""Allowlisted Windows Settings deep links (copied from VectorDash quick_actions)."""

from __future__ import annotations

import re

WINDOWS_SETTINGS: tuple[tuple[str, str, str], ...] = (
    ("Bluetooth", "bluetooth", "bluetooth devices pairing headphones"),
    ("Wi-Fi", "network-wifi", "wifi wi-fi wireless internet"),
    ("Network", "network-status", "network internet ethernet connection"),
    ("Sound", "sound", "sound audio volume speakers microphone"),
    ("Display", "display", "display screen monitors resolution brightness"),
    ("Windows Update", "windowsupdate", "windows update updates"),
    ("Installed apps", "appsfeatures", "installed apps uninstall programs applications"),
    ("Default apps", "defaultapps", "default apps browser associations"),
    ("Startup apps", "startupapps", "startup apps login sign-in"),
    ("Storage", "storagesense", "storage disk space drives cleanup"),
    ("Mouse", "mousetouchpad", "mouse pointer touchpad"),
    ("Keyboard", "typing", "keyboard typing input text"),
    ("Printers and scanners", "printers", "printers printer scanners scanner"),
    ("Personalization", "personalization", "personalization wallpaper background colors themes"),
    ("Taskbar", "taskbar", "taskbar icons task bar"),
    ("Accessibility", "easeofaccess", "accessibility ease of access"),
    ("Privacy", "privacy", "privacy permissions security"),
    ("Date and time", "dateandtime", "date time clock timezone time zone"),
    ("Power and battery", "powersleep", "power battery sleep energy"),
    ("Windows Settings", "", "windows settings control panel"),
)


def search_windows_settings(query: str, *, explicit: bool = False, limit: int = 8) -> list[dict]:
    q = (query or "").strip().lower()
    if q.startswith("settings:"):
        explicit = True
        q = q[9:].strip()
    elif q.startswith("settings "):
        q = q[9:].strip()
    elif not explicit:
        # Trigger on explicit "settings" keyword or unambiguous settings terms
        if "settings" in q:
            q = re.sub(r"\b(?:windows\s+)?settings\b", "", q).strip()
        elif q not in {"bluetooth", "wi-fi", "wifi", "windows update", "startup apps", "default apps", "taskbar", "personalization"}:
            return []

    tokens = re.findall(r"[\w-]+", q)
    if not tokens and not explicit:
        # Plain "settings" query -> show top primary Settings entry + key pages
        tokens = []

    matches: list[tuple[float, str, str]] = []
    for title, uri, aliases in WINDOWS_SETTINGS:
        hay = f"{title} {aliases}".lower()
        if tokens and not all(tok in hay for tok in tokens):
            continue
        title_l = title.lower()
        score = 112.0 if q == title_l else 104.0 if title_l.startswith(q) and q else 94.0
        matches.append((score, title, f"ms-settings:{uri}"))

    matches.sort(key=lambda x: (-x[0], x[1]))
    return [
        {
            "file_id": f"settings-{idx}",
            "filename": title,
            "file_type": "settings",
            "content_snippet": "Open Windows Settings",
            "content_type": "settings",
            "local_path": uri,
            "score": score,
        }
        for idx, (score, title, uri) in enumerate(matches[:limit])
    ]
