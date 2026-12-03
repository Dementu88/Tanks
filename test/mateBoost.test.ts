import { describe, expect, it } from 'vitest'
import { MATE_BOOST_MS } from '../src/engine/BattleScene'
import { determinePowerUpName } from '../src/engine/systems/powerup'
import TerrainMap from '../src/engine/map/TerrainMap'
import { makeStage, P1, P2, runUntilPlaying, runUntilSpawned, setup } from './helpers'

describe('znajdźka towarzysza', () => {
  it('towarzysz gra na LV5 przez minutę, potem wraca do kupionego poziomu', () => {
    const { session, run } = setup(
      [makeStage('t', ['20*armor'])],
      [P1, { ...P2, npc: true, pilotLevel: 1 }],
    )
    runUntilPlaying(session, run)
    runUntilSpawned(session, run)
    const scene = session.scene!
    // wrogowie stoją, żeby nikt nie zginął i plansza się nie skończyła
    scene.devFreezeBots(true)
    const mate = () => scene.tanks.find((t) => t.side === 'player' && t.color === P2.color)!
    expect(mate().dots).toBe(1)
    scene.devSpawnPowerUp(0, 'mate')
    run(100)
    expect(mate().dots).toBe(5)
    run(MATE_BOOST_MS - 1000)
    expect(mate().dots).toBe(5)
    run(2000)
    expect(mate().dots).toBe(1)
  }, 30_000)

  it('bez towarzysza znajdźka towarzysza się nie losuje', () => {
    const map = TerrainMap.fromRaw(makeStage('t'))
    const names = (withMate: boolean) => {
      const seen = new Set<string>()
      for (let i = 0; i < 200; i += 1) {
        const r = (i * 0.618) % 1
        seen.add(determinePowerUpName(map, [], () => r, withMate))
      }
      return seen
    }
    expect(names(false).has('mate')).toBe(false)
    expect(names(true).has('mate')).toBe(true)
  })
})
