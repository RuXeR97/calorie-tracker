"""REST API dla aplikacji mobilnej (autoryzacja tokenem Home Assistanta)."""

from __future__ import annotations

from datetime import date, timedelta
from http import HTTPStatus
from typing import Any

import voluptuous as vol
from aiohttp import web

from homeassistant.components.http import HomeAssistantView
from homeassistant.components.http.auth import async_sign_path
from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.util import dt as dt_util

from .calc import item_totals, weights_series
from .claude import ClaudeError, async_parse_food
from .const import API_BASE, DOMAIN, MAX_PHOTO_BYTES, MEAL_NAMES
from .coordinator import KalorieRuntime
from .garmin import GarminError
from .photos import PhotoError, async_delete_photo, async_save_photo, decode_photo, photo_path

DATE_RE = r"^\d{4}-\d{2}-\d{2}$"
TIME_RE = r"^\d{2}:\d{2}$"
MAX_IMAGE_B64 = 12 * 1024 * 1024

_num = vol.All(vol.Coerce(float), vol.Range(min=0, max=100000))

ITEM_SCHEMA = vol.Schema(
    {
        vol.Required("name"): vol.All(str, vol.Strip, vol.Length(min=1, max=120)),
        vol.Optional("grams", default=0): _num,
        vol.Optional("kcal_100", default=0): vol.All(vol.Coerce(float), vol.Range(min=0, max=950)),
        vol.Optional("protein_100", default=0): vol.All(vol.Coerce(float), vol.Range(min=0, max=100)),
        vol.Optional("fat_100", default=0): vol.All(vol.Coerce(float), vol.Range(min=0, max=100)),
        vol.Optional("carbs_100", default=0): vol.All(vol.Coerce(float), vol.Range(min=0, max=100)),
        vol.Optional("source", default="manual"): vol.In(["ai", "dict", "manual"]),
        vol.Optional("confidence"): vol.In(["high", "medium", "low"]),
        vol.Optional("note"): vol.Any(None, vol.All(str, vol.Length(max=300))),
        vol.Optional("edited", default=False): bool,
    },
    extra=vol.REMOVE_EXTRA,
)

MEAL_SCHEMA = vol.Schema(
    {
        vol.Optional("date"): vol.Match(DATE_RE),
        vol.Optional("time"): vol.Match(TIME_RE),
        vol.Optional("name"): vol.All(str, vol.Strip, vol.Length(min=1, max=40)),
        vol.Required("items"): vol.All([ITEM_SCHEMA], vol.Length(min=1, max=60)),
        vol.Optional("from_photo", default=False): bool,
        vol.Optional("template_id"): vol.Any(None, vol.All(str, vol.Length(max=40))),
    },
    extra=vol.REMOVE_EXTRA,
)

MEAL_UPDATE_SCHEMA = vol.Schema(
    {
        vol.Optional("date"): vol.Match(DATE_RE),
        vol.Optional("time"): vol.Match(TIME_RE),
        vol.Optional("name"): vol.All(str, vol.Strip, vol.Length(min=1, max=40)),
        vol.Optional("items"): vol.All([ITEM_SCHEMA], vol.Length(min=1, max=60)),
    },
    extra=vol.REMOVE_EXTRA,
)

PARSE_SCHEMA = vol.Schema(
    {
        vol.Optional("image_base64"): vol.All(str, vol.Length(min=100, max=MAX_IMAGE_B64)),
        vol.Optional("media_type", default="image/jpeg"): vol.In(
            ["image/jpeg", "image/png", "image/webp"]
        ),
        vol.Optional("text"): vol.All(str, vol.Strip, vol.Length(min=1, max=4000)),
        vol.Optional("hint"): vol.All(str, vol.Length(max=500)),
    },
    extra=vol.REMOVE_EXTRA,
)

