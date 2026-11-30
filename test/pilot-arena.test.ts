import { describe, it } from 'vitest'
import { PILOT_MAX_LEVEL, PILOT_MIN_LEVEL, pilotSkill } from '../src/engine/ai/pilot-skill'
import { STEP_MS } from '../src/engine/Game'
import GameSession from '../src/engine/GameSession'
import { resetBulletIds } from '../src/engine/entities/Bullet'
import { resetTankIds } from '../src/engine/entities/Tank'
import { seededRandom } from '../src/engine/random'
import InputManager from '../src/input/InputManager'
import { stages } from '../src/stages'
import { P1 } from './helpers'

/** jedna plansza najwyżej 10 minut czasu gry */
const TIME_LIMIT = 600_000
const SEEDS = Number(process.env.ARENA_SEEDS ?? 4)
const STAGES = Number(process.env.PILOT_STAGES ?? 8)
/** pierwsze ziarno: ARENA_SEED_FROM=5 daje inny zestaw losowań do sprawdzenia wniosków */
const SEED_FROM = Number(process.env.ARENA_SEED_FROM ?? 1)
/** PILOT_LEVELS="2,5" — tylko te poziomy */
const ONLY = process.env.PILOT_LEVELS?.split(',').map(Number)
/**
 * Strojenie bez edycji kodu: PILOT_TRY='{"5":{"evade":true}}' podmienia cechy poziomu
 * na czas pomiaru (pilotSkill oddaje wspólny obiekt poziomu).
 */
for (const [level, patch] of Object.entries(JSON.parse(process.env.PILOT_TRY ?? '{}'))) {
  Object.assign(pilotSkill(Number(level)), patch)
}

type Outcome = 'win' | 'eagle' | 'dead' | 'timeout'

/** towarzysz NPC gra sam jedną planszę (poziom trudności gry: Normalny) */
function play(stageIndex: number, level: number, seed: number) {
  resetTankIds()
  resetBulletIds()
  let deaths = 0
  const session = new GameSession(
    [stages[stageIndex]],
    0,
    [{ ...P1, id: 'npc', npc: true, pilotLevel: level }],
    { play: () => {} },
    {
      autopilot: false,
      random: seededRandom(seed),
      events: {
        emit: (e) => {
          if (e.type === 'player_died') deaths += 1
        },
      },
    },
  )
  const input = new InputManager()
  let elapsed = 0
  while (session.phase !== 'ended' && elapsed < TIME_LIMIT) {
    session.step(STEP_MS, input)
    elapsed += STEP_MS
  }
  const scene = session.scene!
  const outcome: Outcome = session.cleared
    ? 'win'
    : session.phase !== 'ended'
      ? 'timeout'
      : scene.loseReason === 'eagle'
        ? 'eagle'
        : 'dead'
  return { outcome, seconds: Math.round(scene.time / 1000), deaths }
}

/**
 * Pomiar poziomów towarzysza: `PILOT_ARENA=1 pnpm vitest run test/pilot-arena.test.ts`.
 * Każdy poziom gra sam pierwsze PILOT_STAGES plansz po ARENA_SEEDS razy; wynik zależy od
 * ziaren, więc wnioski sprawdzaj na innym zestawie (ARENA_SEED_FROM).
 */
describe.runIf(process.env.PILOT_ARENA)('poziomy towarzysza NPC', () => {
  it('każdy poziom sam na pierwszych planszach', async () => {
    const rows: string[] = []
    for (let level = PILOT_MIN_LEVEL; level <= PILOT_MAX_LEVEL; level += 1) {
      if (ONLY != null && !ONLY.includes(level)) continue
      const total: Record<Outcome, number> = { win: 0, eagle: 0, dead: 0, timeout: 0 }
      let deaths = 0
      let winSeconds = 0
      for (let stage = 0; stage < STAGES; stage += 1) {
        // oddech dla vitest: długi pomiar nie może blokować jego komunikacji
        await new Promise((r) => setTimeout(r, 0))
        for (let seed = SEED_FROM; seed < SEED_FROM + SEEDS; seed += 1) {
          const r = play(stage, level, seed)
          total[r.outcome] += 1
          deaths += r.deaths
          if (r.outcome === 'win') winSeconds += r.seconds
        }
      }
      const n = STAGES * SEEDS
      rows.push(
        `LV${level}: wygrane ${total.win}/${n} (${Math.round((100 * total.win) / n)}%)` +
          ` · orzeł ${total.eagle} · zgon ${total.dead} · czas ${total.timeout}` +
          ` · zgony/planszę ${(deaths / n).toFixed(1)}` +
          ` · śr. czas wygranej ${total.win > 0 ? Math.round(winSeconds / total.win) : '-'} s`,
      )
    }
    console.log(rows.join('\n'))
  }, 1_800_000)
})
