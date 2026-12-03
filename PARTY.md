# Tryb party: TV jako ekrany, telefony jako pady

- `#/tv` (albo krótko `/tv`): ekran telewizora. Zakłada pokój z 4-cyfrowym kodem i pokazuje QR.
  Kolejne TV otwierają `#/tv/<kod>` i pokazują tę samą planszę. Dopisek `?mute` wycisza dźwięk,
  np. na drugim TV.
- `#/pad/<kod>`: pad na telefonie. Z lewej krzyżak ze strzałek (palec można przesuwać ze strzałki na
  strzałkę; joystick gubił dotyk na iPhonie), z prawej OGIEŃ, a pośrodku są START,
  plansza i pauza. Mieszczą się 2 pady; gra startuje z tyloma graczami, ilu jest podłączonych.
- Do **4 graczy** (żółty, zielony, niebieski, fioletowy). Gracze 3 i 4 startują w dolnym rzędzie
  w kolumnach 2 i 10 — plansza robi im tam miejsce. Trudność zależnie od liczby graczy:
  `config/gra.json` (1–2 graczy jak w oryginale, 3 → 30 wrogów, 4 → 40; więcej naraz na planszy;
  bonus na 4., 11., 18., 25. … wrogu) — `src/engine/difficulty.ts`.
- **Losowe plansze**: w lobby strzałka przed planszą 1 = „LOS” — cała gra na nowych, losowych
  planszach (R1, R2…; `src/engine/map/randomStage.ts`: symetryczne, twierdza orła jak w
  oryginale, wolne starty, zawsze przejezdne).
- Dźwięk: TV / PC same próbują go włączyć co sekundę — wystarczy dowolne kliknięcie albo klawisz.
- Jeden pokój na cały serwer (`MAX_ROOMS` w `server/party.ts`), do 4 ekranów i 12 połączeń.
- Rodzinny klucz: serwer z `PARTY_KEY` wpuszcza tylko z `?k=…` w adresie. Na TV otwierasz raz
  `<adres>/#/tv?k=<klucz>`, przeglądarka go zapamiętuje, a telefony dostają klucz z QR.
  Bez `PARTY_KEY` (lokalnie w domu) wpuszcza każdego.
- Gra liczy się na serwerze (`server/party.ts`, 60 Hz), a TV dostają klatki przez WebSocket `/party`.
  Telefony i TV same łączą się ponownie po zerwaniu połączenia.

## Jak grać (tryby)

| ekran     | sterowanie                                                            | adres                                |
| --------- | --------------------------------------------------------------------- | ------------------------------------ |
| telewizor | telefony (QR)                                                         | `#/tv`                               |
| telewizor | pad PS / Xbox podłączony do TV (jeśli przeglądarka TV obsługuje pady) | `#/tv` — naciśnij przycisk na padzie |
| telefon   | pad PS / Xbox podłączony do telefonu (Bluetooth)                      | pad z QR, pad steruje zamiast dotyku |
| komputer  | klawiatura i pady PS / Xbox, telefony opcjonalnie                     | `#/pc` (`uruchom_lokalnie.bat`)      |

Pad: krzyżak = jazda, lewa gałka = obrót (małe wychylenie) lub jazda, ✕ / □ / R1 / R2 = ogień,
Options = start / pauza, L1 / △ = plansza, L2 / Share = poziom trudności. Gracze na ekranie to dla serwera zwykłe pady
(`src/party/localPad.ts`), mapowanie w `src/party/controls.ts`.

### Menu na ekranie (pad, klawiatura, pilot)

Każde menu działa tak samo (`src/party/menuInput.ts`):

| co                | pad             | klawiatura / pilot            |
| ----------------- | --------------- | ----------------------------- |
| ruch kursora      | krzyżak / gałka | strzałki (w menu też WASD)    |
| akceptuj          | A / ✕           | Enter, spacja, OK             |
| wstecz            | B / ○           | Esc, Wstecz                   |
| start gry / pauza | START / Options | Enter w lobby, Esc / P w grze |

- Lobby: A / ✕ otwiera Ustawienia (kursor na wierszach, lewo / prawo zmienia wartość). Zmienia je
  ekran (pilot, klawiatura, która nie gra) i Gracz 1. Bez otwartego menu krzyżak zmienia własny
  profil i kolor; skróty L1 / △ i L2 / Share zostają.
