"""Testy obliczeń (bez Home Assistanta)."""

from datetime import date, timedelta

from custom_components.kalorie.calc import (
    adaptive_tdee,
    build_summary,
    estimate_tdee,
    garmin_tdee,
    intake_by_day,
    meal_totals,
    mifflin_bmr,
    trend_rate_kg_week,
    weight_trend,
)

TODAY = date(2026, 11, 30)


def _iso(d: date) -> str:
    return d.isoformat()


def test_meal_totals():
    items = [
        {"name": "ryż", "grams": 80, "kcal_100": 350, "protein_100": 7, "fat_100": 1, "carbs_100": 78},
        {"name": "kurczak", "grams": 150, "kcal_100": 110, "protein_100": 23, "fat_100": 1.5, "carbs_100": 0},
    ]
    totals = meal_totals(items)
    assert totals["kcal"] == 280 + 165
    assert totals["protein"] == round(5.6 + 34.5, 1)


def test_trend_interpolates_gaps_and_smooths():
    trend = weight_trend({"2026-11-01": 108.0, "2026-11-05": 107.0})
    assert list(trend) == [f"2026-11-0{i}" for i in range(1, 6)]
    assert trend["2026-11-01"] == 108.0
    assert 107.0 < trend["2026-11-05"] < 108.0


def test_mifflin():
    assert mifflin_bmr("male", 100, 190, 40) == 1000 + 1187.5 - 200 + 5


def _scenario(days=28, intake=2500.0, loss_per_week=0.5, start=108.0):
    meals, weights = [], {}
    for i in range(days + 1):
        d = TODAY - timedelta(days=days - i)
        if i < days:  # dzisiaj bez jedzenia
            meals.append(
                {"id": str(i), "date": _iso(d), "items": [{"name": "x", "grams": 100, "kcal_100": intake}]}
            )
        weights[_iso(d)] = {"kg": start - loss_per_week / 7 * i}
    return meals, weights


def test_adaptive_tdee_recovers_expenditure():
    meals, weights = _scenario()
    kg = {d: w["kg"] for d, w in weights.items()}
    result = adaptive_tdee(intake_by_day(meals), kg, TODAY - timedelta(days=1), 21)
    # 2500 kcal + 0,5 kg/tydz. * 7700 / 7 = 3050
    assert result is not None
    assert result["tdee"] == 3050
    assert result["logged_days"] == 21


def test_adaptive_tdee_with_noisy_weights():
    meals, weights = _scenario()
    kg = {d: w["kg"] + (0.6 if i % 2 else -0.4) for i, (d, w) in enumerate(sorted(weights.items()))}
    result = adaptive_tdee(intake_by_day(meals), kg, TODAY - timedelta(days=1), 21)
    assert abs(result["tdee"] - 3050) < 150


def test_adaptive_needs_enough_days():
    meals, weights = _scenario(days=5)
    kg = {d: w["kg"] for d, w in weights.items()}
    assert adaptive_tdee(intake_by_day(meals), kg, TODAY - timedelta(days=1), 21) is None


def test_garmin_tdee_ignores_empty_days():
    days = {_iso(TODAY - timedelta(days=i)): {"total_kcal": 3000 + i} for i in range(1, 6)}
    days[_iso(TODAY - timedelta(days=2))] = {"total_kcal": None}
    result = garmin_tdee(days, TODAY - timedelta(days=1))
    assert result == {"tdee": round((3001 + 3003 + 3004 + 3005) / 4), "days": 4}


def test_estimate_blend():
    est = estimate_tdee({"tdee": 3000, "logged_days": 7}, {"tdee": 3300, "days": 14}, 2900)
    assert est["source"] == "mixed"
    assert est["value"] == round(3000 / 3 + 3300 * 2 / 3)
    assert estimate_tdee(None, None, 2900)["source"] == "formula"
    assert estimate_tdee(None, None, None)["value"] is None


def test_rate():
    _, weights = _scenario()
    rate = trend_rate_kg_week({d: w["kg"] for d, w in weights.items()}, TODAY)
    assert rate == -0.5


def test_build_summary_target_and_warning():
    meals, weights = _scenario(loss_per_week=1.5)
    profile = {"sex": "male", "birth_year": 1986, "height_cm": 190, "deficit_kcal": 500, "goal_weight_kg": 90}
    garmin = {_iso(TODAY - timedelta(days=i)): {"total_kcal": 3200} for i in range(1, 15)}
    meals.append({"id": "t", "date": _iso(TODAY), "time": "08:00", "items": [{"name": "y", "grams": 200, "kcal_100": 300}]})
    s = build_summary(profile, meals, weights, garmin, [], TODAY)
    assert s["eaten"]["kcal"] == 600
    assert s["tdee"]["source"] == "mixed"
    assert s["target_kcal"] == s["tdee"]["value"] - 500
    assert s["remaining_kcal"] == s["target_kcal"] - 600
    assert any("1%" in w for w in s["warnings"])
    assert s["weight"]["to_goal_kg"] > 0
    assert len(s["history"]) == 30
    assert s["meals"][0]["totals"]["kcal"] == 600


def test_build_summary_empty():
    s = build_summary({"sex": "male"}, [], {}, {}, [], TODAY)
    assert s["target_kcal"] is None
    assert s["eaten"]["kcal"] == 0
    assert s["weight"]["last"] is None


# ---------------------------------------------------------------- format Garmina

from custom_components.kalorie.garmin import parse_daily  # noqa: E402


def test_parse_daily_v1_flat():
    day, v = parse_daily({"calendarDate": "2026-11-29", "totalKilocalories": 3100, "activeKilocalories": 800, "bmrKilocalories": 2300, "totalSteps": 9000})
    assert (day, v["total_kcal"], v["active_kcal"], v["bmr_kcal"], v["steps"]) == ("2026-11-29", 3100, 800, 2300, 9000)


def test_parse_daily_v2_grouped():
    item = {
        "calendarDate": "2026-11-30",
        "movement": {"steps": 5400, "stepGoal": 8000},
        "calories": {"total": 1024, "active": 60, "bmr": 964, "consumedGoal": 2500},
    }
    _, v = parse_daily(item)
    assert v == {"total_kcal": 1024, "active_kcal": 60, "bmr_kcal": 964, "steps": 5400}


def test_parse_daily_v2_alt_names():
    item = {"calendarDate": "2026-11-30", "energy": {"burned": {"activeKcal": 300, "restingKcal": 2000}, "goalKcal": 2600}}
    _, v = parse_daily(item)
    assert v["active_kcal"] == 300 and v["bmr_kcal"] == 2000 and v["total_kcal"] == 2300


def test_parse_daily_real_personal_api_v2():
    # Struktura z prawdziwej odpowiedzi Garmin Personal API (bez identyfikatorów).
    item = {
        "calendarDate": "2026-11-30",
        "source": "garmin",
        "movement": {"steps": {"goal": 4500, "value": 6354, "distanceInMeters": 5510.0}, "pushes": {}},
        "calories": {"burnedResting": 2587, "burnedActive": 179, "burnedTotal": 2766},
        "heartRate": {"minValue": 54, "maxValue": 107, "restingValue": 55},
        "intensityMinutes": {"goal": 150, "moderate": 0, "vigorous": 0},
    }
    _, v = parse_daily(item)
    assert v == {"total_kcal": 2766, "active_kcal": 179, "bmr_kcal": 2587, "steps": 6354}