WEIGHT_SCHEMA = vol.Schema(
    {
        vol.Required("kg"): vol.All(vol.Coerce(float), vol.Range(min=30, max=300)),
        vol.Optional("date"): vol.Match(DATE_RE),
    },
    extra=vol.REMOVE_EXTRA,
)

PROFILE_SCHEMA = vol.Schema(
    {
        vol.Optional("name"): vol.All(str, vol.Strip, vol.Length(min=1, max=40)),
        vol.Optional("sex"): vol.In(["male", "female"]),
        vol.Optional("birth_year"): vol.Any(None, vol.All(vol.Coerce(int), vol.Range(min=1920, max=2015))),
        vol.Optional("height_cm"): vol.All(vol.Coerce(float), vol.Range(min=100, max=250)),
        vol.Optional("goal_weight_kg"): vol.Any(None, vol.All(vol.Coerce(float), vol.Range(min=30, max=300))),
        vol.Optional("deficit_kcal"): vol.All(vol.Coerce(int), vol.Range(min=0, max=1200)),
        vol.Optional("tdee_window_days"): vol.All(vol.Coerce(int), vol.Range(min=14, max=42)),
    },
    extra=vol.REMOVE_EXTRA,
)

FOOD_SCHEMA = vol.Schema(
    {
        vol.Required("name"): vol.All(str, vol.Strip, vol.Length(min=1, max=120)),
        vol.Required("kcal_100"): vol.All(vol.Coerce(float), vol.Range(min=0, max=950)),
        vol.Optional("protein_100", default=0): vol.All(vol.Coerce(float), vol.Range(min=0, max=100)),
        vol.Optional("fat_100", default=0): vol.All(vol.Coerce(float), vol.Range(min=0, max=100)),
        vol.Optional("carbs_100", default=0): vol.All(vol.Coerce(float), vol.Range(min=0, max=100)),
        vol.Optional("aliases"): [vol.All(str, vol.Length(max=120))],
    },
    extra=vol.REMOVE_EXTRA,
)