- Pauza: Graj dalej, Rozwój XP, Koniec gry. Stary skrót Q / L1 „koniec gry” usunięty.
- Nowe menu: lista pozycji przez `useMenuList` (`src/party/useMenu.ts`), a nowe ustawienie lobby
  to nowy wiersz w `useLobbySettings` (`TvScreen.tsx`). Otwarte menu zabiera graczom sterowanie.

### Towarzysz NPC i symulator

- Lobby → Ustawienia → **Towarzysz NPC**: Wyłączony albo poziom 1–5 (Rekrut, Szeregowy, Kapral,
  Weteran, Koks). Zmienia ekran albo Gracz 1 (`{ t: 'mate', delta }`). Towarzysz zajmuje pierwsze
  wolne miejsce, jest zawsze czarny, a kropki nad czołgiem pokazują poziom. Przy czterech graczach
  nie gra.
- Towarzysza **kupuje się w Rozwoju XP** jak inne ulepszenia (`xp.costs.mate` to cena LV1, każdy
  następny poziom kosztuje dwa razy więcej: 3000, 6000, 12000, 24000, 48000 XP).
- **Znajdźka towarzysza** (czołg z pięcioma kropkami): losuje się tylko, gdy towarzysz gra. Kto ją
  podniesie, ten daje towarzyszowi LV5 na 60 s (`MATE_BOOST_MS`); potem wraca do kupionego
  poziomu. Każdy kupiony poziom to poziom pilota 1–5, niezależnie od `xp.maxLevel`. Z graczami da
  się go ustawić najwyżej do kupionego poziomu (`mateMax` w stanie pokoju); bez graczy (symulator)
  i przy wyłączonym XP — wszystkie poziomy.
- To zwykły czołg gracza prowadzony przez pilota (`src/engine/ai/teammate-brain.ts`). Poziom to
  zestaw umiejętności pilota (`src/engine/ai/pilot-skill.ts`): czas reakcji, opóźnienie strzału,
  zestrzeliwanie pocisków, omijanie luf, znajdźki, pilnowanie orła, strzał z wyprzedzeniem.
  Poziom 4 to pilot z oryginału. Czołg ma te same statystyki i bonusy XP co gracze.
- Od poziomu 3 towarzysz nie strzela, gdy gracz zdąży wjechać w tor pocisku. Na żadnym poziomie
  nie zestrzeliwuje pocisku przez gracza, który stoi bliżej niż ten pocisk.
- Pomiar z graczem: `MATE_ARENA=1 pnpm vitest run test/mate-arena.test.ts`. Gracza udaje pilot
  (`MATE_HUMAN`, domyślnie 3), a `MATE_LEVELS` zawiera 0, czyli grę bez towarzysza. Wynik ze
  słabszym graczem (pilot LV2, 8 plansz × 12 ziaren):
  - sam gracz wygrywa 23% gier; z towarzyszem LV1 58%, LV3 81%, LV5 89%;
  - mrożenie gracza spada z 0,6 do 0,1 na planszę;
  - towarzysz LV1 ginie częściej niż gracz (2,8 wobec 2,1 na planszę);
  - od LV4 towarzysz zabija więcej wrogów niż gracz.
- Odrzucone po pomiarach:
  - smycz dla słabszych poziomów (przy bazie albo przy graczu): towarzysz przy bazie ściąga ogień
    na orła;
  - osłona gracza: wrogowie przy graczu dostają pierwszeństwo, a wygranych jest mniej;
  - połowa planszy według miejsca startu i obrona orła przy graczach — bez różnicy (szum).
- **LV5 gra według drzewka decyzji** (co 150 ms, `teammate-brain.ts`):
  1. odruchy: zestrzeliwuje pocisk, schodzi z lufy wroga;
  2. ostatni żywy (pozostali gracze bez żyć): wróg jadący na orła, bezpieczna znajdźka (każda
     ożywia graczy), a poza tym czeka przy orle;
  3. orzeł zagrożony (wróg do 4 s od strzału w orła): przechwyt;
  4. więcej niż 6 wrogów do końca planszy: zasadzka — czeka w rzędach 5–9 na polu z najdłuższą
     linią ognia (w górę liczy się podwójnie) i nie goni wrogów pod górę mapy; 6 i mniej:
     polowanie po całej mapie.
