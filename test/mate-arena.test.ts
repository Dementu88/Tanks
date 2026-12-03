import { describe, it } from 'vitest'
import { PILOT_MAX_LEVEL, pilotSkill } from '../src/engine/ai/pilot-skill'
import TeammateBrain, { AMBUSH, TEAM_TRY } from '../src/engine/ai/teammate-brain'
import BattleScene from '../src/engine/BattleScene'
import { STEP_MS } from '../src/engine/Game'
import GameSession, { type PlayerConfig } from '../src/engine/GameSession'
import { PLAYER_COLORS, playerSpawns } from '../src/engine/constants'
import { resetBulletIds } from '../src/engine/entities/Bullet'
import { resetTankIds } from '../src/engine/entities/Tank'
import { seededRandom } from '../src/engine/random'
import InputManager from '../src/input/InputManager'
import { stages } from '../src/stages'

const TIME_LIMIT = 600_000
const SEEDS = Number(process.env.ARENA_SEEDS ?? 3)
const STAGES = Number(process.env.PILOT_STAGES ?? 8)
const SEED_FROM = Number(process.env.ARENA_SEED_FROM ?? 1)
/** poziom pilota, który udaje człowieka (2 = słabszy gracz, 4 = dobry) */
const HUMAN = Number(process.env.MATE_HUMAN ?? 3)
/** miejsca „ludzi” 0–3, np. MATE_SEATS="1,2"; towarzysz bierze pierwsze wolne, jak na serwerze */
const SEATS = (process.env.MATE_SEATS ?? '0').split(',').map(Number)
Object.assign(TEAM_TRY, JSON.parse(process.env.MATE_TRY ?? '{}'))
Object.assign(AMBUSH, JSON.parse(process.env.MATE_AMBUSH ?? '{}'))
/** MATE_LEVELS="0,1,5"; 0 = gra bez towarzysza (punkt odniesienia) */
const LEVELS = (process.env.MATE_LEVELS ?? '0,1,2,3,4,5').split(',').map(Number)
for (const [level, patch] of Object.entries(JSON.parse(process.env.PILOT_TRY ?? '{}'))) {
  Object.assign(pilotSkill(Number(level)), patch)
}

/**
 * Dubler człowieka to też pilot, ale towarzysz ma go widzieć jako człowieka (ctx.pilots),
 * tak jak w prawdziwej grze — sterowanie zostaje po staremu (slot.state.pilot).
 */
const proto = BattleScene.prototype as unknown as { aiContext: () => { pilots: string[] } }
const realContext = proto.aiContext
proto.aiContext = function (this: unknown) {
  const ctx = realContext.call(this)
  return { ...ctx, pilots: ctx.pilots.map((p, i) => (i < SEATS.length ? 'human' : p)) }
}

/**
 * Dubler gra zawsze tak samo (bez uważania na kolegę), żeby porównanie
 * wersji towarzysza nie zmieniało przy okazji „człowieka”. Poziom 100+n = dubler o umiejętnościach n.
 */
const DOUBLE = 100
const brain = TeammateBrain.prototype as unknown as { setLevel: (level?: number) => void }
const realSetLevel = brain.setLevel
brain.setLevel = function (this: { skill: unknown }, level?: number) {
  if (level == null || level < DOUBLE) return realSetLevel.call(this, level)
  this.skill = { ...pilotSkill(level - DOUBLE), friendlyCare: false }
}

type Outcome = 'win' | 'eagle' | 'dead' | 'timeout'

interface Tally {
  outcome: Outcome
  humanDeaths: number
  mateDeaths: number
  humanKills: number
  mateKills: number
  /** towarzysz zamroził człowieka / człowiek towarzysza */
  mateHitHuman: number
  humanHitMate: number
  humanPowerUps: number
  matePowerUps: number
  /** ms, gdy człowiek stał w miejscu z towarzyszem tuż przed lufą */
  blockedMs: number
  /** średnia odległość towarzysz–człowiek (pola 16 px) */
  distance: number
  /** średni wiersz towarzysza (pola 16 px od góry, 0–12) */
  mateRow: number
}

