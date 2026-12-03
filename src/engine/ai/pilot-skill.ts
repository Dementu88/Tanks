/**
 * Poziomy umiejętności pilota-towarzysza (TeammateBrain). Poziom to zestaw przełączników:
 * co pilot w ogóle potrafi i jak szybko reaguje — sam czołg (prędkość, pancerz) zostaje
 * taki jak u gracza. Poziom domyślny to pilot z oryginału; od niego liczą się testy-nagrania.
 */
export interface PilotSkill {
  /** co ile ms wybiera cel na nowo */
  replanMs: number
  /** tyle ms wróg musi stać na linii strzału, zanim pilot naciśnie spust */
  aimDelayMs: number
  /** zestrzeliwuje pociski lecące prosto w niego */
  counter: boolean
  /** nie wjeżdża pod pocisk, który właśnie przelatuje */
  watchBullets: boolean
  /** schodzi z linii lufy wroga i czeka, aż ten wystrzeli */
  evade: boolean
  /** omija pola pod lufami wrogów przy wyborze trasy */
  exposure: boolean
  /** zbiera znajdźki */
  powerUps: boolean
  /** pilnuje orła: wróg blisko bazy ma pierwszeństwo, otwiera sobie drogi obrony */
  guardEagle: boolean
  /** strzela z wyprzedzeniem do wroga, który dopiero wjedzie na linię strzału */
  lead: boolean
  /** nie strzela, gdy kolega zdąży wjechać w tor pocisku (trafiony kolega stoi zamrożony) */
  friendlyCare: boolean
  /**
   * zasadzka: nie goni wrogów pod górę planszy, tylko czeka w środkowym pasie na polu z długą
   * linią ognia i strzela do tych, którzy zjeżdżają
   */
  ambush: boolean
  /** przy tylu wrogach do końca planszy (i mniej) zasadzka zamienia się w polowanie */
  huntBelow: number
  /**
   * ostatni żywy (gracze bez żyć): broni orła, podnosi tylko bezpieczne znajdźki (każda ożywia
   * graczy) i rusza się tylko po to
   */
  lastStand: boolean
}

export const PILOT_MIN_LEVEL = 1
export const PILOT_MAX_LEVEL = 5
export const PILOT_DEFAULT_LEVEL = 4

const LEVELS: PilotSkill[] = [
  // 1 — żółtodziób: wolno myśli, długo celuje, nie zestrzeliwuje pocisków, orzeł go nie obchodzi
  {
    replanMs: 1000,
    aimDelayMs: 350,
    counter: false,
    watchBullets: true,
    evade: true,
    exposure: false,
    powerUps: false,
    guardEagle: false,
    lead: false,
    friendlyCare: false,
    ambush: false,
    huntBelow: 0,
    lastStand: false,
  },
  // 2 — zestrzeliwuje pociski, omija lufy, zbiera znajdźki; orła dalej nie pilnuje
  {
    replanMs: 700,
    aimDelayMs: 300,
    counter: true,
    watchBullets: true,
    evade: true,
    exposure: true,
    powerUps: true,
    guardEagle: false,
    lead: false,
    friendlyCare: false,
    ambush: false,
    huntBelow: 0,
    lastStand: false,
  },
  // 3 — broni orła, celuje szybciej, uważa na kolegę przy strzale
  {
    replanMs: 450,
    aimDelayMs: 150,
    counter: true,
    watchBullets: true,
    evade: true,
    exposure: true,
    powerUps: true,
    guardEagle: true,
    lead: false,
    friendlyCare: true,
    ambush: false,
    huntBelow: 0,
    lastStand: false,
  },
  // 4 — pilot z oryginału
  {
    replanMs: 300,
    aimDelayMs: 0,
    counter: true,
    watchBullets: true,
    evade: true,
    exposure: true,
    powerUps: true,
    guardEagle: true,
    lead: false,
    friendlyCare: true,
    ambush: false,
    huntBelow: 0,
    lastStand: false,
  },
  // 5 — koks: dwa razy szybciej zmienia plan, strzela z wyprzedzeniem i gra według drzewka:
  // zasadzka w środkowym pasie, polowanie na ostatnich wrogów, tryb ostatniego żywego.
  // Zasadzka w pomiarach nie zmieniała wygranych, ale towarzysz rzadziej ginął i zostawiał
  // graczowi więcej zabić — partner zamiast rambo. W pomiarach wersja,
  // która nie schodziła z linii luf („niczego się nie boi”), wygrywała rzadziej niż poziom 4,
  // więc ostrożność zostaje.
  // Smycz (słabszy pilot trzyma się bazy albo gracza) i osłona gracza (pierwszeństwo dla wrogów
  // przy graczu) w pomiarach test/mate-arena.test.ts obniżały wygrane: pilot przy bazie ściąga
  // ogień na orła — dlatego ich tu nie ma
  {
    replanMs: 150,
    aimDelayMs: 0,
    counter: true,
    watchBullets: true,
    evade: true,
    exposure: true,
    powerUps: true,
    guardEagle: true,
    lead: true,
    friendlyCare: true,
    ambush: true,
    huntBelow: 6,
    lastStand: true,
  },
]

export function clampPilotLevel(level: number): number {
  if (!Number.isFinite(level)) return PILOT_DEFAULT_LEVEL
  return Math.min(PILOT_MAX_LEVEL, Math.max(PILOT_MIN_LEVEL, Math.round(level)))
}

export function pilotSkill(level: number = PILOT_DEFAULT_LEVEL): PilotSkill {
  return LEVELS[clampPilotLevel(level) - 1]!
}
