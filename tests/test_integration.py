"""Testy integracji w prawdziwym Home Assistancie (pytest-homeassistant-custom-component)."""

from datetime import timedelta
from unittest.mock import patch

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.kalorie.const import (
    CONF_CLAUDE_API_KEY,
    CONF_GARMIN_API_KEY,
    CONF_PROFILE_NAME,
    DOMAIN,
    GARMIN_BASE_URL,
    GARMIN_TOKEN_PATH,
)

GARMIN_TOKEN = "aaa.eyJleHAiOjQxMDI0NDQ4MDB9.sig"  # exp = 2100 r.


async def _setup(hass: HomeAssistant, data: dict | None = None) -> MockConfigEntry:
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Ja",
        data={CONF_PROFILE_NAME: "Ja", CONF_CLAUDE_API_KEY: "sk-test", **(data or {})},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


def _state(hass, key):
    return hass.states.get(f"sensor.kalorie_ja_{key}")


async def test_meals_weight_and_sensors(hass, hass_client):
    await _setup(hass)
    client = await hass_client()
    today = dt_util.now().date().isoformat()

    resp = await client.post(
        "/api/kalorie/meals",
        json={
            "name": "Obiad",
            "items": [
                {"name": "Ryż biały", "grams": 80, "kcal_100": 350, "protein_100": 7, "carbs_100": 78, "source": "ai"},
                {"name": "Pierś z kurczaka", "grams": 150, "kcal_100": 110, "protein_100": 23, "fat_100": 1.5, "edited": True, "source": "ai"},
            ],
        },
    )
    assert resp.status == 201, await resp.text()
    meal = await resp.json()
    assert meal["date"] == today
    assert meal["items"][0]["kcal"] == 280

    resp = await client.post("/api/kalorie/weight", json={"kg": 107.4})
    assert resp.status == 201

    resp = await client.get("/api/kalorie/summary")
    summary = await resp.json()
    assert summary["eaten"]["kcal"] == 445
    assert summary["weight"]["last"]["kg"] == 107.4
    assert summary["user"]

    await hass.async_block_till_done()
    sensors = {s.entity_id: s.state for s in hass.states.async_all("sensor")}
    eaten = [v for k, v in sensors.items() if "zjedzone" in k]
    assert eaten == ["445.0"], sensors

    # słownik: obie pozycje zapamiętane, kurczak jako sprawdzony
    foods = await (await client.get("/api/kalorie/foods")).json()
    by_name = {f["name"]: f for f in foods["foods"]}
    assert by_name["Pierś z kurczaka"]["verified"] is True
    assert by_name["Ryż biały"]["verified"] is False

    # edycja i usunięcie
    resp = await client.put(f"/api/kalorie/meals/{meal['id']}", json={"name": "Kolacja"})
    assert (await resp.json())["name"] == "Kolacja"
    resp = await client.delete(f"/api/kalorie/meals/{meal['id']}")
    assert resp.status == 200
    summary = await (await client.get("/api/kalorie/summary")).json()
    assert summary["eaten"]["kcal"] == 0


async def test_validation_errors(hass, hass_client):
    await _setup(hass)
    client = await hass_client()
    resp = await client.post("/api/kalorie/meals", json={"items": []})
    assert resp.status == 400
    resp = await client.post("/api/kalorie/weight", json={"kg": 5})
    assert resp.status == 400


async def test_parse_uses_dictionary(hass, hass_client):
    await _setup(hass)
    client = await hass_client()
    await client.post(
        "/api/kalorie/foods",
        json={"name": "Twaróg półtłusty Piątnica", "kcal_100": 121, "protein_100": 18, "fat_100": 4, "carbs_100": 3.5, "aliases": ["twaróg"]},
    )
    fake = {
        "meal_name": "Śniadanie",
        "items": [
            {"name": "twaróg", "grams": 200, "kcal_100": 133, "protein_100": 17, "fat_100": 4.7, "carbs_100": 3.6, "confidence": "high"},
            {"name": "chleb żytni", "grams": 70, "kcal_100": 230, "protein_100": 6, "fat_100": 1.5, "carbs_100": 45, "confidence": "medium"},
        ],
        "unreadable": ["xyz"],
    }
    with patch("custom_components.kalorie.api.async_parse_food", return_value=fake) as mock:
        resp = await client.post("/api/kalorie/parse", json={"text": "twaróg 200g, chleb 70g"})
    assert resp.status == 200, await resp.text()
    data = await resp.json()
    assert mock.call_args.kwargs["known_foods"] == ["Twaróg półtłusty Piątnica"]
    twarog = data["items"][0]
    assert twarog["source"] == "dict"
    assert twarog["name"] == "Twaróg półtłusty Piątnica"
    assert twarog["kcal"] == 242
    assert data["items"][1]["source"] == "ai"
    assert data["unreadable"] == ["xyz"]


