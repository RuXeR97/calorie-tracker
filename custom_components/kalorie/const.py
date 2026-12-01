"""Stałe integracji Kalorie."""

from __future__ import annotations

import os

DOMAIN = "kalorie"
NAME = "Kalorie"

# Config entry
CONF_PROFILE_NAME = "profile_name"
CONF_CLAUDE_API_KEY = "claude_api_key"
CONF_CLAUDE_MODEL = "claude_model"
CONF_GARMIN_API_KEY = "garmin_api_key"

DEFAULT_CLAUDE_MODEL = "claude-sonnet-5-5"
CLAUDE_MODELS = ["claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-5-5"]

# Storage
STORAGE_VERSION = 1
STORAGE_KEY_PREFIX = "kalorie"

# Garmin
# Zmienne środowiskowe pozwalają podmienić adresy API (testy z atrapami serwerów).
GARMIN_BASE_URL = os.environ.get("KALORIE_GARMIN_BASE_URL", "https://personal.connectapi.garmin.com")
CLAUDE_BASE_URL = os.environ.get("KALORIE_CLAUDE_BASE_URL", "https://api.anthropic.com")
GARMIN_TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token"
GARMIN_SYNC_INTERVAL_MIN = 30
GARMIN_BACKFILL_DAYS = 60
GARMIN_RECENT_DAYS = 3

# Obliczenia
KCAL_PER_KG = 7700  # przybliżona wartość energetyczna 1 kg masy ciała
TREND_ALPHA = 0.2  # wygładzanie wykładnicze wagi (opóźnienie trendu ok. 4 dni)
DEFAULT_TDEE_WINDOW_DAYS = 21
MIN_INTAKE_FLOOR = {"male": 1500, "female": 1200}

DEFAULT_PROFILE = {
    "sex": "male",
    "birth_year": None,
    "height_cm": 190,
    "goal_weight_kg": None,
    "deficit_kcal": 500,
    "tdee_window_days": DEFAULT_TDEE_WINDOW_DAYS,
}

MEAL_NAMES = ["Śniadanie", "II śniadanie", "Obiad", "Podwieczorek", "Kolacja", "Przekąska"]

API_BASE = "/api/kalorie"
PHOTO_SUBDIR = ("kalorie", "photos")
MAX_PHOTO_BYTES = 3 * 1024 * 1024
