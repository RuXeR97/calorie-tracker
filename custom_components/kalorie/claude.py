"""Odczyt listy produktów (zdjęcie kartki albo tekst) przez Claude API."""

from __future__ import annotations

import asyncio
import logging
from typing import Any

import aiohttp

_LOGGER = logging.getLogger(__name__)

from .const import CLAUDE_BASE_URL

API_URL = f"{CLAUDE_BASE_URL}/v1/messages"
MODELS_URL = f"{CLAUDE_BASE_URL}/v1/models"
API_VERSION = "2023-06-01"
TIMEOUT = aiohttp.ClientTimeout(total=90)

SYSTEM_PROMPT = """Jesteś dietetykiem, który pomaga liczyć kalorie posiłków.
Dostajesz zdjęcie kartki z odręcznie napisaną listą produktów i ich wagą albo tekst z taką listą.

Zasady:
1. Odczytaj każdą pozycję: produkt i ilość. Pismo bywa niewyraźne — korzystaj z kontekstu (typowe produkty spożywcze w Polsce, typowe gramatury).
2. Ilość zamień na gramy. Mililitry płynów o gęstości zbliżonej do wody traktuj jak gramy (olej: 1 ml ≈ 0,92 g). Sztuki, łyżki i szklanki przelicz na typowe gramatury i opisz założenie w polu note, np. "1 jajko M ≈ 55 g".
3. Wartości odżywcze podawaj na 100 g produktu w takiej postaci, w jakiej był ważony. "Ryż ugotowany" — wartości dla ugotowanego, "płatki owsiane" — dla suchych. Gdy postać nie jest podana, przyjmij tę, w której dany produkt najczęściej się waży (makaron, ryż, kasze, płatki — suche; mięso i ryby — surowe), opisz to w note i ustaw confidence "medium".
4. Korzystaj z typowych wartości z polskich tabel składu żywności i etykiet. Jeśli podano markę, użyj wartości dla tego konkretnego produktu.
5. Jeśli produkt odpowiada nazwie ze słownika użytkownika, użyj DOKŁADNIE tej nazwy.
6. Nie zgaduj na siłę: linie, których nie da się odczytać, wpisz do "unreadable" (tak, jak je widzisz).
7. confidence: "high" — czytelna nazwa i waga, typowe wartości; "medium" — założenie co do postaci lub gramatury; "low" — niepewny odczyt.
8. Jeśli z kartki wynika nazwa posiłku (np. "obiad"), podaj ją w meal_name.

Zawsze odpowiadaj wywołaniem narzędzia zapisz_produkty."""

_NUM = {"type": "number"}
TOOL = {
    "name": "zapisz_produkty",
    "description": "Zapisuje odczytaną listę produktów z gramaturą i wartościami odżywczymi na 100 g.",
    "input_schema": {
        "type": "object",
        "properties": {
            "meal_name": {"type": "string", "description": "Nazwa posiłku, jeśli wynika z kartki"},
            "items": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "name": {"type": "string", "description": "Nazwa produktu po polsku"},
                        "grams": {**_NUM, "description": "Ilość w gramach"},
                        "kcal_100": {**_NUM, "description": "kcal na 100 g"},
                        "protein_100": {**_NUM, "description": "białko [g] na 100 g"},
                        "fat_100": {**_NUM, "description": "tłuszcz [g] na 100 g"},
                        "carbs_100": {**_NUM, "description": "węglowodany [g] na 100 g"},
                        "confidence": {"type": "string", "enum": ["high", "medium", "low"]},
                        "note": {"type": "string", "description": "Założenia, np. przeliczenie sztuk na gramy"},
                    },
                    "required": [
                        "name",
                        "grams",
                        "kcal_100",
                        "protein_100",
                        "fat_100",
                        "carbs_100",
                        "confidence",
                    ],
                },
            },
            "unreadable": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Linie, których nie udało się odczytać",
            },
        },
        "required": ["items"],
    },
}


class ClaudeError(Exception):
    """Błąd wywołania Claude API (komunikat po polsku dla użytkownika)."""


def _headers(api_key: str) -> dict[str, str]:
    return {
        "x-api-key": api_key,
        "anthropic-version": API_VERSION,
        "content-type": "application/json",
    }


async def async_validate_key(session: aiohttp.ClientSession, api_key: str) -> bool:
    """Sprawdza klucz bezpłatnym zapytaniem o listę modeli."""
    try:
        async with session.get(MODELS_URL, headers=_headers(api_key), timeout=TIMEOUT) as resp:
            return resp.status == 200
    except (aiohttp.ClientError, asyncio.TimeoutError):
        return False


async def async_parse_food(
    session: aiohttp.ClientSession,
    api_key: str,
    model: str,
    *,
    image_base64: str | None = None,
    media_type: str = "image/jpeg",
    text: str | None = None,
    hint: str | None = None,
    known_foods: list[str] | None = None,
) -> dict[str, Any]:
    """Zwraca {"meal_name", "items": [...], "unreadable": [...]} ."""
    if not image_base64 and not text:
        raise ClaudeError("Brak zdjęcia i tekstu do odczytania.")

    content: list[dict[str, Any]] = []
    if image_base64:
        content.append(
            {
                "type": "image",
                "source": {"type": "base64", "media_type": media_type, "data": image_base64},
            }
        )
        content.append({"type": "text", "text": "Odczytaj listę produktów z tej kartki."})
    if text:
        content.append({"type": "text", "text": f"Lista produktów:\n{text}"})
    if known_foods:
        content.append(
            {"type": "text", "text": "Słownik użytkownika (nazwy produktów):\n" + "; ".join(known_foods)}
        )
    if hint:
        content.append({"type": "text", "text": f"Dodatkowa informacja od użytkownika: {hint}"})

    payload = {
        "model": model,
        "max_tokens": 4096,
        "system": SYSTEM_PROMPT,
        "tools": [TOOL],
        "tool_choice": {"type": "tool", "name": TOOL["name"]},
        "messages": [{"role": "user", "content": content}],
    }

    try:
        async with session.post(
            API_URL, headers=_headers(api_key), json=payload, timeout=TIMEOUT
        ) as resp:
            body = await resp.json(content_type=None)
            status = resp.status
    except asyncio.TimeoutError as err:
        raise ClaudeError("Claude nie odpowiedział w ciągu 90 s. Spróbuj ponownie.") from err
    except aiohttp.ClientError as err:
        raise ClaudeError(f"Brak połączenia z Claude API: {err}") from err

    if status != 200:
        message = (body or {}).get("error", {}).get("message", "") if isinstance(body, dict) else ""
        _LOGGER.warning("Claude API %s: %s", status, message)
        if status == 401:
            raise ClaudeError("Nieprawidłowy klucz Claude API — zmień go w opcjach integracji.")
        if status in (429, 529):
            raise ClaudeError("Claude API jest chwilowo przeciążone. Spróbuj za chwilę.")
        raise ClaudeError(f"Claude API zwróciło błąd {status}: {message}")

    usage = body.get("usage", {})
    _LOGGER.debug(
        "Claude: model=%s, tokeny wej.=%s, wyj.=%s",
        model,
        usage.get("input_tokens"),
        usage.get("output_tokens"),
    )
    for block in body.get("content", []):
        if block.get("type") == "tool_use" and block.get("name") == TOOL["name"]:
            data = block.get("input") or {}
            return {
                "meal_name": data.get("meal_name"),
                "items": [i for i in data.get("items", []) if i.get("name")],
                "unreadable": data.get("unreadable", []),
            }
    raise ClaudeError("Claude nie zwrócił listy produktów.")
