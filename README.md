# Kalorie

Liczenie kalorii z odręcznych list produktów, codzienna waga i realne zapotrzebowanie kaloryczne z Garmina. Dane trzymane są w Twoim Home Assistancie.

```
 Telefon (Android, później iPhone)          Home Assistant (integracja „Kalorie”)
 ┌──────────────────────────────┐   REST   ┌──────────────────────────────────────┐
 │ zdjęcie kartki → tabela      │ ───────▶ │ posiłki, waga, słownik produktów     │
 │ waga, wykres, bilans dnia    │ ◀─────── │ Claude API: odczyt zdjęć list        │
 └──────────────────────────────┘  token   │ Garmin Personal API: co 30 min       │
                                           │ sensory: bilans, TDEE, trend wagi    │
                                           └──────────────────────────────────────┘
```

- **`custom_components/kalorie/`**: integracja Home Assistanta (backend). Przechowuje dane, rozmawia z Claude i z Garminem, liczy zapotrzebowanie i wystawia sensory.
- **`app/`**: aplikacja Expo (React Native, TypeScript). Jeden kod na Androida, iOS i przeglądarkę.

## Typowe posiłki

Zakładka **Typowe**: posiłki, które jecie często (np. owsianka), ze zdjęciem potrawy, składnikami i przypisanymi porami dnia (Śniadanie, II śniadanie, Obiad, Podwieczorek, Kolacja, Przekąska — dowolnie wiele). Przy dodawaniu posiłku aplikacja podpowiada typowe posiłki dla wybranej pory („Pokaż wszystkie” pokazuje resztę); po wybraniu można zmienić gramatury. Najczęściej używane są na początku listy. Posiłek dodany ręcznie albo ze zdjęcia kartki można zapisać jako typowy przyciskiem „Zapisz jako typowy posiłek”. Zdjęcia potraw są w katalogu `config/kalorie/photos/` w HA (więc trafiają do kopii zapasowych).

## Jak liczy zapotrzebowanie

1. **Z jedzenia i wagi (adaptacyjnie):** średnie spożycie z ostatnich 21 dni minus tempo zmiany wagi (regresja liniowa z pomiarów) × 7700 kcal/kg. Potrzebuje co najmniej 60% dni z zapisanym jedzeniem i 7 pomiarów wagi.
2. **Garmin:** średnie całkowite spalanie (BMR + aktywność) z 14 pełnych dni.
3. **Wzór Mifflina-St Jeora × 1,3:** tylko gdy nie ma nic lepszego.

Szacunek adaptacyjny i garminowy są łączone. Waga szacunku adaptacyjnego rośnie z liczbą dni z zapisanym jedzeniem (pełna od 21 dni), bo Garmin często zawyża spalanie. Cel dzienny to TDEE minus deficyt z profilu, nie mniej niż 1500 kcal dla mężczyzn i 1200 kcal dla kobiet. Aplikacja ostrzega, gdy waga spada szybciej niż 1% masy ciała tygodniowo.

## 1. Instalacja integracji w Home Assistancie

