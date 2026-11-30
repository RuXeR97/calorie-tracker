"""Koordynator: synchronizacja z Garminem i przeliczanie bilansu."""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator
from homeassistant.util import dt as dt_util

from .calc import build_summary
from .const import (
    CONF_CLAUDE_API_KEY,
    CONF_CLAUDE_MODEL,
    CONF_GARMIN_API_KEY,
    DEFAULT_CLAUDE_MODEL,
    DOMAIN,
    GARMIN_BACKFILL_DAYS,
    GARMIN_RECENT_DAYS,
    GARMIN_SYNC_INTERVAL_MIN,
)
from .garmin import GarminAuthError, GarminClient, GarminError
from .store import KalorieData

_LOGGER = logging.getLogger(__name__)
GARMIN_CHUNK_DAYS = 14


def entry_option(entry: ConfigEntry, key: str, default: Any = None) -> Any:
    """Wartość z opcji integracji (jeśli zmieniona) albo z konfiguracji początkowej."""
    value = entry.options.get(key)
    if value in (None, ""):
        value = entry.data.get(key)
    return value if value not in (None, "") else default


@dataclass
class GarminStatus:
    configured: bool = False
    last_sync: datetime | None = None
    error: str | None = None
    auth_failed: bool = False


@dataclass
class KalorieRuntime:
    store: KalorieData
    coordinator: KalorieCoordinator
    extra: dict[str, Any] = field(default_factory=dict)


class KalorieCoordinator(DataUpdateCoordinator[dict[str, Any]]):
    """Co 30 min pobiera dane z Garmina i przelicza podsumowanie dnia."""

    config_entry: ConfigEntry

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry, store: KalorieData) -> None:
        super().__init__(
            hass,
            _LOGGER,
            config_entry=entry,
            name=f"{DOMAIN}_{entry.entry_id}",
            update_interval=timedelta(minutes=GARMIN_SYNC_INTERVAL_MIN),
        )
        self.store = store
        session = async_get_clientsession(hass)
        garmin_key = entry_option(entry, CONF_GARMIN_API_KEY)
        self.garmin = GarminClient(session, garmin_key) if garmin_key else None
        self.garmin_status = GarminStatus(configured=self.garmin is not None)

    @property
    def claude_api_key(self) -> str | None:
        return entry_option(self.config_entry, CONF_CLAUDE_API_KEY)

    @property
    def claude_model(self) -> str:
        return entry_option(self.config_entry, CONF_CLAUDE_MODEL, DEFAULT_CLAUDE_MODEL)

    def compute(self, day: date | None = None) -> dict[str, Any]:
        today = dt_util.now().date()
        return build_summary(
            self.store.profile,
            self.store.meals,
            self.store.weights,
            self.store.garmin_days,
            self.store.activities,
            today,
            day,
        )

    async def _async_update_data(self) -> dict[str, Any]:
        if self.garmin and not self.garmin_status.auth_failed:
            await self.async_sync_garmin()
        return self.compute()

    async def async_data_changed(self) -> None:
        """Zapis po zmianie danych i natychmiastowe odświeżenie sensorów."""
        await self.store.async_save()
        self.async_set_updated_data(self.compute())

    async def async_sync_garmin(self, days: int | None = None) -> None:
        assert self.garmin is not None
        today = dt_util.now().date()
        if days is None:
            days = GARMIN_RECENT_DAYS if self.store.garmin_days else GARMIN_BACKFILL_DAYS
        try:
            end = today
            remaining = days
            received: dict[str, dict] = {}
            while remaining > 0:
                chunk = min(GARMIN_CHUNK_DAYS, remaining)
                start = end - timedelta(days=chunk - 1)
                received.update(await self.garmin.async_daily_summaries(start, end))
                end = start - timedelta(days=1)
                remaining -= chunk
            for day, values in received.items():
                self.store.set_garmin_day(day, values)
            activity_start = today - timedelta(days=max(days, 7) - 1)
            for activity in await self.garmin.async_activities(activity_start, today):
                self.store.set_activity(activity)
        except GarminAuthError as err:
            # Nie odpytujemy dalej z błędnym kluczem — wymaga zmiany w opcjach.
            self.garmin_status.auth_failed = True
            self.garmin_status.error = str(err)
            _LOGGER.error("%s Zmień klucz w opcjach integracji Kalorie.", err)
            return
        except GarminError as err:
            self.garmin_status.error = str(err)
            _LOGGER.warning("Synchronizacja z Garminem nie powiodła się: %s", err)
            return
        self.garmin_status.error = None
        self.garmin_status.last_sync = dt_util.now()
        if not received:
            self.garmin_status.error = "Garmin nie zwrócił podsumowań dni za ostatnie dni."
            _LOGGER.warning("Garmin: brak podsumowań dziennych w odpowiedzi API")
        elif not any(v.get("total_kcal") for v in received.values()):
            self.garmin_status.error = (
                "Garmin przysłał dane dzienne, ale bez rozpoznanych kalorii (nieznany format API)."
            )
            _LOGGER.warning(
                "Garmin: nie rozpoznano pól kalorii. Struktura dnia: %s", self.garmin.last_daily_paths
            )
        self.store.prune(today)
        await self.store.async_save()