function play(stageIndex: number, mateLevel: number, seed: number): Tally {
  resetTankIds()
  resetBulletIds()
  const t: Tally = {
    outcome: 'timeout',
    humanDeaths: 0,
    mateDeaths: 0,
    humanKills: 0,
    mateKills: 0,
    mateHitHuman: 0,
    humanHitMate: 0,
    humanPowerUps: 0,
    matePowerUps: 0,
    blockedMs: 0,
    distance: 0,
    mateRow: 0,
  }
  const seat = (slot: number): PlayerConfig => ({
    control: {
      up: `A${slot}U`,
      down: `A${slot}D`,
      left: `A${slot}L`,
      right: `A${slot}R`,
      fire: `A${slot}F`,
    },
    color: PLAYER_COLORS[slot],
    spawnPos: playerSpawns()[slot],
  })
  const players: PlayerConfig[] = SEATS.map((slot) => ({
    ...seat(slot),
    id: `human-${slot}`,
    npc: true,
    pilotLevel: DOUBLE + HUMAN,
  }))
  const free = [0, 1, 2, 3].find((slot) => !SEATS.includes(slot))
  if (mateLevel > 0 && free != null) {
    players.push({ ...seat(free), color: 'black', id: 'mate', npc: true, pilotLevel: mateLevel })
  }
  const session = new GameSession(
    [stages[stageIndex]],
    0,
    players,
    { play: () => {} },
    {
      autopilot: false,
      random: seededRandom(seed),
      events: {
        emit: (e) => {
          const human = 'playerId' in e && e.playerId !== 'mate'
          if (e.type === 'player_died') human ? (t.humanDeaths += 1) : (t.mateDeaths += 1)
          if (e.type === 'bot_killed') human ? (t.humanKills += 1) : (t.mateKills += 1)
          if (e.type === 'powerup_picked') human ? (t.humanPowerUps += 1) : (t.matePowerUps += 1)
          if (e.type === 'teammate_hit') human ? (t.humanHitMate += 1) : (t.mateHitHuman += 1)
        },
      },
    },
  )
  const input = new InputManager()
  let elapsed = 0
  let last: { x: number; y: number } | null = null
  let distSum = 0
  let distN = 0
  let rowSum = 0
  let rowN = 0
  while (session.phase !== 'ended' && elapsed < TIME_LIMIT) {
    session.step(STEP_MS, input)
    elapsed += STEP_MS
    const tanks = session.scene?.tanks ?? []
    // odległość i blokowanie: względem pierwszego „człowieka”
    const human = tanks.find(
      (k) => k.side === 'player' && k.alive && k.color === PLAYER_COLORS[SEATS[0]],
    )
    const mate = tanks.find((k) => k.side === 'player' && k.alive && k.color === 'black')
    if (mate != null && session.scene?.status === 'playing') {
      rowSum += mate.y / 16
      rowN += 1
    }
    if (human != null && mate != null && session.scene?.status === 'playing') {
      distSum += (Math.abs(human.x - mate.x) + Math.abs(human.y - mate.y)) / 16
      distN += 1
      const still = last != null && last.x === human.x && last.y === human.y
      if (still && inFront(human, mate)) t.blockedMs += STEP_MS
    }
    last = human == null ? null : { x: human.x, y: human.y }
  }
  const scene = session.scene!
  t.outcome = session.cleared
    ? 'win'
    : session.phase !== 'ended'
      ? 'timeout'
      : scene.loseReason === 'eagle'
        ? 'eagle'
        : 'dead'
  t.distance = distN > 0 ? distSum / distN : 0
  t.mateRow = rowN > 0 ? rowSum / rowN : 0
  return t
}

type Box = { x: number; y: number; direction: string }
/** towarzysz styka się z przodem człowieka */
function inFront(a: Box, b: Box): boolean {
  const near = (u: number, v: number) => Math.abs(u - v) < 16
  switch (a.direction) {
    case 'up':
      return near(a.x, b.x) && b.y < a.y && a.y - b.y <= 17
    case 'down':
      return near(a.x, b.x) && b.y > a.y && b.y - a.y <= 17
    case 'left':
      return near(a.y, b.y) && b.x < a.x && a.x - b.x <= 17
    default:
      return near(a.y, b.y) && b.x > a.x && b.x - a.x <= 17
  }
}

/**
 * Towarzysz z „człowiekiem”: `MATE_ARENA=1 pnpm vitest run test/mate-arena.test.ts`.
 * Człowieka udaje pilot poziomu MATE_HUMAN; LV0 = bez towarzysza (odniesienie).
 */
describe.runIf(process.env.MATE_ARENA)('towarzysz z graczem', () => {
  it('pomocnik czy ciężar', async () => {
    const rows: string[] = [
      `ludzie na miejscach ${SEATS.join(',')} = pilot LV${HUMAN}, ${STAGES} plansz × ${SEEDS} ziaren, ${JSON.stringify(TEAM_TRY)} ${process.env.PILOT_TRY ?? ''} ${process.env.MATE_AMBUSH ?? ''}`,
    ]
    for (const level of LEVELS) {
      if (level < 0 || level > PILOT_MAX_LEVEL) continue
      const sum: Record<string, number> = {}
      const out: Record<Outcome, number> = { win: 0, eagle: 0, dead: 0, timeout: 0 }
      for (let stage = 0; stage < STAGES; stage += 1) {
        await new Promise((r) => setTimeout(r, 0))
        for (let seed = SEED_FROM; seed < SEED_FROM + SEEDS; seed += 1) {
          const r = play(stage, level, seed)
          out[r.outcome] += 1
          for (const [k, v] of Object.entries(r))
            if (typeof v === 'number') sum[k] = (sum[k] ?? 0) + v
        }
      }
      const n = STAGES * SEEDS
      const avg = (k: string) => ((sum[k] ?? 0) / n).toFixed(1)
      rows.push(
        `${level === 0 ? 'sam   ' : `LV${level}   `} wygr ${out.win}/${n} orzeł ${out.eagle} zgon ${out.dead} czas ${out.timeout}` +
          ` | zgony cz/tow ${avg('humanDeaths')}/${avg('mateDeaths')}` +
          ` | zabicia cz/tow ${avg('humanKills')}/${avg('mateKills')}` +
          ` | znajdźki ${avg('humanPowerUps')}/${avg('matePowerUps')}` +
          ` | mrozi cz ${avg('mateHitHuman')} | blokuje ${(Number(avg('blockedMs')) / 1000).toFixed(1)}s` +
          ` | odl ${avg('distance')} | wiersz tow ${avg('mateRow')}`,
      )
    }
    console.log(rows.join('\n'))
  }, 3_600_000)
})
