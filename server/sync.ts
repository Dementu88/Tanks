import type { TankLevel } from '../src/engine/types'
import { levelCap, XP_TRAITS, type XpTrait } from '../src/engine/sessionXp'
import { rankIndex } from '../src/party/ranks'
import { validPlayerName, type PlayerDef, type PlayerStats } from './players'
import { NAME_PATTERN as TEAM_NAME, type ProfileRecord } from './profiles'

/**
 * Synchronizacja gry lokalnej z serwerem rodzinnym. Lokalnie gramy bez sieci; potem gra wysyła
 * tylko to, co doszło od ostatniej udanej synchronizacji (różnicę), a serwer dolicza ją do swojego
 * stanu i odsyła całość. Liczniki się sumują, rekordy biorą większą wartość — dzięki temu gra
 * lokalna i gra online (telefony na Mikrusie) nie nadpisują sobie postępu.
 */

export interface SyncTeam {
  bank: number
  earned: number
  levels: Record<XpTrait, number>
  record: ProfileRecord
}

export interface SyncState {
  version: 1
  roster: PlayerDef[]
  stats: Record<string, PlayerStats>
  teams: Record<string, SyncTeam>
}

/** liczniki gracza, które się sumują (bestStage: większa wartość, level: z XP) */
const COUNTERS = [
  'games',
  'stagesPlayed',
  'stagesCleared',
  'grenadeKills',
  'shots',
  'hits',
  'deaths',
  'powerups',
  'livesGained',
  'teammateHits',
  'score',
  'playTimeMs',
  'xp',
] as const
const KILLS: TankLevel[] = ['basic', 'fast', 'power', 'armor']

type Counter = (typeof COUNTERS)[number]
export type StatsDelta = Partial<Record<Counter, number>> & {
  kills?: Partial<Record<TankLevel, number>>
  bestStage?: number
}

export interface TeamDelta {
  /** może być ujemne: ulepszenia kupione z puli */
  bank: number
  earned: number
  levels: Partial<Record<XpTrait, number>>
  record: ProfileRecord
}

export interface SyncDelta {
  /** ten sam id przy ponowieniu — serwer nie doliczy drugi raz */
  id: string
  add: PlayerDef[]
  rename: { id: string; name: string }[]
  logo: { id: string; logo: string }[]
  remove: string[]
  stats: Record<string, StatsDelta>
  teams: Record<string, TeamDelta>
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : 0)
/** liczniki tylko rosną; ujemna różnica (np. podmieniony plik) nie odejmuje na serwerze */
const grow = (now: unknown, before: unknown) => Math.max(0, num(now) - num(before))

export function emptyDelta(id: string): SyncDelta {
  return { id, add: [], rename: [], logo: [], remove: [], stats: {}, teams: {} }
}

export function deltaIsEmpty(d: SyncDelta): boolean {
  return (
    d.add.length + d.rename.length + d.logo.length + d.remove.length === 0 &&
    Object.keys(d.stats).length === 0 &&
    Object.keys(d.teams).length === 0
  )
}

/** co zmieniło się od `base` do `now` */
export function diffState(base: SyncState, now: SyncState, id: string): SyncDelta {
  const d = emptyDelta(id)
  const before = new Map(base.roster.map((p) => [p.id, p]))
  const after = new Set(now.roster.map((p) => p.id))
  for (const p of now.roster) {
    const old = before.get(p.id)
    if (old == null) d.add.push({ ...p })
    else {
      if (old.name !== p.name) d.rename.push({ id: p.id, name: p.name })
      if (old.logo !== p.logo) d.logo.push({ id: p.id, logo: p.logo })
    }
  }
  for (const p of base.roster) if (!after.has(p.id)) d.remove.push(p.id)

  for (const [id, s] of Object.entries(now.stats)) {
    if (!after.has(id)) continue
    const b = base.stats[id]
    const sd: StatsDelta = {}
    for (const key of COUNTERS) {
      const v = grow(s[key], b?.[key])
      if (v > 0) sd[key] = v
    }
    for (const level of KILLS) {
      const v = grow(s.kills?.[level], b?.kills?.[level])
      if (v > 0) (sd.kills ??= {})[level] = v
    }
    if (num(s.bestStage) > num(b?.bestStage)) sd.bestStage = num(s.bestStage)
    if (Object.keys(sd).length > 0) d.stats[id] = sd
  }

  for (const [name, t] of Object.entries(now.teams)) {
    const b = base.teams[name]
    const levels: Partial<Record<XpTrait, number>> = {}
    for (const trait of XP_TRAITS) {
      const v = grow(t.levels[trait], b?.levels[trait])
      if (v > 0) levels[trait] = v
    }
    const td: TeamDelta = {
      bank: num(t.bank) - num(b?.bank),
      earned: grow(t.earned, b?.earned),
      levels,
      record: { ...t.record },
    }
    const recordUp =
      b == null || (['classic', 'random', 'wide'] as const).some((m) => t.record[m] > b.record[m])
    if (b == null || td.bank !== 0 || td.earned > 0 || Object.keys(levels).length > 0 || recordUp)
      d.teams[name] = td
  }
  return d
}

const NAME_LIMIT = 24
/** klucze z zewnątrz trafiają do zwykłych obiektów: „__proto__” i spółka nie przejdą */
const RESERVED = new Set(['__proto__', 'constructor', 'prototype'])
const PLAYER_ID = { test: (id: string) => /^[a-z0-9_-]{1,24}$/.test(id) && !RESERVED.has(id) }
const own = (o: object, key: string) => Object.prototype.hasOwnProperty.call(o, key)