- Pomiar drzewka (LV5, 8 plansz × 24 ziarna = 192 gry): wygrane bez zmian w granicach szumu
  (słaby gracz 172 wobec 175, dobry 180 wobec 183). Towarzysz ginie rzadziej (1,4 wobec 1,6),
  a gracz zabija więcej (8,8 wobec 7,3; dobry gracz 11,5 wobec 9,8), za to sam ginie trochę
  częściej. Tryb ostatni: orzeł padał w 6 grach zamiast 10. Próg polowania 3 / 6 / 10 — szum.
- Test w grze: `tryb_developera.bat` → sekcja „Towarzysz” w lewym panelu (LV0–5, bez limitu
  kupionych). ` następny poziom, Shift+` poprzedni — w trakcie gry od razu, także gdy fokus ma
  okno gry. Kolumna „Towarzysz · decyzje” przy oknie gry pokazuje gałąź drzewka, cel, liczbę
  wrogów do końca i ostatnie zmiany decyzji.
- Wrogowie zabici przez towarzysza dają XP drużyny tak samo jak zabici przez gracza. Towarzysz
  nie ma profilu ani statystyk.
- **Symulator**: towarzysz włączony i żadnego gracza → „Puść towarzysza samego”. Gra sam od
  wybranej planszy, nic się nie zapisuje (XP, statystyki, rekord). Pauza: Esc / B / Wstecz; w menu
  pauzy lewo / prawo zmienia jego poziom od razu.
- Pomiar poziomów bez ekranu: `PILOT_ARENA=1 pnpm vitest run test/pilot-arena.test.ts`
  (`ARENA_SEED_FROM`, `ARENA_SEEDS`, `PILOT_STAGES`, `PILOT_LEVELS`, `PILOT_TRY`). Solo, plansze 1–8,
  64 gry na poziom: ok. 6 / 22 / 36 / 56 / 67% wygranych.

## Programy (dwuklik)

| plik                    | co robi                                                                                                                                                         |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `uruchom_lokalnie.bat`  | gra na tym PC w osobnym oknie (Chrome / Edge jako aplikacja, F11 pełny ekran; `#/pc`: klawiatura + pady); TV w domu: `http://<IP PC>:8090/tv`                   |
| `test_na_pc.bat`        | szybki test: build, restart lokalnego serwera, otwiera `#/test` — TV i pad obok siebie, pad z klawiatury (`-BezBudowania`)                                      |
| `aktualizuj_serwer.bat` | menu: aktualizacja serwera, włącz/wyłącz grę, stan, gracze (`-BezTestow`, `-TylkoPaczka`, `-Online`, `-Offline`, `-Status`)                                     |
| `tryb_developera.bat`   | `#/dev`: gra + panel (poziom LV1–LV5, statystyki z zapisem, nieśmiertelność, wrogowie, podgląd animacji)                                                        |
| `edytor_grafik.bat`     | arkusz od czata → pliki gry: wykrywa czołgi, usuwa strzałki i napisy, siatka 32×32 → 64×64, podgląd 32/72 px i animacji, „Zapisz do gry” (`narzedzia/arkusze/`) |
| `klucz_ssh.bat`         | tworzy klucz SSH i kopiuje publiczny do schowka (do wklejenia czatowi)                                                                                          |

Ustawienia serwera (host, port SSH, katalog) są na górze `narzedzia/aktualizuj_serwer.ps1`.
Przygotowanie serwera: `ZADANIE_battle_city_mikrus_dla_ChatGPT.md`, potem `ZADANIE_battle_city_uprawnienia_…` i `ZADANIE_battle_city_zabezpieczenia_…`.

## Komendy dla dewelopera

```bash
pnpm build:party        # www/ + dist-server/main.js (jeden plik, bez node_modules)
PORT=8090 pnpm party    # http://localhost:8090/tv
pnpm test               # w tym test/party.test.ts
```

Po przeniesieniu folderu odpal `CI=true pnpm install`: pnpm na Windows linkuje node_modules
ścieżkami bezwzględnymi.

## Gdzie co zmieniać

