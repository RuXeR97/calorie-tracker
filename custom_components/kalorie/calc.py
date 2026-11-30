"""Obliczenia: trend wagi, zapotrzebowanie kaloryczne (TDEE), bilans dnia.

Moduł nie zależy od Home Assistanta, żeby dało się go łatwo testować.
Daty przekazywane są jako napisy ISO (YYYY-MM-DD).
"""

from __future__ import annotations

from bisect import bisect_left
from datetime import date, timedelta
from statistics import mean
from typing import Any

try:  # import względny w HA, bezpośredni w testach
    from .const import KCAL_PER_KG, MIN_INTAKE_FLOOR, TREND_ALPHA
except ImportError:  # pragma: no cover
    from const import KCAL_PER_KG, MIN_INTAKE_FLOOR, TREND_ALPHA  # type: ignore

FORMULA_ACTIVITY_FACTOR = 1.3
HISTORY_DAYS = 30
GARMIN_WINDOW_DAYS = 14


def _d(value: str) -> date:
    return date.fromisoformat(value)


def _iso(value: date) -> str:
    return value.isoformat()


# ---------------------------------------------------------------- posiłki


def item_totals(item: dict[str, Any]) -> dict[str, float]:
    """Kcal i makro dla pozycji na podstawie gramatury i wartości na 100 g."""
    grams = float(item.get("grams") or 0)
    factor = grams / 100.0
    return {
        "kcal": round(float(item.get("kcal_100") or 0) * factor, 1),
        "protein": round(float(item.get("protein_100") or 0) * factor, 1),
        "fat": round(float(item.get("fat_100") or 0) * factor, 1),
        "carbs": round(float(item.get("carbs_100") or 0) * factor, 1),
    }


def meal_totals(items: list[dict[str, Any]]) -> dict[str, float]:
    totals = {"kcal": 0.0, "protein": 0.0, "fat": 0.0, "carbs": 0.0}
    for item in items:
        for key, value in item_totals(item).items():
            totals[key] += value
    return {k: round(v, 1) for k, v in totals.items()}


def intake_by_day(meals: list[dict[str, Any]]) -> dict[str, dict[str, float]]:
    days: dict[str, dict[str, float]] = {}
    for meal in meals:
        day = days.setdefault(
            meal["date"], {"kcal": 0.0, "protein": 0.0, "fat": 0.0, "carbs": 0.0}
        )
        for key, value in meal_totals(meal.get("items", [])).items():
            day[key] += value
    return {d: {k: round(v, 1) for k, v in t.items()} for d, t in days.items()}


# ---------------------------------------------------------------- waga


def weight_trend(weights: dict[str, float], alpha: float = TREND_ALPHA) -> dict[str, float]:
    """Wygładzona linia trendu wagi (średnia wykładnicza).

    Brakujące dni są uzupełniane interpolacją liniową, więc trend istnieje
    dla każdego dnia od pierwszego do ostatniego pomiaru.
    """
    if not weights:
        return {}
    known = sorted((_d(k), float(v)) for k, v in weights.items())
    dates = [k for k, _ in known]
    values = [v for _, v in known]
    trend: dict[str, float] = {}
    current = values[0]
    day = dates[0]
    while day <= dates[-1]:
        idx = bisect_left(dates, day)
        if idx < len(dates) and dates[idx] == day:
            value = values[idx]
        else:
            d0, v0 = dates[idx - 1], values[idx - 1]
            d1, v1 = dates[idx], values[idx]
            value = v0 + (v1 - v0) * (day - d0).days / (d1 - d0).days
        current = current + alpha * (value - current)
        trend[_iso(day)] = round(current, 2)
        day += timedelta(days=1)
    return trend


def _trend_near(trend: dict[str, float], day: date, max_shift: int = 3) -> tuple[date, float] | None:
    for shift in range(max_shift + 1):
        for candidate in (day - timedelta(days=shift), day + timedelta(days=shift)):
            value = trend.get(_iso(candidate))
            if value is not None:
                return candidate, value
    return None


def weight_slope(
    weights: dict[str, float], start_day: date, end_day: date, min_points: int = 4, min_span: int = 7
) -> float | None:
    """Nachylenie prostej regresji (kg/dzień) z pomiarów w przedziale dat.

    Regresja liniowa nie ma opóźnienia średniej wykładniczej i dobrze znosi
    codzienne wahania wody, więc to ona służy do liczenia zapotrzebowania.
    """
    points = [
        ((_d(d) - start_day).days, kg)
        for d, kg in weights.items()
        if start_day <= _d(d) <= end_day
    ]
    if len(points) < min_points:
        return None
    xs = [p[0] for p in points]
    if max(xs) - min(xs) < min_span:
        return None
    mx = mean(xs)
    my = mean(p[1] for p in points)
    denominator = sum((x - mx) ** 2 for x in xs)
    if denominator == 0:
        return None
    return sum((x - mx) * (y - my) for x, y in points) / denominator