async def test_parse_without_key(hass, hass_client):
    await _setup(hass, {CONF_CLAUDE_API_KEY: ""})
    client = await hass_client()
    resp = await client.post("/api/kalorie/parse", json={"text": "jabłko 150 g"})
    assert resp.status == 503


async def test_garmin_sync(hass, hass_client, aioclient_mock):
    today = dt_util.now().date()
    yday = (today - timedelta(days=1)).isoformat()
    aioclient_mock.post(f"{GARMIN_BASE_URL}{GARMIN_TOKEN_PATH}", text=GARMIN_TOKEN)
    aioclient_mock.get(
        f"{GARMIN_BASE_URL}/usersummary-service/v2/dailysummaries",
        json={
            "data": [
                {"calendarDate": yday, "totalKilocalories": 3150, "activeKilocalories": 900, "bmrKilocalories": 2250, "totalSteps": 12000},
                {"calendarDate": today.isoformat(), "activeKilocalories": 300, "bmrKilocalories": 1100},
            ]
        },
    )
    aioclient_mock.get(
        f"{GARMIN_BASE_URL}/activitylist-service/activities/search/activities",
        json=[
            {"activityId": 123, "activityName": "Bieganie", "startTimeLocal": f"{yday} 07:00:00", "duration": 3600.5, "distance": 10050.2, "calories": 850, "activityType": {"typeKey": "running"}}
        ],
    )
    entry = await _setup(hass, {CONF_GARMIN_API_KEY: "garmin-key"})
    runtime = entry.runtime_data
    assert runtime.store.garmin_days[yday]["total_kcal"] == 3150
    assert runtime.store.garmin_days[today.isoformat()]["total_kcal"] == 1400
    assert runtime.store.activities[0]["type"] == "running"
    assert runtime.coordinator.garmin_status.error is None

    client = await hass_client()
    summary = await (await client.get("/api/kalorie/summary", params={"date": yday})).json()
    assert summary["activities"][0]["distance_m"] == 10050
    assert summary["garmin_today"]["steps"] == 12000

    resp = await client.post("/api/kalorie/garmin/sync")
    assert (await resp.json())["ok"] is True

    resp = await client.get("/api/kalorie/garmin/raw", params={"date": yday})
    assert resp.status == 200


async def test_garmin_bad_key_does_not_break_setup(hass, aioclient_mock):
    aioclient_mock.post(f"{GARMIN_BASE_URL}{GARMIN_TOKEN_PATH}", status=401, text="no")
    entry = await _setup(hass, {CONF_GARMIN_API_KEY: "bad"})
    status = entry.runtime_data.coordinator.garmin_status
    assert status.auth_failed is True
    assert "klucz" in status.error


async def test_service_log_weight(hass):
    entry = await _setup(hass)
    await hass.services.async_call(DOMAIN, "log_weight", {"weight": 106.9}, blocking=True)
    today = dt_util.now().date().isoformat()
    assert entry.runtime_data.store.weights[today]["kg"] == 106.9


async def test_config_flow(hass):
    result = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    assert result["type"] is FlowResultType.FORM
    with patch("custom_components.kalorie.config_flow.async_validate_key", return_value=False):
        result = await hass.config_entries.flow.async_configure(
            result["flow_id"], {CONF_PROFILE_NAME: "Ja", CONF_CLAUDE_API_KEY: "bad"}
        )
    assert result["errors"] == {CONF_CLAUDE_API_KEY: "invalid_claude_key"}
    with patch("custom_components.kalorie.config_flow.async_validate_key", return_value=True), patch(
        "custom_components.kalorie.async_setup_entry", return_value=True
    ):
        result = await hass.config_entries.flow.async_configure(
            result["flow_id"], {CONF_PROFILE_NAME: "Ja", CONF_CLAUDE_API_KEY: "good"}
        )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["title"] == "Ja"


async def test_data_persists_across_reload(hass, hass_client):
    entry = await _setup(hass)
    client = await hass_client()
    await client.post("/api/kalorie/weight", json={"kg": 107.0, "date": "2026-11-01"})
    await client.put("/api/kalorie/profile", json={"birth_year": 1986, "goal_weight_kg": 90})
    await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    store = entry.runtime_data.store
    assert store.weights["2026-11-01"]["kg"] == 107.0
    assert store.profile["goal_weight_kg"] == 90