/** dolicza różnicę do stanu (nowy obiekt); `maxLevel` — górna granica poziomu ulepszenia */
export function applyDelta(state: SyncState, d: SyncDelta, maxLevel: number): SyncState {
  const out: SyncState = structuredClone(state)
  const byId = new Map(out.roster.map((p) => [p.id, p]))
  const nameTaken = (name: string, self: string) =>
    out.roster.some(
      (p) => p.id !== self && p.name.toLocaleLowerCase('pl') === name.toLocaleLowerCase('pl'),
    )

  for (const p of d.add ?? []) {
    // ten sam id dodany w obu miejscach to ten sam gracz
    const clean = validPlayerName(p.name)
    if (byId.has(p.id) || !PLAYER_ID.test(p.id) || clean == null) continue
    let name = clean
    for (let k = 2; nameTaken(name, p.id); k += 1) name = `${clean.slice(0, NAME_LIMIT - 3)} ${k}`
    const added = { id: p.id, name, logo: p.logo }
    out.roster.push(added)
    byId.set(p.id, added)
  }
  for (const r of d.rename ?? []) {
    const p = byId.get(r.id)
    const clean = validPlayerName(r.name)
    if (p != null && clean != null && !nameTaken(clean, r.id)) p.name = clean
  }
  for (const l of d.logo ?? []) {
    const p = byId.get(l.id)
    if (p != null) p.logo = l.logo
  }
  const removed = new Set(d.remove ?? [])
  out.roster = out.roster.filter((p) => !removed.has(p.id))

  // nowi gracze dostają puste liczniki przed doliczeniem swoich
  for (const p of out.roster) {
    if (!own(out.stats, p.id)) out.stats[p.id] = blankStats()
    out.stats[p.id]!.logo = p.logo
  }

  for (const [id, sd] of Object.entries(d.stats ?? {})) {
    const s = own(out.stats, id) ? out.stats[id] : undefined
    // gracz usunięty w międzyczasie po drugiej stronie — jego liczniki przepadają
    if (s == null || !out.roster.some((p) => p.id === id)) continue
    for (const key of COUNTERS) s[key] = num(s[key]) + Math.max(0, num(sd[key]))
    for (const level of KILLS)
      s.kills[level] = num(s.kills[level]) + Math.max(0, num(sd.kills?.[level]))
    s.bestStage = Math.max(num(s.bestStage), num(sd.bestStage))
    s.level = rankIndex(s.xp)
  }
  for (const id of Object.keys(out.stats))
    if (!out.roster.some((p) => p.id === id)) delete out.stats[id]

  for (const [name, td] of Object.entries(d.teams ?? {})) {
    if (!TEAM_NAME.test(name) || RESERVED.has(name)) continue
    if (!own(out.teams, name))
      out.teams[name] = {
        bank: 0,
        earned: 0,
        levels: Object.fromEntries(XP_TRAITS.map((k) => [k, 0])) as Record<XpTrait, number>,
        record: { classic: 0, random: 0, wide: 0 },
      }
    const t = out.teams[name]!
    // obie strony mogły wydać tę samą pulę — pula nie schodzi poniżej zera
    t.bank = Math.max(0, num(t.bank) + num(td.bank))
    t.earned = num(t.earned) + Math.max(0, num(td.earned))
    for (const trait of XP_TRAITS)
      t.levels[trait] = Math.min(
        levelCap(trait, maxLevel),
        num(t.levels[trait]) + Math.max(0, num(td.levels?.[trait])),
      )
    for (const mode of ['classic', 'random', 'wide'] as const)
      t.record[mode] = Math.max(num(t.record[mode]), num(td.record?.[mode]))
  }
  return out
}

function blankStats(): PlayerStats {
  return {
    games: 0,
    stagesPlayed: 0,
    stagesCleared: 0,
    bestStage: 0,
    kills: { basic: 0, fast: 0, power: 0, armor: 0 },
    grenadeKills: 0,
    shots: 0,
    hits: 0,
    deaths: 0,
    powerups: 0,
    livesGained: 0,
    teammateHits: 0,
    score: 0,
    playTimeMs: 0,
    level: 0,
    xp: 0,
  }
}

/** podstawowe sprawdzenie różnicy przysłanej z zewnątrz (reszta: num() przy liczeniu) */
export function parseDelta(raw: unknown): SyncDelta | null {
  if (raw == null || typeof raw !== 'object') return null
  const d = raw as Partial<SyncDelta>
  if (typeof d.id !== 'string' || d.id.length < 8 || d.id.length > 64) return null
  const list = <T>(v: unknown, ok: (x: T) => boolean): T[] =>
    Array.isArray(v) ? (v as T[]).filter((x) => x != null && typeof x === 'object' && ok(x)) : []
  const str = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 64
  const obj = (v: unknown) => (v != null && typeof v === 'object' && !Array.isArray(v) ? v : {})
  return {
    id: d.id,
    add: list<PlayerDef>(d.add, (p) => str(p.id) && str(p.name) && typeof p.logo === 'string'),
    rename: list<{ id: string; name: string }>(d.rename, (r) => str(r.id) && str(r.name)),
    logo: list<{ id: string; logo: string }>(d.logo, (l) => str(l.id) && str(l.logo)),
    remove: Array.isArray(d.remove) ? d.remove.filter(str) : [],
    stats: obj(d.stats) as Record<string, StatsDelta>,
    teams: obj(d.teams) as Record<string, TeamDelta>,
  }
}