- wygląd lobby TV i padów: `src/party/TvScreen.tsx`, `src/party/PadScreen.tsx`, `src/party/party.css`
- zasady pokoju (sloty, start, pauza, wibracje): `server/party.ts`
- zdarzenia rozgrywki (podstawa profili, XP, osiągnięć): typy w `src/engine/events.ts`, emitowane
  przez `BattleScene` i `GameSession`; na serwerze odbiera je `onGameEvent` w `server/main.ts`.
  Gracz w zdarzeniach = identyfikator telefonu (`PlayerConfig.id`). Silnik od zdarzeń nie zależy,
  więc dopisywanie odbiorców nie zmienia rozgrywki (pilnuje tego `test/events.test.ts`).
- plansze: `src/stages/stage-*.json` (edytor w grze zapisuje plansze tylko w przeglądarce)

## Klawiatura (pad na PC, `#/test`)

Strzałki / WASD jazda, z Shift tylko obrót, spacja / J ogień, Enter start, P / Esc pauza, Q / E plansza, Z / X poziom trudności.

## Tryb developera i grafiki

- `#/dev` działa tylko z serwerem lokalnym (bez `PARTY_KEY`) albo z `PARTY_DEV=1`. Na Mikrusie,
  gdzie jest klucz, polecenia developera są ignorowane.
- Lewy panel: gra (start, restart, pauza, stop, plansza, tempo 0.25–2×), wrogowie (zniszcz,
  zamroź, bez nowych) i karty graczy (LV1–LV5, życie, nieśmiertelność, zniszcz czołg, bonusy).
  Prawy panel: statystyki i skala grafiki wybranego LV z podglądem na tle kratki oraz animacje.
- „Pokaż zaawansowane” (lewy panel): trasy i cele AI rysowane na planszy (`BattleScene.devDebug`,
  `src/engine/debug.ts`, rysowanie `Renderer.syncDebug`). Dane lecą w klatkach tylko po włączeniu
  i tylko w trybie developera.
- Statystyki czołgu gracza LV1–LV5: `config/czolgi.json` (moduł `src/engine/tankStats.ts`).
  Panel zmienia je na żywo, a „Zapisz do pliku” zapisuje je do tego pliku. Przy budowaniu plik
  trafia do gry, a lokalny serwer czyta go też przy starcie.
- Poziom LV1–LV5 to poziom czołgu w trakcie sesji: każda gwiazdka +1, a na LV5 premia punktowa.
  Wrogowie bez zmian.
- Grafiki wilczych czołgów są odłożone w `grafiki_odlozone/` (gra ma klasyczny wygląd). Żeby
  wróciły: przenieś katalog z powrotem jako `public/grafiki`.
- Grafiki z plików: `public/grafiki/…` według `ZADANIE_grafiki_czolgi_dla_ChatGPT.md`. Czego
  brakuje, rysujemy starym pixel artem. W trybie developera grafiki są czytane prosto z
  `public/`, więc po podmianie wystarczy odświeżyć stronę. Obecne pliki to tymczasowe wycinki z
  obrazka referencyjnego (`public/grafiki/TYMCZASOWE.txt`).
- Wczytywanie i animacja: `src/render/customSprites.ts`, rysowanie w `Renderer.syncTanks`.
  TV rysuje w wyższej rozdzielczości (`createApp(resolution)`), żeby szczegóły 64 px były widać.

## Poziom trudności

W lobby pierwszy podłączony gracz (zwykle Gracz 1) wybiera poziom: przycisk POZIOM na padzie,
Z / X na klawiaturze, L2 / Share na padzie PlayStation. Inni widzą tylko nazwę, TV pokazuje
poziom pod planszą. Poziomy są w `config/gra.json` → `poziomy` (Łatwy, Normalny, Trudny, Koszmar):
mnożnik liczby wrogów, ilu więcej naraz, tempo pojawiania się, co ilu wrogów bonus, życia na start
i jaka część wrogów jest o stopień mocniejsza. Sumuje się z mnożnikiem za liczbę graczy.
Normalny = oryginał.

## Menu Gracza 1 i szerokie plansze

Pierwszy podłączony gracz ma na padzie przycisk MENU. W lobby wybiera tam planszę, poziom
i START, a w grze menu pauzuje grę i daje WZNÓW / RESTART / KONIEC GRY. Planszę i poziom wybiera
tylko on, pozostali widzą je jako podgląd.

