"""Kalorie — liczenie kalorii, waga i zapotrzebowanie z Garmina w Home Assistant."""

from __future__ import annotations

import logging
from datetime import datetime

import voluptuous as vol

from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, ServiceCall, ServiceResponse, SupportsResponse, callback
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.event import async_track_time_change
from homeassistant.helpers.typing import ConfigType
from homeassistant.util import dt as dt_util

from .api import async_register_views
from .const import CONF_PROFILE_NAME, DOMAIN
from .coordinator import KalorieCoordinator, KalorieRuntime
from .garmin import GarminError
from .store import KalorieData

_LOGGER = logging.getLogger(__name__)
PLATFORMS = [Platform.SENSOR]
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

type KalorieConfigEntry = ConfigEntry[KalorieRuntime]

SERVICE_LOG_WEIGHT = "log_weight"
SERVICE_SYNC_GARMIN = "sync_garmin"
SERVICE_GARMIN_RAW = "garmin_raw"
ATTR_ENTRY = "config_entry_id"

LOG_WEIGHT_SCHEMA = vol.Schema(
    {
        vol.Required("weight"): vol.All(vol.Coerce(float), vol.Range(min=30, max=300)),
        vol.Optional("date"): cv.date,
        vol.Optional(ATTR_ENTRY): cv.string,
    }
)
SYNC_SCHEMA = vol.Schema({vol.Optional(ATTR_ENTRY): cv.string})
RAW_SCHEMA = vol.Schema({vol.Optional("date"): cv.date, vol.Optional(ATTR_ENTRY): cv.string})


async def async_setup(hass: HomeAssistant, config: ConfigType) -> None | bool:
    async_register_views(hass)
    _async_register_services(hass)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: KalorieConfigEntry) -> bool:
    store = KalorieData(hass, entry.entry_id, entry.data[CONF_PROFILE_NAME])
    await store.async_load()
    coordinator = KalorieCoordinator(hass, entry, store)
    entry.runtime_data = KalorieRuntime(store=store, coordinator=coordinator)
    await coordinator.async_config_entry_first_refresh()

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    entry.async_on_unload(entry.add_update_listener(_async_update_listener))

    @callback
    def _new_day(_now: datetime) -> None:
        coordinator.async_set_updated_data(coordinator.compute())

    entry.async_on_unload(async_track_time_change(hass, _new_day, hour=0, minute=0, second=5))
    return True


async def async_unload_entry(hass: HomeAssistant, entry: KalorieConfigEntry) -> bool:
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)


async def async_remove_entry(hass: HomeAssistant, entry: KalorieConfigEntry) -> None:
    await KalorieData(hass, entry.entry_id, "").async_remove()


async def _async_update_listener(hass: HomeAssistant, entry: KalorieConfigEntry) -> None:
    await hass.config_entries.async_reload(entry.entry_id)


def _entry_for_call(hass: HomeAssistant, call: ServiceCall) -> KalorieConfigEntry:
    entries = [
        e for e in hass.config_entries.async_entries(DOMAIN) if e.state is ConfigEntryState.LOADED
    ]
    if entry_id := call.data.get(ATTR_ENTRY):
        entries = [e for e in entries if e.entry_id == entry_id]
    if not entries:
        raise ServiceValidationError("Nie znaleziono profilu Kalorie.")
    return entries[0]


@callback
def _async_register_services(hass: HomeAssistant) -> None:
    async def log_weight(call: ServiceCall) -> None:
        entry = _entry_for_call(hass, call)
        day = (call.data.get("date") or dt_util.now().date()).isoformat()
        user = await hass.auth.async_get_user(call.context.user_id) if call.context.user_id else None
        entry.runtime_data.store.set_weight(day, call.data["weight"], user.name if user else None)
        await entry.runtime_data.coordinator.async_data_changed()

    async def sync_garmin(call: ServiceCall) -> None:
        entry = _entry_for_call(hass, call)
        coordinator = entry.runtime_data.coordinator
        if coordinator.garmin is None:
            raise ServiceValidationError("Garmin nie jest skonfigurowany w tym profilu.")
        coordinator.garmin_status.auth_failed = False
        await coordinator.async_sync_garmin()
        coordinator.async_set_updated_data(coordinator.compute())

    async def garmin_raw(call: ServiceCall) -> ServiceResponse:
        """Surowa odpowiedź Garmina z jednego dnia — do diagnozy mapowania pól."""
        entry = _entry_for_call(hass, call)
        coordinator = entry.runtime_data.coordinator
        if coordinator.garmin is None:
            raise ServiceValidationError("Garmin nie jest skonfigurowany w tym profilu.")
        day = call.data.get("date") or dt_util.now().date()
        try:
            dailies = await coordinator.garmin.async_daily_summaries_raw(day, day)
            activities = await coordinator.garmin.async_activities_raw(day, day, limit=5)
        except GarminError as err:
            raise HomeAssistantError(str(err)) from err
        return {
            "date": day.isoformat(),
            "daily_summaries": dailies,
            "activities": activities,
            "parsed": entry.runtime_data.store.garmin_days.get(day.isoformat()),
        }

    hass.services.async_register(DOMAIN, SERVICE_LOG_WEIGHT, log_weight, schema=LOG_WEIGHT_SCHEMA)
    hass.services.async_register(
        DOMAIN, SERVICE_GARMIN_RAW, garmin_raw, schema=RAW_SCHEMA, supports_response=SupportsResponse.ONLY
    )
    hass.services.async_register(DOMAIN, SERVICE_SYNC_GARMIN, sync_garmin, schema=SYNC_SCHEMA)