_photo_b64 = vol.All(str, vol.Length(min=100, max=MAX_PHOTO_BYTES * 4 // 3 + 200))
_categories = vol.All([vol.In(MEAL_NAMES)], vol.Length(max=len(MEAL_NAMES)))

TEMPLATE_SCHEMA = vol.Schema(
    {
        vol.Required("name"): vol.All(str, vol.Strip, vol.Length(min=1, max=60)),
        vol.Optional("categories", default=[]): _categories,
        vol.Required("items"): vol.All([ITEM_SCHEMA], vol.Length(min=1, max=60)),
        vol.Optional("photo_base64"): _photo_b64,
    },
    extra=vol.REMOVE_EXTRA,
)

TEMPLATE_UPDATE_SCHEMA = vol.Schema(
    {
        vol.Optional("name"): vol.All(str, vol.Strip, vol.Length(min=1, max=60)),
        vol.Optional("categories"): _categories,
        vol.Optional("items"): vol.All([ITEM_SCHEMA], vol.Length(min=1, max=60)),
        vol.Optional("photo_base64"): _photo_b64,
        vol.Optional("remove_photo", default=False): bool,
    },
    extra=vol.REMOVE_EXTRA,
)

PHOTO_URL_LIFETIME = timedelta(days=2)


@callback
def async_register_views(hass: HomeAssistant) -> None:
    for view in (
        ProfilesView,
        SummaryView,
        MealsView,
        MealView,
        ParseView,
        WeightView,
        WeightDayView,
        FoodsView,
        FoodView,
        ProfileView,
        GarminSyncView,
        GarminRawView,
        TemplatesView,
        TemplateView,
        TemplatePhotoView,
    ):
        hass.http.register_view(view())


def _user_name(request: web.Request) -> str | None:
    user = request.get("hass_user")
    return user.name if user else None


class KalorieView(HomeAssistantView):
    """Wspólne metody: wybór profilu i walidacja."""

    requires_auth = True

    def _entry(self, request: web.Request) -> ConfigEntry:
        hass: HomeAssistant = request.app["hass"]
        entries = [
            e
            for e in hass.config_entries.async_entries(DOMAIN)
            if e.state is ConfigEntryState.LOADED
        ]
        profile = request.query.get("profile")
        if profile:
            entries = [e for e in entries if e.entry_id == profile]
        if not entries:
            raise web.HTTPNotFound(text="Brak skonfigurowanego profilu Kalorie.")
        return entries[0]

    def _runtime(self, request: web.Request) -> KalorieRuntime:
        return self._entry(request).runtime_data

    async def _body(self, request: web.Request, schema: vol.Schema) -> dict[str, Any]:
        try:
            data = await request.json()
        except ValueError as err:
            raise web.HTTPBadRequest(text="Nieprawidłowy JSON.") from err
        try:
            return schema(data)
        except vol.Invalid as err:
            raise web.HTTPBadRequest(text=f"Nieprawidłowe dane: {err}") from err

    @staticmethod
    def _date_param(request: web.Request, name: str) -> str | None:
        value = request.query.get(name)
        if value is None:
            return None
        try:
            return date.fromisoformat(value).isoformat()
        except ValueError as err:
            raise web.HTTPBadRequest(text=f"Nieprawidłowa data: {name}") from err


class ProfilesView(KalorieView):
    url = f"{API_BASE}/profiles"
    name = "api:kalorie:profiles"

    async def get(self, request: web.Request) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        profiles = [
            {
                "id": e.entry_id,
                "name": e.runtime_data.store.profile.get("name") or e.title,
                "garmin": e.runtime_data.coordinator.garmin is not None,
            }
            for e in hass.config_entries.async_entries(DOMAIN)
            if e.state is ConfigEntryState.LOADED
        ]
        return self.json({"profiles": profiles, "user": _user_name(request)})


class SummaryView(KalorieView):
    url = f"{API_BASE}/summary"
    name = "api:kalorie:summary"

    async def get(self, request: web.Request) -> web.Response:
        runtime = self._runtime(request)
        day = self._date_param(request, "date")
        coordinator = runtime.coordinator
        summary = coordinator.compute(date.fromisoformat(day) if day else None)
        status = coordinator.garmin_status
        summary["garmin_status"] = {
            "configured": status.configured,
            "last_sync": status.last_sync.isoformat() if status.last_sync else None,
            "error": status.error,
        }
        summary["meal_names"] = MEAL_NAMES
        summary["user"] = _user_name(request)
        summary["ai_configured"] = bool(coordinator.claude_api_key)
        return self.json(summary)


class MealsView(KalorieView):
    url = f"{API_BASE}/meals"
    name = "api:kalorie:meals"

    async def get(self, request: web.Request) -> web.Response:
        store = self._runtime(request).store
        meals = store.list_meals(self._date_param(request, "from"), self._date_param(request, "to"))
        return self.json({"meals": meals})

    async def post(self, request: web.Request) -> web.Response:
        runtime = self._runtime(request)
        data = await self._body(request, MEAL_SCHEMA)
        meal = runtime.store.add_meal(data, _user_name(request))
        if data.get("template_id"):
            runtime.store.mark_template_used(data["template_id"])
        await runtime.coordinator.async_data_changed()
        return self.json(meal, HTTPStatus.CREATED)


class MealView(KalorieView):
    url = API_BASE + "/meals/{meal_id}"
    name = "api:kalorie:meal"

    async def put(self, request: web.Request, meal_id: str) -> web.Response:
        runtime = self._runtime(request)
        data = await self._body(request, MEAL_UPDATE_SCHEMA)
        meal = runtime.store.update_meal(meal_id, data, _user_name(request))
        if meal is None:
            return self.json_message("Nie ma takiego posiłku.", HTTPStatus.NOT_FOUND)
        await runtime.coordinator.async_data_changed()
        return self.json(meal)

    async def delete(self, request: web.Request, meal_id: str) -> web.Response:
        runtime = self._runtime(request)
        if not runtime.store.delete_meal(meal_id):
            return self.json_message("Nie ma takiego posiłku.", HTTPStatus.NOT_FOUND)
        await runtime.coordinator.async_data_changed()
        return self.json({"deleted": meal_id})


class ParseView(KalorieView):
    """Zdjęcie kartki albo tekst → lista produktów z wartościami odżywczymi."""

    url = f"{API_BASE}/parse"
    name = "api:kalorie:parse"

    async def post(self, request: web.Request) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        runtime = self._runtime(request)
        data = await self._body(request, PARSE_SCHEMA)
        if not data.get("image_base64") and not data.get("text"):
            return self.json_message("Wyślij zdjęcie albo tekst.", HTTPStatus.BAD_REQUEST)
        coordinator = runtime.coordinator
        if not coordinator.claude_api_key:
            return self.json_message(
                "Brak klucza Claude API — dodaj go w opcjach integracji Kalorie.",
                HTTPStatus.SERVICE_UNAVAILABLE,
            )
        try:
            result = await async_parse_food(
                async_get_clientsession(hass),
                coordinator.claude_api_key,
                coordinator.claude_model,
                image_base64=data.get("image_base64"),
                media_type=data["media_type"],
                text=data.get("text"),
                hint=data.get("hint"),
                known_foods=runtime.store.popular_food_names(),
            )
        except ClaudeError as err:
            return self.json_message(str(err), HTTPStatus.BAD_GATEWAY)

        items = []
        for raw in result["items"]:
            try:
                item = ITEM_SCHEMA({**raw, "source": "ai"})
            except vol.Invalid:
                continue
            known = runtime.store.match_food(item["name"])
            if known:
                item.update(
                    name=known["name"],
                    kcal_100=known.get("kcal_100", item["kcal_100"]),
                    protein_100=known.get("protein_100", item["protein_100"]),
                    fat_100=known.get("fat_100", item["fat_100"]),
                    carbs_100=known.get("carbs_100", item["carbs_100"]),
                    source="dict",
                )
            item.update(item_totals(item))
            items.append(item)
        return self.json(
            {"meal_name": result.get("meal_name"), "items": items, "unreadable": result["unreadable"]}
        )


class WeightView(KalorieView):
    url = f"{API_BASE}/weight"
    name = "api:kalorie:weight"

    async def get(self, request: web.Request) -> web.Response:
        store = self._runtime(request).store
        try:
            days = max(7, min(730, int(request.query.get("days", 90))))
        except ValueError:
            days = 90
        return self.json({"series": weights_series(store.weights, days, dt_util.now().date())})

    async def post(self, request: web.Request) -> web.Response:
        runtime = self._runtime(request)
        data = await self._body(request, WEIGHT_SCHEMA)
        day = data.get("date") or dt_util.now().date().isoformat()
        record = runtime.store.set_weight(day, data["kg"], _user_name(request))
        await runtime.coordinator.async_data_changed()
        return self.json(record, HTTPStatus.CREATED)


class WeightDayView(KalorieView):
    url = API_BASE + "/weight/{day}"
    name = "api:kalorie:weight_day"

    async def delete(self, request: web.Request, day: str) -> web.Response:
        runtime = self._runtime(request)
        if not runtime.store.delete_weight(day):
            return self.json_message("Brak pomiaru z tego dnia.", HTTPStatus.NOT_FOUND)
        await runtime.coordinator.async_data_changed()
        return self.json({"deleted": day})


class FoodsView(KalorieView):
    url = f"{API_BASE}/foods"
    name = "api:kalorie:foods"

    async def get(self, request: web.Request) -> web.Response:
        store = self._runtime(request).store
        return self.json({"foods": store.search_foods(request.query.get("q"), limit=200)})

    async def post(self, request: web.Request) -> web.Response:
        runtime = self._runtime(request)
        data = await self._body(request, FOOD_SCHEMA)
        food = runtime.store.upsert_food(data)
        await runtime.coordinator.async_data_changed()
        return self.json(food)


class FoodView(KalorieView):
    url = API_BASE + "/foods/{key}"
    name = "api:kalorie:food"

    async def delete(self, request: web.Request, key: str) -> web.Response:
        runtime = self._runtime(request)
        if not runtime.store.delete_food(key):
            return self.json_message("Nie ma takiego produktu.", HTTPStatus.NOT_FOUND)
        await runtime.coordinator.async_data_changed()
        return self.json({"deleted": key})


class ProfileView(KalorieView):
    url = f"{API_BASE}/profile"
    name = "api:kalorie:profile"

    async def get(self, request: web.Request) -> web.Response:
        return self.json(self._runtime(request).store.profile)

    async def put(self, request: web.Request) -> web.Response:
        runtime = self._runtime(request)
        data = await self._body(request, PROFILE_SCHEMA)
        profile = runtime.store.update_profile(data)
        await runtime.coordinator.async_data_changed()
        return self.json(profile)


class GarminSyncView(KalorieView):
    url = f"{API_BASE}/garmin/sync"
    name = "api:kalorie:garmin_sync"

    async def post(self, request: web.Request) -> web.Response:
        runtime = self._runtime(request)
        coordinator = runtime.coordinator
        if coordinator.garmin is None:
            return self.json_message(
                "Garmin nie jest skonfigurowany — dodaj klucz Personal API w opcjach integracji.",
                HTTPStatus.SERVICE_UNAVAILABLE,
            )
        coordinator.garmin_status.auth_failed = False
        await coordinator.async_sync_garmin()
        coordinator.async_set_updated_data(coordinator.compute())
        status = coordinator.garmin_status
        return self.json(
            {
                "ok": status.error is None,
                "error": status.error,
                "last_sync": status.last_sync.isoformat() if status.last_sync else None,
            }
        )


class GarminRawView(KalorieView):
    """Surowe odpowiedzi Garmina — do sprawdzenia mapowania pól (tylko admin)."""

    url = f"{API_BASE}/garmin/raw"
    name = "api:kalorie:garmin_raw"

    async def get(self, request: web.Request) -> web.Response:
        user = request.get("hass_user")
        if not user or not user.is_admin:
            return self.json_message("Tylko dla administratora.", HTTPStatus.FORBIDDEN)
        coordinator = self._runtime(request).coordinator
        if coordinator.garmin is None:
            return self.json_message("Garmin nie jest skonfigurowany.", HTTPStatus.SERVICE_UNAVAILABLE)
        day = date.fromisoformat(self._date_param(request, "date") or dt_util.now().date().isoformat())
        try:
            dailies = await coordinator.garmin.async_daily_summaries_raw(day, day)
            activities = await coordinator.garmin.async_activities_raw(day, day, limit=10)
        except GarminError as err:
            return self.json_message(str(err), HTTPStatus.BAD_GATEWAY)
        return self.json({"daily_summaries": dailies, "activities": activities})


def _with_photo_url(hass: HomeAssistant, template: dict[str, Any], entry_id: str) -> dict[str, Any]:
    """Dodaje podpisany adres zdjęcia — działa w <Image> bez nagłówka z tokenem."""
    template["photo_url"] = (
        async_sign_path(
            hass,
            f"{API_BASE}/templates/{template['id']}/photo?profile={entry_id}&v={template['updated_at'][:19]}",
            PHOTO_URL_LIFETIME,
        )
        if template.get("photo")
        else None
    )
    return template


class TemplatesView(KalorieView):
    """Typowe posiłki: lista (opcjonalnie dla kategorii) i dodawanie."""

    url = f"{API_BASE}/templates"
    name = "api:kalorie:templates"

    async def get(self, request: web.Request) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        entry = self._entry(request)
        category = request.query.get("category") or None
        templates = [
            _with_photo_url(hass, t, entry.entry_id)
            for t in entry.runtime_data.store.list_templates(category)
        ]
        return self.json({"templates": templates})

    async def post(self, request: web.Request) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        entry = self._entry(request)
        runtime: KalorieRuntime = entry.runtime_data
        data = await self._body(request, TEMPLATE_SCHEMA)
        photo = None
        if data.get("photo_base64"):
            try:
                photo = decode_photo(data["photo_base64"])
            except PhotoError as err:
                return self.json_message(str(err), HTTPStatus.BAD_REQUEST)
        template = runtime.store.add_template(data, _user_name(request))
        if photo:
            await async_save_photo(hass, template["id"], photo)
            runtime.store.set_template_photo(template["id"], True)
            template = runtime.store.get_template(template["id"])
        await runtime.coordinator.async_data_changed()
        return self.json(_with_photo_url(hass, template, entry.entry_id), HTTPStatus.CREATED)


class TemplateView(KalorieView):
    url = API_BASE + "/templates/{template_id}"
    name = "api:kalorie:template"

    async def get(self, request: web.Request, template_id: str) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        entry = self._entry(request)
        template = entry.runtime_data.store.get_template(template_id)
        if template is None:
            return self.json_message("Nie ma takiego posiłku.", HTTPStatus.NOT_FOUND)
        return self.json(_with_photo_url(hass, template, entry.entry_id))

    async def put(self, request: web.Request, template_id: str) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        entry = self._entry(request)
        runtime: KalorieRuntime = entry.runtime_data
        data = await self._body(request, TEMPLATE_UPDATE_SCHEMA)
        photo = None
        if data.get("photo_base64"):
            try:
                photo = decode_photo(data["photo_base64"])
            except PhotoError as err:
                return self.json_message(str(err), HTTPStatus.BAD_REQUEST)
        template = runtime.store.update_template(template_id, data, _user_name(request))
        if template is None:
            return self.json_message("Nie ma takiego posiłku.", HTTPStatus.NOT_FOUND)
        if photo:
            await async_save_photo(hass, template_id, photo)
            runtime.store.set_template_photo(template_id, True)
        elif data.get("remove_photo"):
            await async_delete_photo(hass, template_id)
            runtime.store.set_template_photo(template_id, False)
        await runtime.coordinator.async_data_changed()
        return self.json(
            _with_photo_url(hass, runtime.store.get_template(template_id), entry.entry_id)
        )

    async def delete(self, request: web.Request, template_id: str) -> web.Response:
        hass: HomeAssistant = request.app["hass"]
        runtime = self._runtime(request)
        if not runtime.store.delete_template(template_id):
            return self.json_message("Nie ma takiego posiłku.", HTTPStatus.NOT_FOUND)
        await async_delete_photo(hass, template_id)
        await runtime.coordinator.async_data_changed()
        return self.json({"deleted": template_id})


class TemplatePhotoView(KalorieView):
    """Zdjęcie typowego posiłku (token w nagłówku albo podpisany adres)."""

    url = API_BASE + "/templates/{template_id}/photo"
    name = "api:kalorie:template_photo"

    async def get(self, request: web.Request, template_id: str) -> web.StreamResponse:
        hass: HomeAssistant = request.app["hass"]
        template = self._runtime(request).store.templates.get(template_id)
        path = photo_path(hass, template_id)
        if (
            not template
            or not template.get("photo")
            or not await hass.async_add_executor_job(path.is_file)
        ):
            return self.json_message("Brak zdjęcia.", HTTPStatus.NOT_FOUND)
        return web.FileResponse(
            path, headers={"Content-Type": "image/jpeg", "Cache-Control": "private, max-age=604800"}
        )
