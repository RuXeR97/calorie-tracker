"""Klient Garmin Connect Personal API (oficjalne API dla własnych danych).

Klucz API generuje się na https://connect.garmin.com/app/settings/personalApiToken
(ważny 30 dni – 1 rok). Klucz wymienia się na token dostępowy ważny 24 h.
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import time
from datetime import date
from typing import Any

import aiohttp

from .const import GARMIN_BASE_URL, GARMIN_TOKEN_PATH

_LOGGER = logging.getLogger(__name__)
TIMEOUT = aiohttp.ClientTimeout(total=30)
TOKEN_REFRESH_MARGIN = 60 * 60


class GarminError(Exception):
    """Błąd komunikacji z Garminem."""


class GarminAuthError(GarminError):
    """Nieprawidłowy lub wygasły klucz API."""


def _jwt_expiration(token: str) -> float:
    try:
        payload = token.split(".")[1]
        payload += "=" * (-len(payload) % 4)
        return float(json.loads(base64.urlsafe_b64decode(payload))["exp"])
    except (IndexError, KeyError, ValueError):
        return time.time() + 23 * 3600


def _find(data: Any, keys: tuple[str, ...], depth: int = 0) -> Any:
    """Pierwsza wartość pod jednym z kluczy (szuka też w zagnieżdżonych obiektach)."""
    if not isinstance(data, dict) or depth > 3:
        return None
    for key in keys:
        if data.get(key) is not None:
            return data[key]
    for value in data.values():
        if isinstance(value, dict):
            found = _find(value, keys, depth + 1)
            if found is not None:
                return found
    return None


def _as_list(raw: Any, *keys: str) -> list[dict[str, Any]]:
    if isinstance(raw, list):
        return [r for r in raw if isinstance(r, dict)]
    if isinstance(raw, dict):
        for key in (*keys, "data", "items", "results"):
            if isinstance(raw.get(key), list):
                return [r for r in raw[key] if isinstance(r, dict)]
        return [raw]
    return []


def _num(value: Any) -> float | None:
    try:
        return float(value) if value is not None else None
    except (TypeError, ValueError):
        return None


CAL_WORDS = ("calor", "kcal", "kilocal", "energy")
CAL_EXCLUDE = ("goal", "consum", "remain", "net", "intake", "target", "food", "deficit", "average", "avg")


def _flatten(data: Any, prefix: str = "", out: dict[str, Any] | None = None, depth: int = 0) -> dict[str, Any]:
    """Spłaszcza zagnieżdżone obiekty do ścieżek 'a.b.c' (małymi literami)."""
    out = {} if out is None else out
    if isinstance(data, dict) and depth <= 5:
        for key, value in data.items():
            path = f"{prefix}.{key}".lower() if prefix else str(key).lower()
            if isinstance(value, dict):
                _flatten(value, path, out, depth + 1)
            elif isinstance(value, bool):
                continue
            elif isinstance(value, (int, float, str)):
                out[path] = value
    return out


def _pick_calories(flat: dict[str, Any], kind: str) -> float | None:
    """Kalorie wybrane po kształcie ścieżki, gdy znane nazwy pól nie pasują.

    Działa dla układów typu {"calories": {"total": …, "active": …, "bmr": …}}
    i podobnych grupowanych odpowiedzi API v2.
    """
    words = {
        "active": ("active",),
        "bmr": ("bmr", "resting", "basal"),
        "total": ("total", "burned", "wellness"),
    }[kind]
    best: float | None = None
    for path, value in flat.items():
        number = _num(value) if not isinstance(value, str) else None
        if number is None or not any(w in path for w in CAL_WORDS):
            continue
        if any(e in path for e in CAL_EXCLUDE):
            continue
        if kind == "active" and "inactive" in path:
            continue
        if kind == "total" and any(w in path for w in ("active", "bmr", "resting", "basal")):
            continue
        if any(w in path for w in words):
            return number
        if kind == "total" and best is None and path.rsplit(".", 1)[-1] in (
            "calories",
            "kilocalories",
            "kcal",
            "value",
        ):
            best = number
    return best


def parse_daily(item: dict[str, Any]) -> tuple[str, dict[str, Any]] | None:
    day = _find(item, ("calendarDate", "summaryDate", "date", "day"))
    if not day:
        return None
    day = str(day)[:10]
    flat = _flatten(item)
    total = _num(_find(item, ("totalKilocalories", "burnedTotal", "totalCalories", "totalKcal")))
    active = _num(_find(item, ("activeKilocalories", "burnedActive", "activeCalories", "activeKcal")))
    bmr = _num(_find(item, ("bmrKilocalories", "burnedResting", "bmrCalories", "bmrKcal")))
    if total is None:
        total = _pick_calories(flat, "total")
    if active is None:
        active = _pick_calories(flat, "active")
    if bmr is None:
        bmr = _pick_calories(flat, "bmr")
    if total is None and active is not None and bmr is not None:
        total = active + bmr
    steps_raw = _find(item, ("totalSteps", "steps"))
    if isinstance(steps_raw, dict):  # API v2: movement.steps = {"value": …, "goal": …}
        steps_raw = steps_raw.get("value")
    steps = _num(steps_raw)
    return day, {
        "total_kcal": round(total) if total is not None else None,
        "active_kcal": round(active) if active is not None else None,
        "bmr_kcal": round(bmr) if bmr is not None else None,
        "steps": int(steps) if steps is not None else None,
    }


def parse_activity(item: dict[str, Any]) -> dict[str, Any] | None:
    activity_id = item.get("activityId") or item.get("id")
    if activity_id is None:
        return None
    start = str(item.get("startTimeLocal") or item.get("startTimeGMT") or "")
    type_info = item.get("activityType")
    activity_type = type_info.get("typeKey") if isinstance(type_info, dict) else type_info
    duration = _num(item.get("duration") or item.get("movingDuration"))
    distance = _num(item.get("distance"))
    kcal = _num(item.get("calories") or item.get("activeKilocalories"))
    return {
        "id": str(activity_id),
        "date": start[:10] or None,
        "start": start or None,
        "name": item.get("activityName") or activity_type or "Aktywność",
        "type": activity_type,
        "duration_s": round(duration) if duration is not None else None,
        "distance_m": round(distance) if distance is not None else None,
        "kcal": round(kcal) if kcal is not None else None,
    }


class GarminClient:
    """Asynchroniczny klient Personal API."""

    def __init__(self, session: aiohttp.ClientSession, api_key: str) -> None:
        self._session = session
        self._api_key = api_key.strip()
        self._token: str | None = None
        self._token_expires = 0.0
        self.last_daily_paths: dict[str, Any] = {}

    async def _get_token(self, force: bool = False) -> str:
        if not force and self._token and self._token_expires - time.time() > TOKEN_REFRESH_MARGIN:
            return self._token
        try:
            async with self._session.post(
                f"{GARMIN_BASE_URL}{GARMIN_TOKEN_PATH}",
                headers={"Accept": "*/*", "Authorization": f"ApiKey {self._api_key}"},
                timeout=TIMEOUT,
            ) as resp:
                text = (await resp.text()).strip()
                if resp.status in (401, 403):
                    raise GarminAuthError("Garmin odrzucił klucz Personal API (wygasł albo jest błędny).")
                if resp.status != 200 or not text:
                    raise GarminError(f"Garmin: błąd pobierania tokenu ({resp.status}).")
        except (aiohttp.ClientError, asyncio.TimeoutError) as err:
            raise GarminError(f"Garmin: brak połączenia ({err}).") from err
        self._token = text
        self._token_expires = _jwt_expiration(text)
        return text

    async def _get(self, path: str, params: dict[str, Any] | None = None) -> Any:
        for attempt in (0, 1):
            token = await self._get_token(force=attempt == 1)
            try:
                async with self._session.get(
                    f"{GARMIN_BASE_URL}{path}",
                    headers={"Accept": "application/json", "Authorization": f"Bearer {token}"},
                    params=params,
                    timeout=TIMEOUT,
                ) as resp:
                    if resp.status == 401 and attempt == 0:
                        continue
                    if resp.status in (401, 403):
                        raise GarminAuthError("Garmin odmówił dostępu do danych.")
                    if resp.status == 204:
                        return None
                    if resp.status != 200:
                        raise GarminError(f"Garmin: {path} zwrócił {resp.status}.")
                    text = await resp.text()
                    return json.loads(text) if text.strip() else None
            except (aiohttp.ClientError, asyncio.TimeoutError) as err:
                raise GarminError(f"Garmin: brak połączenia ({err}).") from err
        return None

    async def async_validate(self) -> None:
        await self._get_token(force=True)

    async def async_daily_summaries_raw(self, start: date, end: date) -> Any:
        return await self._get(
            "/usersummary-service/v2/dailysummaries",
            {"startDate": start.isoformat(), "endDate": end.isoformat()},
        )

    async def async_activities_raw(self, start: date, end: date, limit: int = 100) -> Any:
        return await self._get(
            "/activitylist-service/activities/search/activities",
            {
                "start": 0,
                "limit": limit,
                "startDate": start.isoformat(),
                "endDate": end.isoformat(),
            },
        )

    async def async_daily_summaries(self, start: date, end: date) -> dict[str, dict[str, Any]]:
        raw = await self.async_daily_summaries_raw(start, end)
        out: dict[str, dict[str, Any]] = {}
        items = _as_list(raw, "dailySummaries")
        for item in items:
            parsed = parse_daily(item)
            if parsed:
                out[parsed[0]] = parsed[1]
        if items:
            # Struktura jednego dnia (same ścieżki i liczby) — do diagnozy formatu API.
            self.last_daily_paths = {
                k: v for k, v in _flatten(items[-1]).items() if not isinstance(v, str) or len(v) <= 40
            }
        return out

    async def async_activities(self, start: date, end: date) -> list[dict[str, Any]]:
        raw = await self.async_activities_raw(start, end)
        out = []
        for item in _as_list(raw, "activityList", "activities"):
            parsed = parse_activity(item)
            if parsed:
                out.append(parsed)
        return out