def trend_rate_kg_week(weights: dict[str, float], end_day: date, days: int = 14) -> float | None:
    slope = weight_slope(weights, end_day - timedelta(days=days - 1), end_day)
    return round(slope * 7, 2) if slope is not None else None


# ---------------------------------------------------------------- zapotrzebowanie


def mifflin_bmr(sex: str, weight_kg: float, height_cm: float, age: int) -> float:
    """Podstawowa przemiana materii wg Mifflina-St Jeora."""
    base = 10 * weight_kg + 6.25 * height_cm - 5 * age
    return base + (5 if sex == "male" else -161)


def formula_tdee(profile: dict[str, Any], weight_kg: float | None, today: date) -> int | None:
    if not weight_kg or not profile.get("birth_year") or not profile.get("height_cm"):
        return None
    age = today.year - int(profile["birth_year"])
    bmr = mifflin_bmr(profile.get("sex", "male"), weight_kg, float(profile["height_cm"]), age)
    return round(bmr * FORMULA_ACTIVITY_FACTOR)


def garmin_tdee(
    garmin_days: dict[str, dict[str, Any]], end_day: date, window: int = GARMIN_WINDOW_DAYS
) -> dict[str, Any] | None:
    """Średnie dzienne spalanie wg Garmina (BMR + aktywność) z pełnych dni."""
    values = []
    for i in range(window):
        day = garmin_days.get(_iso(end_day - timedelta(days=i))) or {}
        total = day.get("total_kcal")
        if total and total > 0:
            values.append(float(total))
    if len(values) < 3:
        return None
    return {"tdee": round(mean(values)), "days": len(values)}


def adaptive_tdee(
    intake: dict[str, dict[str, float]],
    weights: dict[str, float],
    end_day: date,
    window: int,
) -> dict[str, Any] | None:
    """Zapotrzebowanie wyliczone z tego, co faktycznie jesz, i tempa zmiany wagi.

    TDEE = średnie spożycie − (zmiana wagi w kg/dzień × 7700 kcal).
    Dni bez żadnego wpisu jedzenia są pomijane przy liczeniu średniej.
    Wymaga min. 60% dni z jedzeniem i 7 pomiarów wagi w oknie.
    """
    start_day = end_day - timedelta(days=window - 1)
    logged = []
    for i in range(window):
        kcal = (intake.get(_iso(start_day + timedelta(days=i))) or {}).get("kcal", 0)
        if kcal > 0:
            logged.append(kcal)
    if len(logged) < max(7, int(window * 0.6)):
        return None
    slope = weight_slope(weights, start_day, end_day, min_points=7, min_span=10)
    if slope is None:
        return None
    mean_intake = mean(logged)
    return {
        "tdee": round(mean_intake - slope * KCAL_PER_KG),
        "mean_intake": round(mean_intake),
        "weight_change_kg_week": round(slope * 7, 2),
        "logged_days": len(logged),
        "window_days": window,
    }


def estimate_tdee(
    adaptive: dict[str, Any] | None,
    garmin: dict[str, Any] | None,
    formula: int | None,
) -> dict[str, Any]:
    """Łączy dostępne szacunki. Im więcej dni z zapisanym jedzeniem,
    tym większa waga szacunku adaptacyjnego (pełna od 21 dni)."""
    if adaptive and garmin:
        weight = min(1.0, adaptive["logged_days"] / 21)
        value = weight * adaptive["tdee"] + (1 - weight) * garmin["tdee"]
        return {"value": round(value), "source": "mixed", "adaptive_weight": round(weight, 2)}
    if adaptive:
        return {"value": adaptive["tdee"], "source": "adaptive", "adaptive_weight": 1.0}
    if garmin:
        return {"value": garmin["tdee"], "source": "garmin", "adaptive_weight": 0.0}
    if formula:
        return {"value": formula, "source": "formula", "adaptive_weight": 0.0}
    return {"value": None, "source": None, "adaptive_weight": 0.0}


# ---------------------------------------------------------------- podsumowanie


