"""Konfiguracja integracji z interfejsu Home Assistanta."""

from __future__ import annotations

from typing import Any

import voluptuous as vol

from homeassistant.config_entries import ConfigEntry, ConfigFlow, ConfigFlowResult, OptionsFlow
from homeassistant.core import callback
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.selector import (
    SelectSelector,
    SelectSelectorConfig,
    TextSelector,
    TextSelectorConfig,
    TextSelectorType,
)

from .claude import async_validate_key
from .const import (
    CLAUDE_MODELS,
    CONF_CLAUDE_API_KEY,
    CONF_CLAUDE_MODEL,
    CONF_GARMIN_API_KEY,
    CONF_PROFILE_NAME,
    DEFAULT_CLAUDE_MODEL,
    DOMAIN,
)
from .garmin import GarminAuthError, GarminClient, GarminError

PASSWORD = TextSelector(TextSelectorConfig(type=TextSelectorType.PASSWORD))
MODEL_SELECTOR = SelectSelector(SelectSelectorConfig(options=CLAUDE_MODELS, custom_value=True))


async def _validate(hass, data: dict[str, Any]) -> dict[str, str]:
    errors: dict[str, str] = {}
    session = async_get_clientsession(hass)
    if claude_key := data.get(CONF_CLAUDE_API_KEY):
        if not await async_validate_key(session, claude_key):
            errors[CONF_CLAUDE_API_KEY] = "invalid_claude_key"
    if garmin_key := data.get(CONF_GARMIN_API_KEY):
        try:
            await GarminClient(session, garmin_key).async_validate()
        except GarminAuthError:
            errors[CONF_GARMIN_API_KEY] = "invalid_garmin_key"
        except GarminError:
            errors[CONF_GARMIN_API_KEY] = "garmin_unreachable"
    return errors


class KalorieConfigFlow(ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        if user_input is not None:
            errors = await _validate(self.hass, user_input)
            if not errors:
                return self.async_create_entry(
                    title=user_input[CONF_PROFILE_NAME], data=user_input
                )
        schema = vol.Schema(
            {
                vol.Required(CONF_PROFILE_NAME): str,
                vol.Optional(CONF_CLAUDE_API_KEY): PASSWORD,
                vol.Optional(CONF_CLAUDE_MODEL, default=DEFAULT_CLAUDE_MODEL): MODEL_SELECTOR,
                vol.Optional(CONF_GARMIN_API_KEY): PASSWORD,
            }
        )
        return self.async_show_form(
            step_id="user",
            data_schema=self.add_suggested_values_to_schema(schema, user_input or {}),
            errors=errors,
        )

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        return KalorieOptionsFlow()


class KalorieOptionsFlow(OptionsFlow):
    """Zmiana kluczy API (np. gdy wygaśnie klucz Garmina) i modelu."""

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        current = {**self.config_entry.data, **self.config_entry.options}
        if user_input is not None:
            # Puste pole = bez zmian.
            to_check = {
                k: v
                for k, v in user_input.items()
                if k in (CONF_CLAUDE_API_KEY, CONF_GARMIN_API_KEY) and v and v != current.get(k)
            }
            errors = await _validate(self.hass, to_check)
            if not errors:
                options = dict(self.config_entry.options)
                for key in (CONF_CLAUDE_API_KEY, CONF_GARMIN_API_KEY):
                    if user_input.get(key):
                        options[key] = user_input[key]
                options[CONF_CLAUDE_MODEL] = user_input.get(CONF_CLAUDE_MODEL, DEFAULT_CLAUDE_MODEL)
                return self.async_create_entry(data=options)
        schema = vol.Schema(
            {
                vol.Optional(CONF_CLAUDE_API_KEY): PASSWORD,
                vol.Optional(
                    CONF_CLAUDE_MODEL, default=current.get(CONF_CLAUDE_MODEL, DEFAULT_CLAUDE_MODEL)
                ): MODEL_SELECTOR,
                vol.Optional(CONF_GARMIN_API_KEY): PASSWORD,
            }
        )
        return self.async_show_form(step_id="init", data_schema=schema, errors=errors)
