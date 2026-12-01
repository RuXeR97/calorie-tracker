"""Zdjęcia typowych posiłków (pliki JPEG w katalogu konfiguracji HA)."""

from __future__ import annotations

import base64
import binascii
from pathlib import Path

from homeassistant.core import HomeAssistant

from .const import MAX_PHOTO_BYTES, PHOTO_SUBDIR


class PhotoError(ValueError):
    """Nieprawidłowe zdjęcie."""


def photo_path(hass: HomeAssistant, template_id: str) -> Path:
    safe_id = "".join(c for c in template_id if c.isalnum())
    return Path(hass.config.path(*PHOTO_SUBDIR, f"{safe_id}.jpg"))


def decode_photo(photo_base64: str) -> bytes:
    if "," in photo_base64[:100]:  # „data:image/jpeg;base64,…”
        photo_base64 = photo_base64.split(",", 1)[1]
    try:
        data = base64.b64decode(photo_base64, validate=True)
    except (binascii.Error, ValueError) as err:
        raise PhotoError("Zdjęcie nie jest poprawnym base64.") from err
    if not data.startswith(b"\xff\xd8\xff"):
        raise PhotoError("Zdjęcie musi być w formacie JPEG.")
    if len(data) > MAX_PHOTO_BYTES:
        raise PhotoError("Zdjęcie jest za duże (maks. 3 MB).")
    return data


async def async_save_photo(hass: HomeAssistant, template_id: str, data: bytes) -> None:
    path = photo_path(hass, template_id)

    def _write() -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_bytes(data)
        tmp.replace(path)

    await hass.async_add_executor_job(_write)


async def async_delete_photo(hass: HomeAssistant, template_id: str) -> None:
    path = photo_path(hass, template_id)
    await hass.async_add_executor_job(lambda: path.unlink(missing_ok=True))