Wybór planszy idzie w kółko: losowa szeroka (SZER) → losowa (LOS) → 1…35. Losowa szeroka to cała
seria nowych plansz 13 × 21 (W1, W2…), każda następna też szeroka i losowa. Orzeł jest na środku,
gracze 3 i 4 startują dalej od niego, a wrogowie wjeżdżają z 5 miejsc. Szerokość ustawia się
w `src/engine/constants.ts` (`WIDE_FIELD_COLS`).

## Jeden link dla wszystkich

Wystarczy link do TV (`/tv`, na serwerze z kluczem `?k=…`). Na każdym urządzeniu w lobby jest
„Sterowanie tutaj”:

- **Ten ekran: TV + klawiatura / tylko TV** (klik przełącza). Na komputerze domyślnie
  z klawiaturą, na telewizorze i telefonie „tylko TV”, bo strzałki pilota nie powinny dołączać
  gracza. Wybór zapamiętuje przeglądarka, także w `#/pc` — PC może być samym ekranem, a grają
  telefony.
- **Pady PS / Xbox** działają zawsze: pierwszy przycisk dołącza gracza. Pady 8BitDo działają
  w obu trybach (X-input i D-input — w D-input krzyżak to oś nr 9). Puszczona gałka nie obraca
  czołgu: sam obrót liczy się, gdy mały wychył trwa ponad 80 ms.
- **Telefon** dostaje przycisk „Steruj tym telefonem”, który przełącza go w pad. Można też
  zeskanować QR z ekranu.

`#/pc` dalej działa: to ten sam ekran, z klawiaturą, dopóki nie przełączysz na „tylko TV”.

## Profile drużyny

Profil to wspólny zapis drużyny: XP z kupionymi bonusami i rekord, czyli najdalsza plansza,
osobno dla plansz z gry, losowych i szerokich. Pierwszy profil to **TankMonsters**.

- Wybór: w lobby strzałki przy „Profil” na ekranie TV/PC albo MENU Gracza 1 → PROFIL.
- Po wyborze wczytuje się postęp profilu. Plansze z gry ustawiają się na rekord, a losowe
  i szerokie startują od rekordu; przełącznik „Start od rekordu / od początku” to zmienia.
- Postęp zapisuje się sam, chwilę po każdej zmianie i przy zamykaniu serwera, do
  `data/profile-postep.json` lokalnie albo do `PARTY_DATA_DIR` na serwerze.
- Nowy profil: `aktualizuj_serwer.bat` → 7 „Dodaj profil drużyny”, potem 1 (Aktualizuj grę).
  Lista profili leży w `config/profile.json`.
- XP jest domyślnie włączone (`config/rozgrywka.json` → `xp.enabled`).

## Profile graczy

Każdy gracz może grać na swoim profilu ze statystykami: zabici wrogowie (osobno każdy typ
i granatem), gry, rozegrane i ukończone rundy, najdalsza plansza, strzały, trafienia, śmierci,
bonusy, życia, punkty i czas gry. Pola `level` i `xp` czekają na przyszłe poziomy postaci.

- Wybór: na padzie w lobby strzałki przy nazwie (pierwsza pozycja to GOŚĆ, bez zapisu). Telefon
  pamięta swój profil i wybiera go sam po dołączeniu. Dwa telefony nie mogą mieć tego samego.
- Klawiatura i pady podpięte do TV/PC: w lobby strzałka lewo / prawo (albo ‹ › przy graczu na
  ekranie TV) zmienia profil. Przeglądarka pamięta profil osobno dla klawiatury i każdego pada.
- Logo: kliknięcie nazwy na padzie zmienia logo na następne. Loga są w `config/loga.json`
  (SVG w polu 24 × 24); podmienimy je na loga od czata.
- TV pokazuje logo i nazwę gracza przy jego miejscu.
- Dodawanie, edycja (nazwa, logo) i usuwanie: w grze lokalnej (Ustawienia → Gracze) albo
  `aktualizuj_serwer.bat` → 10–12; na serwer trafiają przy synchronizacji. `id` się nie zmienia,
  więc statystyki zostają.