1. **Marketplace (zalecane):** Marketplace → ⋮ → Własne repozytoria → `RuXeR97/calorie-tracker`, kategoria Integracja → Pobierz. Aktualizacje będą przychodzić jak w każdej integracji. Alternatywnie skopiuj folder `custom_components/kalorie` do `config/custom_components/`.
2. Zrestartuj Home Assistanta.
3. **Ustawienia → Urządzenia i usługi → Dodaj integrację → Kalorie** i wypełnij:
   - **Nazwa profilu**: czyje posiłki liczymy, np. Twoje imię.
   - **Klucz Claude API**: z [console.anthropic.com](https://console.anthropic.com) → API Keys. Opłata za faktyczne użycie, rozliczana za każde zdjęcie.
   - **Model**: domyślnie `claude-sonnet-5-5`. `claude-haiku-5-5` jest tańszy, ale gorzej czyta pismo odręczne.
   - **Klucz Garmin Personal API**: [connect.garmin.com/app/settings/personalApiToken](https://connect.garmin.com/app/settings/personalApiToken) → Create Key. Klucz jest ważny 30 dni–1 rok. Gdy wygaśnie, wpisz nowy w **Kalorie → Konfiguruj**.

Po dodaniu integracja pobiera historię z Garmina z ostatnich 60 dni, a potem co 30 minut dociąga dane z ostatnich 3 dni.

### Sensory

`Zjedzone dziś`, `Białko dziś`, `Cel kaloryczny`, `Pozostało dziś`, `Zapotrzebowanie (TDEE)` (atrybuty: źródło, adaptacyjne, garmin, wzór), `Spalone dziś (Garmin)`, `Waga`, `Waga – trend`, `Tempo zmiany wagi`.

### Usługi

- `kalorie.log_weight` (`weight`, opcjonalnie `date`) zapisuje wagę, np. z automatyzacji wagi łazienkowej.
- `kalorie.sync_garmin` uruchamia synchronizację z Garminem od razu.
- `kalorie.garmin_raw` (opcjonalnie `date`) zwraca surową odpowiedź Garmina z jednego dnia — do diagnozy.

## 2. Aplikacja na Androida

**Najprościej:** gotowy plik APK jest w zakładce [Releases](../../releases/latest). Otwórz ją na telefonie, pobierz plik `.apk` i zainstaluj (zezwól przeglądarce na instalację aplikacji). Kolejne wersje instalują się „na” poprzednią, dane zostają.

**Nowa wersja** (integracja + APK): podbij `version` w `custom_components/kalorie/manifest.json` i `app/app.json`, potem `git tag v0.1.2 && git push origin v0.1.2`. GitHub Actions od razu tworzy wydanie, które Marketplace w HA pokaże jako aktualizację, a po ok. 20 min dołącza do niego APK. Build testowy bez wydania: Actions → Android APK → Run workflow.

Własny build przez Expo EAS (potrzebny Node.js 20+ i darmowe konto [expo.dev](https://expo.dev)):

```bash
cd app
npm install
npx eas-cli@latest login
npx eas-cli@latest build -p android --profile preview
```

EAS zbuduje APK w chmurze i poda link. Otwórz go na telefonie i zainstaluj (zezwól na instalację z nieznanych źródeł).

Do pracy nad kodem: `npx expo run:android` (wymaga Android Studio) albo wersja deweloperska `npx eas-cli@latest build -p android --profile development` + `npx expo start`.

### Pierwsze uruchomienie

W zakładce **Ustawienia** wpisz:
- **Adres w domu**, np. `http://192.168.1.10:8123`,
- **Adres zdalny**, np. Nabu Casa albo własna domena z HTTPS, żeby aplikacja działała poza domem,
- **Token**: HA → kliknij swój profil → **Bezpieczeństwo** → **Tokeny długoterminowe** → Utwórz token.

Aplikacja najpierw próbuje adresu domowego (2,5 s), a potem zdalnego.

## 3. iPhone żony (później)

Żona dostaje w HA własnego użytkownika (nie musi być administratorem) i własny token. Posiłki dodane z jej konta mają adnotację „dodał(a): …”.

Są dwie drogi:
- **Wersja webowa (bez App Store):** `npx expo export -p web` i hosting folderu `dist` (np. jako panel w HA albo na dowolnym serwerze z HTTPS). Na iPhonie: Safari → Udostępnij → „Do ekranu początkowego”. Aparat i galeria działają w przeglądarce.
- **Natywna aplikacja:** `npx eas-cli@latest build -p ios` + TestFlight. Wymaga płatnego konta Apple Developer.

## API (dla ciekawych)

Wszystkie wywołania wymagają nagłówka `Authorization: Bearer <token HA>`. Opcjonalny `?profile=<entry_id>` wybiera profil.

| Metoda | Ścieżka | Opis |
|---|---|---|
| GET | `/api/kalorie/profiles` | lista profili |
| GET | `/api/kalorie/summary?date=` | bilans dnia, TDEE, waga, historia 30 dni |
| GET/POST | `/api/kalorie/meals` | posiłki (`from`, `to`) / nowy posiłek |
| PUT/DELETE | `/api/kalorie/meals/{id}` | edycja / usunięcie |
| POST | `/api/kalorie/parse` | `{image_base64}` albo `{text}` → lista produktów |
| GET/POST | `/api/kalorie/weight` | seria do wykresu (`days`) / zapis wagi |
| DELETE | `/api/kalorie/weight/{date}` | usunięcie pomiaru |
| GET/POST | `/api/kalorie/foods` | słownik produktów |
| GET/PUT | `/api/kalorie/profile` | płeć, rok urodzenia, wzrost, cel, deficyt |
| GET/POST | `/api/kalorie/templates?category=` | typowe posiłki (lista / nowy, z `photo_base64`) |
| GET/PUT/DELETE | `/api/kalorie/templates/{id}` | szczegóły / edycja (`remove_photo`) / usunięcie |
| GET | `/api/kalorie/templates/{id}/photo` | zdjęcie (także przez podpisany `photo_url`) |
| POST | `/api/kalorie/garmin/sync` | synchronizacja teraz |
| GET | `/api/kalorie/garmin/raw?date=` | surowa odpowiedź Garmina (admin) |

## Testy

```bash
python -m venv .venv && . .venv/bin/activate
pip install pytest-homeassistant-custom-component
pytest                 # backend: obliczenia + integracja w prawdziwym HA
cd app && npx tsc --noEmit
```

## Do sprawdzenia na prawdziwych danych

- **Pola Garmina:** Personal API jest nowe (październik 2026). Nazwy pól kalorii są mapowane tolerancyjnie, ale sprawdzono je tylko na atrapie serwera. Po pierwszej synchronizacji otwórz `/api/kalorie/garmin/raw` i porównaj z tym, co widzisz w Garmin Connect.
- **Odczyt pisma:** prompt jest w `custom_components/kalorie/claude.py`. Pozycje z oznaczeniem „AI: niepewne — sprawdź” mają pomarańczową ramkę.
