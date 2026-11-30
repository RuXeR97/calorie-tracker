"""Sensory: bilans dnia, zapotrzebowanie, waga."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorEntityDescription,
    SensorStateClass,
)
from homeassistant.const import UnitOfMass
from homeassistant.core import HomeAssistant
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from . import KalorieConfigEntry
from .const import DOMAIN, NAME
from .coordinator import KalorieCoordinator

KCAL = "kcal"


def _get(data: dict[str, Any], *path: str) -> Any:
    for key in path:
        if not isinstance(data, dict):
            return None
        data = data.get(key)
    return data


@dataclass(frozen=True, kw_only=True)
class KalorieSensorDescription(SensorEntityDescription):
    value_fn: Callable[[dict[str, Any]], Any]
    attrs_fn: Callable[[dict[str, Any]], dict[str, Any]] | None = None


SENSORS: tuple[KalorieSensorDescription, ...] = (
    KalorieSensorDescription(
        key="eaten_today",
        name="Zjedzone dziś",
        icon="mdi:food-apple",
        native_unit_of_measurement=KCAL,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=0,
        value_fn=lambda s: _get(s, "eaten", "kcal"),
        attrs_fn=lambda s: {
            "białko_g": _get(s, "eaten", "protein"),
            "tłuszcz_g": _get(s, "eaten", "fat"),
            "węglowodany_g": _get(s, "eaten", "carbs"),
            "posiłki": len(s.get("meals", [])),
        },
    ),
    KalorieSensorDescription(
        key="protein_today",
        name="Białko dziś",
        icon="mdi:food-steak",
        native_unit_of_measurement="g",
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=0,
        value_fn=lambda s: _get(s, "eaten", "protein"),
    ),
    KalorieSensorDescription(
        key="target",
        name="Cel kaloryczny",
        icon="mdi:target",
        native_unit_of_measurement=KCAL,
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=lambda s: s.get("target_kcal"),
        attrs_fn=lambda s: {"ostrzeżenia": s.get("warnings", [])},
    ),
    KalorieSensorDescription(
        key="remaining",
        name="Pozostało dziś",
        icon="mdi:silverware-fork-knife",
        native_unit_of_measurement=KCAL,
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=lambda s: s.get("remaining_kcal"),
    ),
    KalorieSensorDescription(
        key="tdee",
        name="Zapotrzebowanie (TDEE)",
        icon="mdi:fire",
        native_unit_of_measurement=KCAL,
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=lambda s: _get(s, "tdee", "value"),
        attrs_fn=lambda s: {
            "źródło": _get(s, "tdee", "source"),
            "adaptacyjne": _get(s, "tdee", "adaptive", "tdee"),
            "garmin": _get(s, "tdee", "garmin", "tdee"),
            "wzór": _get(s, "tdee", "formula"),
            "waga_adaptacyjnego": _get(s, "tdee", "adaptive_weight"),
        },
    ),
    KalorieSensorDescription(
        key="garmin_burned_today",
        name="Spalone dziś (Garmin)",
        icon="mdi:run",
        native_unit_of_measurement=KCAL,
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=lambda s: _get(s, "garmin_today", "total_kcal"),
        attrs_fn=lambda s: {
            "aktywne_kcal": _get(s, "garmin_today", "active_kcal"),
            "bmr_kcal": _get(s, "garmin_today", "bmr_kcal"),
            "kroki": _get(s, "garmin_today", "steps"),
        },
    ),
    KalorieSensorDescription(
        key="weight",
        name="Waga",
        device_class=SensorDeviceClass.WEIGHT,
        native_unit_of_measurement=UnitOfMass.KILOGRAMS,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=1,
        value_fn=lambda s: _get(s, "weight", "last", "kg"),
        attrs_fn=lambda s: {"data_pomiaru": _get(s, "weight", "last", "date")},
    ),
    KalorieSensorDescription(
        key="weight_trend",
        name="Waga – trend",
        icon="mdi:chart-bell-curve-cumulative",
        device_class=SensorDeviceClass.WEIGHT,
        native_unit_of_measurement=UnitOfMass.KILOGRAMS,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=1,
        value_fn=lambda s: _get(s, "weight", "trend_kg"),
        attrs_fn=lambda s: {
            "cel_kg": _get(s, "weight", "goal_kg"),
            "do_celu_kg": _get(s, "weight", "to_goal_kg"),
        },
    ),
    KalorieSensorDescription(
        key="weight_rate",
        name="Tempo zmiany wagi",
        icon="mdi:trending-down",
        native_unit_of_measurement="kg/tydz.",
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=2,
        value_fn=lambda s: _get(s, "weight", "rate_kg_week"),
    ),
)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: KalorieConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    coordinator = entry.runtime_data.coordinator
    async_add_entities(KalorieSensor(coordinator, entry, d) for d in SENSORS)


class KalorieSensor(CoordinatorEntity[KalorieCoordinator], SensorEntity):
    _attr_has_entity_name = True
    entity_description: KalorieSensorDescription

    def __init__(
        self,
        coordinator: KalorieCoordinator,
        entry: KalorieConfigEntry,
        description: KalorieSensorDescription,
    ) -> None:
        super().__init__(coordinator)
        self.entity_description = description
        self._attr_unique_id = f"{entry.entry_id}_{description.key}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry.entry_id)},
            name=f"{NAME} – {entry.title}",
            manufacturer="Kalorie",
            entry_type=DeviceEntryType.SERVICE,
        )

    @property
    def native_value(self) -> Any:
        return self.entity_description.value_fn(self.coordinator.data or {})

    @property
    def extra_state_attributes(self) -> dict[str, Any] | None:
        if self.entity_description.attrs_fn is None:
            return None
        return self.entity_description.attrs_fn(self.coordinator.data or {})
