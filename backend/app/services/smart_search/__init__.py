"""Modular Universal Smart Search providers for Recall."""

from backend.app.services.smart_search.intent import DetectedIntent, IntentType, detect_intent

__all__ = ["DetectedIntent", "IntentType", "detect_intent"]