def build_summary(
    profile: dict[str, Any],
    meals: list[dict[str, Any]],
    weights: dict[str, dict[str, Any]],
    garmin_days: dict[str, dict[str, Any]],
    activities: list[dict[str, Any]],
    today: date,
    day: date | None = None,
) -> dict[str, Any]:
    """Komplet danych dla ekranu „Dziś”, sensorów i historii."""
    day = day or today
    day_iso = _iso(day)
    yesterday = today - timedelta(days=1)

    kg_by_day = {d: float(w["kg"]) for d, w in weights.items()}
    trend = weight_trend(kg_by_day)
    intake = intake_by_day(meals)

    last_weight_day = max((d for d in kg_by_day if d <= day_iso), default=None)
    last_weight = (
        {"date": last_weight_day, "kg": kg_by_day[last_weight_day]} if last_weight_day else None
    )
    trend_point = _trend_near(trend, day) or (
        (_d(max(trend)), trend[max(trend)]) if trend else None
    )
    trend_now = trend_point[1] if trend_point else None
    current_weight = trend_now or (last_weight["kg"] if last_weight else None)

    window = int(profile.get("tdee_window_days") or 21)
    adaptive = adaptive_tdee(intake, kg_by_day, yesterday, window)
    garmin = garmin_tdee(garmin_days, yesterday)
    formula = formula_tdee(profile, current_weight, today)
    tdee = estimate_tdee(adaptive, garmin, formula)

    floor = MIN_INTAKE_FLOOR.get(profile.get("sex", "male"), 1500)
    deficit = int(profile.get("deficit_kcal") or 0)
    target = None
    warnings: list[str] = []
    if tdee["value"]:
        target = max(floor, tdee["value"] - deficit)
        if target == floor and tdee["value"] - deficit < floor:
            warnings.append(
                f"Cel ograniczony do minimum {floor} kcal — deficyt jest za duży jak na Twoje zapotrzebowanie."
            )

    rate = trend_rate_kg_week(kg_by_day, day)
    if rate is not None and current_weight and rate < -0.01 * current_weight:
        warnings.append(
            "Waga spada szybciej niż 1% masy ciała tygodniowo — rozważ mniejszy deficyt."
        )

    eaten = intake.get(day_iso, {"kcal": 0.0, "protein": 0.0, "fat": 0.0, "carbs": 0.0})
    day_meals = sorted(
        (
            {**m, "totals": meal_totals(m.get("items", []))}
            for m in meals
            if m["date"] == day_iso
        ),
        key=lambda m: (m.get("time") or "", m["id"]),
    )

    goal = profile.get("goal_weight_kg")
    history = []
    for i in range(HISTORY_DAYS - 1, -1, -1):
        d = _iso(day - timedelta(days=i))
        history.append(
            {
                "date": d,
                "intake_kcal": (intake.get(d) or {}).get("kcal"),
                "garmin_total_kcal": (garmin_days.get(d) or {}).get("total_kcal"),
                "weight_kg": kg_by_day.get(d),
                "trend_kg": trend.get(d),
            }
        )

    return {
        "date": day_iso,
        "today": _iso(today),
        "profile": profile,
        "eaten": eaten,
        "meals": day_meals,
        "target_kcal": target,
        "remaining_kcal": round(target - eaten["kcal"]) if target is not None else None,
        "tdee": {
            **tdee,
            "adaptive": adaptive,
            "garmin": garmin,
            "formula": formula,
        },
        "garmin_today": garmin_days.get(day_iso),
        "activities": sorted(
            (a for a in activities if a.get("date") == day_iso),
            key=lambda a: a.get("start") or "",
        ),
        "weight": {
            "last": last_weight,
            "trend_kg": trend_now,
            "rate_kg_week": rate,
            "goal_kg": goal,
            "to_goal_kg": round(trend_now - goal, 1) if goal and trend_now else None,
        },
        "warnings": warnings,
        "history": history,
    }


def weights_series(weights: dict[str, dict[str, Any]], days: int, end_day: date) -> list[dict[str, Any]]:
    """Pomiary i trend z ostatnich `days` dni (do wykresu)."""
    kg_by_day = {d: float(w["kg"]) for d, w in weights.items()}
    trend = weight_trend(kg_by_day)
    start = end_day - timedelta(days=days - 1)
    out = []
    for i in range(days):
        d = _iso(start + timedelta(days=i))
        if d in trend or d in kg_by_day:
            out.append({"date": d, "kg": kg_by_day.get(d), "trend_kg": trend.get(d)})
    return out
