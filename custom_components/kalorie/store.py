"""Trwały magazyn danych (plik JSON w .storage Home Assistanta)."""

from __future__ import annotations

import re
import uuid
from copy import deepcopy
from datetime import date, timedelta
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .calc import item_totals, meal_totals
from .const import DEFAULT_PROFILE, MEAL_NAMES, STORAGE_KEY_PREFIX, STORAGE_VERSION

ACTIVITY_RETENTION_DAYS = 400
ITEM_FIELDS = ("kcal_100", "protein_100", "fat_100", "carbs_100")


def normalize_name(name: str) -> str:
    """Klucz słownika produktów: małe litery, bez interpunkcji i podwójnych spacji."""
    name = name.lower().strip()
    name = re.sub(r"[^\w%\s]", " ", name)
    return re.sub(r"\s+", " ", name).strip()


class KalorieData:
    """Dane jednego profilu (jednej osoby)."""

    def __init__(self, hass: HomeAssistant, entry_id: str, profile_name: str) -> None:
        self._store: Store[dict[str, Any]] = Store(
            hass, STORAGE_VERSION, f"{STORAGE_KEY_PREFIX}.{entry_id}"
        )
        self.data: dict[str, Any] = {
            "profile": {**DEFAULT_PROFILE, "name": profile_name},
            "meals": [],
            "weights": {},
            "foods": {},
            "garmin_days": {},
            "garmin_activities": {},
            "templates": {},
        }

    async def async_load(self) -> None:
        stored = await self._store.async_load()
        if stored:
            for key, value in stored.items():
                self.data[key] = value
            self.data["profile"] = {**DEFAULT_PROFILE, **self.data.get("profile", {})}

    async def async_save(self) -> None:
        await self._store.async_save(self.data)

    async def async_remove(self) -> None:
        await self._store.async_remove()

    # ------------------------------------------------------------ profil

    @property
    def profile(self) -> dict[str, Any]:
        return self.data["profile"]

    def update_profile(self, changes: dict[str, Any]) -> dict[str, Any]:
        self.data["profile"].update(changes)
        return self.profile

    # ------------------------------------------------------------ posiłki

    @property
    def meals(self) -> list[dict[str, Any]]:
        return self.data["meals"]

    def list_meals(self, start: str | None = None, end: str | None = None) -> list[dict[str, Any]]:
        return [
            deepcopy(m)
            for m in self.meals
            if (start is None or m["date"] >= start) and (end is None or m["date"] <= end)
        ]

    def get_meal(self, meal_id: str) -> dict[str, Any] | None:
        return next((m for m in self.meals if m["id"] == meal_id), None)

    def _clean_items(self, items: list[dict[str, Any]]) -> list[dict[str, Any]]:
        cleaned = []
        for item in items:
            clean = {
                "name": str(item["name"]).strip(),
                "grams": round(float(item.get("grams") or 0), 1),
                **{f: round(float(item.get(f) or 0), 1) for f in ITEM_FIELDS},
                "source": item.get("source", "manual"),
            }
            if item.get("confidence"):
                clean["confidence"] = item["confidence"]
            if item.get("note"):
                clean["note"] = str(item["note"])[:200]
            clean.update(item_totals(clean))
            cleaned.append(clean)
        return cleaned

    def add_meal(self, meal: dict[str, Any], added_by: str | None) -> dict[str, Any]:
        now = dt_util.now()
        record = {
            "id": uuid.uuid4().hex[:12],
            "date": meal.get("date") or now.date().isoformat(),
            "time": meal.get("time") or now.strftime("%H:%M"),
            "name": meal.get("name") or "Posiłek",
            "items": self._clean_items(meal.get("items", [])),
            "from_photo": bool(meal.get("from_photo")),
            "template_id": meal.get("template_id"),
            "added_by": added_by,
            "created_at": now.isoformat(),
        }
        self.meals.append(record)
        self._learn_foods(meal.get("items", []))
        return deepcopy(record)

    def update_meal(self, meal_id: str, changes: dict[str, Any], edited_by: str | None) -> dict[str, Any] | None:
        meal = self.get_meal(meal_id)
        if meal is None:
            return None
        for key in ("date", "time", "name"):
            if key in changes:
                meal[key] = changes[key]
        if "items" in changes:
            meal["items"] = self._clean_items(changes["items"])
            self._learn_foods(changes["items"])
        meal["edited_by"] = edited_by
        meal["edited_at"] = dt_util.now().isoformat()
        return deepcopy(meal)

    def delete_meal(self, meal_id: str) -> bool:
        before = len(self.meals)
        self.data["meals"] = [m for m in self.meals if m["id"] != meal_id]
        return len(self.meals) != before

    # ------------------------------------------------------------ typowe posiłki

    @property
    def templates(self) -> dict[str, dict[str, Any]]:
        return self.data.setdefault("templates", {})

    @staticmethod
    def _clean_categories(categories: list[str] | None) -> list[str]:
        chosen = set(categories or [])
        return [name for name in MEAL_NAMES if name in chosen]

    def _template_out(self, template: dict[str, Any]) -> dict[str, Any]:
        out = deepcopy(template)
        out["totals"] = meal_totals(out.get("items", []))
        return out

    def list_templates(self, category: str | None = None) -> list[dict[str, Any]]:
        items = [
            self._template_out(t)
            for t in self.templates.values()
            if not category or category in t.get("categories", [])
        ]
        items.sort(key=lambda t: (-t.get("uses", 0), t["name"].lower()))
        return items

    def get_template(self, template_id: str) -> dict[str, Any] | None:
        template = self.templates.get(template_id)
        return self._template_out(template) if template else None

    def add_template(self, data: dict[str, Any], added_by: str | None) -> dict[str, Any]:
        now = dt_util.now().isoformat()
        template_id = uuid.uuid4().hex[:12]
        self.templates[template_id] = {
            "id": template_id,
            "name": data["name"].strip(),
            "categories": self._clean_categories(data.get("categories")),
            "items": self._clean_items(data["items"]),
            "photo": False,
            "uses": 0,
            "last_used": None,
            "created_by": added_by,
            "created_at": now,
            "updated_at": now,
        }
        self._learn_foods(data["items"])
        return self._template_out(self.templates[template_id])

    def update_template(
        self, template_id: str, changes: dict[str, Any], edited_by: str | None
    ) -> dict[str, Any] | None:
        template = self.templates.get(template_id)
        if template is None:
            return None
        if "name" in changes:
            template["name"] = changes["name"].strip()
        if "categories" in changes:
            template["categories"] = self._clean_categories(changes["categories"])
        if "items" in changes:
            template["items"] = self._clean_items(changes["items"])
            self._learn_foods(changes["items"])
        template["edited_by"] = edited_by
        template["updated_at"] = dt_util.now().isoformat()
        return self._template_out(template)

    def set_template_photo(self, template_id: str, has_photo: bool) -> None:
        if template := self.templates.get(template_id):
            template["photo"] = has_photo
            template["updated_at"] = dt_util.now().isoformat()

    def delete_template(self, template_id: str) -> bool:
        return self.templates.pop(template_id, None) is not None

    def mark_template_used(self, template_id: str) -> None:
        if template := self.templates.get(template_id):
            template["uses"] = template.get("uses", 0) + 1
            template["last_used"] = dt_util.now().isoformat()

    # ------------------------------------------------------------ słownik produktów

    @property
    def foods(self) -> dict[str, dict[str, Any]]:
        return self.data["foods"]

    def match_food(self, name: str) -> dict[str, Any] | None:
        key = normalize_name(name)
        if key in self.foods:
            return self.foods[key]
        for food in self.foods.values():
            if key in (food.get("aliases") or []):
                return food
        return None

    def _learn_foods(self, items: list[dict[str, Any]]) -> None:
        """Zapamiętuje wartości odżywcze produktów z zapisanego posiłku.

        Pozycje poprawione ręcznie (edited=True) albo wpisane ręcznie
        nadpisują słownik i są oznaczane jako sprawdzone. Szacunki AI
        trafiają do słownika tylko wtedy, gdy produktu jeszcze tam nie ma.
        """
        now = dt_util.now().isoformat()
        for item in items:
            name = str(item.get("name", "")).strip()
            key = normalize_name(name)
            if not key or not item.get("kcal_100"):
                continue
            verified = bool(item.get("edited")) or item.get("source") == "manual"
            existing = self.match_food(name)
            if existing and not verified:
                existing["uses"] = existing.get("uses", 0) + 1
                continue
            target_key = normalize_name(existing["name"]) if existing else key
            values = {f: round(float(item.get(f) or 0), 1) for f in ITEM_FIELDS}
            record = self.foods.get(target_key, {"name": name, "aliases": [], "uses": 0})
            record.update(values)
            record["verified"] = verified or record.get("verified", False)
            record["uses"] = record.get("uses", 0) + 1
            record["updated_at"] = now
            self.foods[target_key] = record

    def upsert_food(self, food: dict[str, Any]) -> dict[str, Any]:
        key = normalize_name(food["name"])
        record = self.foods.get(key, {"name": food["name"].strip(), "aliases": [], "uses": 0})
        for field in ITEM_FIELDS:
            if field in food:
                record[field] = round(float(food[field]), 1)
        if "aliases" in food:
            record["aliases"] = sorted({normalize_name(a) for a in food["aliases"] if a})
        record["verified"] = True
        record["updated_at"] = dt_util.now().isoformat()
        self.foods[key] = record
        return {"key": key, **record}

    def delete_food(self, key: str) -> bool:
        return self.foods.pop(key, None) is not None

    def search_foods(self, query: str | None, limit: int = 50) -> list[dict[str, Any]]:
        q = normalize_name(query or "")
        items = [
            {"key": k, **v}
            for k, v in self.foods.items()
            if not q or q in k or any(q in a for a in v.get("aliases", []))
        ]
        items.sort(key=lambda f: (-f.get("uses", 0), f["name"]))
        return items[:limit]

    def popular_food_names(self, limit: int = 150) -> list[str]:
        return [f["name"] for f in self.search_foods(None, limit)]

    # ------------------------------------------------------------ waga

    @property
    def weights(self) -> dict[str, dict[str, Any]]:
        return self.data["weights"]

    def set_weight(self, day: str, kg: float, added_by: str | None) -> dict[str, Any]:
        record = {"kg": round(float(kg), 2), "added_by": added_by, "at": dt_util.now().isoformat()}
        self.weights[day] = record
        return {"date": day, **record}

    def delete_weight(self, day: str) -> bool:
        return self.weights.pop(day, None) is not None

    # ------------------------------------------------------------ Garmin

    @property
    def garmin_days(self) -> dict[str, dict[str, Any]]:
        return self.data["garmin_days"]

    @property
    def activities(self) -> list[dict[str, Any]]:
        return list(self.data["garmin_activities"].values())

    def set_garmin_day(self, day: str, values: dict[str, Any]) -> None:
        self.garmin_days[day] = {**values, "synced_at": dt_util.now().isoformat()}

    def set_activity(self, activity: dict[str, Any]) -> None:
        self.data["garmin_activities"][str(activity["id"])] = activity

    def prune(self, today: date) -> None:
        cutoff = (today - timedelta(days=ACTIVITY_RETENTION_DAYS)).isoformat()
        self.data["garmin_activities"] = {
            k: v for k, v in self.data["garmin_activities"].items() if (v.get("date") or "") >= cutoff
        }
        self.data["garmin_days"] = {k: v for k, v in self.garmin_days.items() if k >= cutoff}