async def test_garmin_unknown_format_reports_error_and_raw_service(hass, aioclient_mock):
    today = dt_util.now().date().isoformat()
    aioclient_mock.post(f"{GARMIN_BASE_URL}{GARMIN_TOKEN_PATH}", text=GARMIN_TOKEN)
    aioclient_mock.get(
        f"{GARMIN_BASE_URL}/usersummary-service/v2/dailysummaries",
        json={"data": [{"calendarDate": today, "movement": {"steps": 100}}]},
    )
    aioclient_mock.get(f"{GARMIN_BASE_URL}/activitylist-service/activities/search/activities", json=[])
    entry = await _setup(hass, {CONF_GARMIN_API_KEY: "garmin-key"})
    status = entry.runtime_data.coordinator.garmin_status
    assert status.error and "kalori" in status.error
    response = await hass.services.async_call(DOMAIN, "garmin_raw", {}, blocking=True, return_response=True)
    assert response["daily_summaries"]["data"][0]["movement"]["steps"] == 100
    assert response["parsed"]["steps"] == 100


FAKE_JPEG = __import__("base64").b64encode(b"\xff\xd8\xff\xe0" + b"\x00" * 200).decode()


async def test_meal_templates(hass, hass_client, hass_client_no_auth):
    entry = await _setup(hass)
    client = await hass_client()
    oats = {
        "name": "Owsianka z bananem",
        "categories": ["Śniadanie", "II śniadanie"],
        "items": [
            {"name": "Płatki owsiane", "grams": 60, "kcal_100": 379, "protein_100": 13, "fat_100": 6.5, "carbs_100": 59},
            {"name": "Banan", "grams": 120, "kcal_100": 97, "protein_100": 1.1, "fat_100": 0.3, "carbs_100": 22},
        ],
        "photo_base64": FAKE_JPEG,
    }
    resp = await client.post("/api/kalorie/templates", json=oats)
    assert resp.status == 201, await resp.text()
    tpl = await resp.json()
    assert tpl["photo"] is True and "authSig=" in tpl["photo_url"]
    assert tpl["totals"]["kcal"] == round(227.4 + 116.4, 1)

    resp = await client.post(
        "/api/kalorie/templates",
        json={"name": "Kanapki", "categories": ["Kolacja"], "items": [{"name": "Chleb", "grams": 80, "kcal_100": 240}]},
    )
    assert resp.status == 201

    breakfast = await (await client.get("/api/kalorie/templates", params={"category": "Śniadanie"})).json()
    assert [t["name"] for t in breakfast["templates"]] == ["Owsianka z bananem"]
    all_templates = await (await client.get("/api/kalorie/templates")).json()
    assert len(all_templates["templates"]) == 2

    # zdjęcie przez podpisany adres, bez nagłówka z tokenem
    no_auth = await hass_client_no_auth()
    photo = await no_auth.get(tpl["photo_url"])
    assert photo.status == 200 and photo.headers["Content-Type"] == "image/jpeg"
    assert (await no_auth.get(f"/api/kalorie/templates/{tpl['id']}/photo")).status == 401

    # posiłek z szablonu podbija licznik i sortowanie
    await client.post("/api/kalorie/meals", json={"name": "Śniadanie", "items": oats["items"], "template_id": tpl["id"]})
    stored = entry.runtime_data.store.templates[tpl["id"]]
    assert stored["uses"] == 1 and stored["last_used"]

    # edycja: kategorie, usunięcie zdjęcia
    resp = await client.put(f"/api/kalorie/templates/{tpl['id']}", json={"categories": ["Śniadanie"], "remove_photo": True})
    updated = await resp.json()
    assert updated["categories"] == ["Śniadanie"] and updated["photo"] is False and updated["photo_url"] is None
    assert not (hass.config.path("kalorie", "photos", f"{tpl['id']}.jpg") and __import__("os").path.exists(hass.config.path("kalorie", "photos", f"{tpl['id']}.jpg")))

    # walidacja
    bad = await client.post("/api/kalorie/templates", json={**oats, "categories": ["Deser"]})
    assert bad.status == 400
    bad_photo = await client.post("/api/kalorie/templates", json={**oats, "photo_base64": "A" * 200})
    assert bad_photo.status == 400

    # usunięcie
    assert (await client.delete(f"/api/kalorie/templates/{tpl['id']}")).status == 200
    assert (await client.get(f"/api/kalorie/templates/{tpl['id']}")).status == 404
