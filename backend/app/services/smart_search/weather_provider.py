"""Real weather lookup via Open-Meteo (free, no API key required)."""

from __future__ import annotations

import logging
from typing import Any, Optional
from urllib.parse import quote

import httpx

from backend.app.services.smart_search.cache import smart_cache

logger = logging.getLogger(__name__)

_WMO_CODES: dict[int, str] = {
    0: "Clear sky",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Depositing rime fog",
    51: "Light drizzle",
    53: "Moderate drizzle",
    55: "Dense drizzle",
    61: "Slight rain",
    63: "Moderate rain",
    65: "Heavy rain",
    71: "Slight snow",
    73: "Moderate snow",
    75: "Heavy snow",
    80: "Rain showers",
    81: "Moderate rain showers",
    82: "Violent rain showers",
    95: "Thunderstorm",
    96: "Thunderstorm with hail",
    99: "Severe thunderstorm with hail",
}


async def _detect_approx_location(client: httpx.AsyncClient) -> Optional[dict[str, Any]]:
    try:
        r = await client.get("https://ipapi.co/json/", timeout=4.0)
        if r.status_code == 200:
            d = r.json()
            city = (d.get("city") or "").strip()
            lat = d.get("latitude")
            lon = d.get("longitude")
            country = (d.get("country_name") or "").strip()
            if lat is not None and lon is not None:
                return {
                    "name": f"{city}, {country}".strip(", ") or "Local Area",
                    "latitude": float(lat),
                    "longitude": float(lon),
                }
    except Exception:
        pass
    return None


async def _fetch_weather(location: str) -> dict[str, Any]:
    clean_loc = (location or "").strip()
    try:
        async with httpx.AsyncClient(timeout=6.0) as client:
            place: dict[str, Any] | None = None
            if clean_loc:
                geo = await client.get(
                    "https://geocoding-api.open-meteo.com/v1/search",
                    params={"name": clean_loc, "count": 1, "language": "en", "format": "json"},
                )
                geo.raise_for_status()
                matches = geo.json().get("results") or []
                if not matches:
                    return {
                        "error": f'Could not find weather location "{clean_loc}".',
                        "weather": None,
                    }
                m = matches[0]
                parts = [p for p in (m.get("name"), m.get("admin1"), m.get("country")) if p]
                place = {
                    "name": ", ".join(parts),
                    "latitude": float(m["latitude"]),
                    "longitude": float(m["longitude"]),
                }
            else:
                place = await _detect_approx_location(client)
                if not place:
                    return {
                        "error": "Type a city after weather (e.g. 'weather London').",
                        "weather": None,
                    }

            fc = await client.get(
                "https://api.open-meteo.com/v1/forecast",
                params={
                    "latitude": place["latitude"],
                    "longitude": place["longitude"],
                    "current": "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m",
                    "daily": "temperature_2m_max,temperature_2m_min",
                    "timezone": "auto",
                    "forecast_days": 1,
                },
            )
            fc.raise_for_status()
            data = fc.json()
            cur = data.get("current") or {}
            daily = data.get("daily") or {}

            temp_c = cur.get("temperature_2m")
            feels_c = cur.get("apparent_temperature")
            humidity = cur.get("relative_humidity_2m")
            wind_kmh = cur.get("wind_speed_10m")
            code = int(cur.get("weather_code", 0))
            condition = _WMO_CODES.get(code, "Clear")
            hi_c = (daily.get("temperature_2m_max") or [None])[0]
            lo_c = (daily.get("temperature_2m_min") or [None])[0]

            return {
                "error": None,
                "weather": {
                    "location": place["name"],
                    "condition": condition,
                    "temperature_c": temp_c,
                    "temperature_f": round(temp_c * 9 / 5 + 32, 1) if temp_c is not None else None,
                    "feels_like_c": feels_c,
                    "humidity": humidity,
                    "wind_kmh": wind_kmh,
                    "high_c": hi_c,
                    "low_c": lo_c,
                    "forecast_url": f"https://www.bing.com/search?q={quote('weather ' + place['name'])}",
                },
            }
    except Exception as exc:
        logger.warning("Weather lookup failed for %r: %s", location, exc)
        return {
            "error": f"Unable to fetch weather ({type(exc).__name__}).",
            "weather": None,
        }


async def search_weather(location: str = "") -> dict[str, Any]:
    clean = (location or "").strip()
    key = f"weather:{clean.lower() or '__auto__'}"
    return await smart_cache.get_or_fetch(
        key,
        ttl_seconds=300.0,
        fetcher=lambda: _fetch_weather(clean),
    )