- Statystyki zapisują się same (najwyżej raz na 3 s i przy zamykaniu) do
  `data/gracze-statystyki.json` lokalnie albo do `PARTY_DATA_DIR` na serwerze.

Profil drużyny (np. TankMonsters, XP i rekord) wybiera się osobno: „Drużyna” na TV i w MENU.

### Gra lokalna na PC: własni gracze i dane

- Gra lokalna (bez klucza) trzyma listę graczy w `data/gracze.json`. Na start to kopia
  `config/gracze.json`; potem lista zmienia się tylko w grze.
- Lobby → Ustawienia → **Gracze**: lista (← → logo), wybór gracza: nazwa, logo, usuwanie
  (z potwierdzeniem), na końcu „+ Dodaj gracza”. Nazwę wpisuje się z klawiatury albo padem
  z siatki liter (krzyżak + A, OK — zapisz, B — wróć). Zmiany tylko w lobby, gdy nikt nie gra.
- Usunięty gracz znika z listy, ale jego statystyki zostają w pliku. Nowy gracz o tej samej
  nazwie dostaje nowe `id` i zaczyna od zera.
- Zmiany graczy z konsoli: `aktualizuj_serwer.bat` → 10–12 zmieniają tę samą listę
  (`data/gracze.json`; najpierw zatrzymują lokalną grę).

### Synchronizacja z serwerem rodzinnym

Gra lokalna (`uruchom_lokalnie.bat`) sama wymienia postęp z Mikrusem, gdy jest sieć: przy starcie,
po każdej grze i co 3 minuty (albo Ustawienia → Synchronizacja → „Teraz”). Bez sieci gra się
normalnie, a postęp czeka; w lobby widać „zsynchronizowano 14:32”, „brak sieci — spróbuję sam…”
albo „nowy postęp czeka na wysłanie”.

- Wysyłana jest tylko różnica od ostatniej synchronizacji: liczniki graczy (zabici, gry, XP…),
  pula i ulepszenia drużyn, nowi / zmienieni / usunięci gracze. Serwer dolicza ją do swojego stanu
  i odsyła całość — gra lokalna dostaje też to, co grali inni online.
- Liczniki się sumują, rekordy plansz biorą większą wartość, pula XP nie schodzi poniżej zera
  (gdy obie strony ją wydały). Ustawienia XP zostają lokalne.
- Zerwane połączenie: ta sama paczka idzie jeszcze raz z tym samym `id`, serwer nie dolicza
  drugi raz (dziennik `synchronizacja-dziennik.json` w danych serwera).
- Pierwsza synchronizacja niczego nie wysyła, tylko bierze stan serwera; lokalne pliki trafiają
  przed tym do `data/kopie/<czas>-przed-synchronizacja/`.
- Stan synchronizacji: `data/synchronizacja.json` (nie ruszać ręcznie).
- Droga: SSH z kluczem z `klucz_ssh.bat` (`root@srv42.mikr.us:10174`, `PARTY_SYNC_SSH`) →
  komenda `battle-city-sync` na serwerze → wewnętrzny punkt gry `127.0.0.1:8092/sync`
  (`PARTY_SYNC_TOKEN`, `PARTY_SYNC_PORT`; nginx go nie widzi).
- Na serwerze lista graczy też leży w danych (`gracze.json` w `PARTY_DATA_DIR`, na start kopia
  `config/gracze.json` z paczki). Z ekranu TV na serwerze graczy się nie zmienia.
- Sprawdzanie na jednym PC: drugi serwer z `PARTY_KEY` i `PARTY_SYNC_TOKEN`, a gra lokalna
  z `PARTY_SYNC_URL=http://127.0.0.1:8092/sync` i tym samym tokenem.

## Stopnie graczy

Gracz z profilem zbiera XP za zniszczonych wrogów (tyle samo co pula drużyny, `xp.killRewards`).
Stopnie (Szeregowy → Generał) i ich progi są w `config/stopnie.json`: `pierwszyAwansXp` (10000 ≈
10 gier) i `kolejnyMnoznik` (każdy kolejny awans +12% trudniejszy). Na padzie i na TV są dwa kółka:
awatar gracza i odznaka stopnia z pierścieniem postępu. Awans pokazuje się wszystkim na kilka sekund.
Awatary (64) są w `config/loga.json`.
