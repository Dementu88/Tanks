// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { GameEvent } from '../src/engine/events'
import { GAMEPLAY } from '../src/engine/gameplayConfig'
import { LOGO_IDS, PlayerBook, type PlayerDef, type RosterStore } from '../server/players'
import { Profiles } from '../server/profiles'
import { applyDelta, diffState, parseDelta, type SyncState } from '../server/sync'
import {
  createSyncClient,
  createSyncHost,
  exportState,
  memoryStore,
  sshProblem,
  type SyncFile,
  type SyncTransport,
} from '../server/syncService'

const START: PlayerDef[] = [
  { id: 'odium', name: 'Odium', logo: LOGO_IDS[0]! },
  { id: 'hit', name: 'Hit', logo: LOGO_IDS[1]! },
]

const kill = (playerId: string): GameEvent =>
  ({ type: 'bot_killed', time: 0, playerId, level: 'basic', score: 100, by: 'bullet' }) as GameEvent

function rosterMemory(): RosterStore {
  let saved: PlayerDef[] | null = null
  return {
    load: async () => saved,
    save: async (defs) => void (saved = defs.map((d) => ({ ...d }))),
  }
}

/** jedna strona: gracze + drużyny w pamięci, XP włączone */
async function side() {
  const book = new PlayerBook(START, null, 0, rosterMemory())
  const profiles = new Profiles(['TankMonsters'])
  await Promise.all([book.ready, profiles.ready])
  profiles.xp.configure({ ...profiles.xp.snapshot().config, enabled: true })
  const play = (id: string, kills: number) => {
    for (let i = 0; i < kills; i += 1) {
      book.record(kill(id))
      profiles.xp.record(kill(id))
    }
  }
  return { book, profiles, play }
}

const killsOf = (s: { book: PlayerBook }, id: string) => s.book.statsOf(id)?.kills.basic ?? 0
const reward = GAMEPLAY.xpKillRewards.basic

describe('scalanie różnic', () => {
  it('liczniki się sumują, rekord bierze większy, pula może zejść w dół, ale nie pod zero', () => {
    const base: SyncState = {
      version: 1,
      roster: START,
      stats: {},
      teams: {
        T: {
          bank: 100,
          earned: 100,
          levels: { speed: 0, fire: 0, armor: 0, bullet: 0, shield: 0, mate: 0 },
          record: { classic: 3, random: 0, wide: 0 },
        },
      },
    }
    const now = structuredClone(base)
    now.teams.T = {
      ...now.teams.T!,
      bank: 20,
      earned: 120,
      levels: { ...now.teams.T!.levels, speed: 1 },
    }
    now.teams.T.record = { classic: 5, random: 0, wide: 0 }
    const d = diffState(base, now, 'id-123456')
    expect(d.teams.T).toMatchObject({ bank: -80, earned: 20, levels: { speed: 1 } })

    const server = structuredClone(base)
    server.teams.T!.bank = 30
    server.teams.T!.record.classic = 7
    const merged = applyDelta(server, d, 3)
    expect(merged.teams.T).toMatchObject({ bank: 0, earned: 120, record: { classic: 7 } })
    expect(merged.teams.T!.levels.speed).toBe(1)
  })

  it('obce klucze (np. __proto__) i złe nazwy są pomijane', () => {
    const raw = JSON.parse(
      '{"id":"abcdefgh-1","add":[{"id":"__proto__","name":"X","logo":"a"},{"id":"ok","name":"<b>","logo":"a"}],"stats":{"__proto__":{"xp":5}},"teams":{"__proto__":{"bank":5}}}',
    )
    const d = parseDelta(raw)!
    const out = applyDelta({ version: 1, roster: [], stats: {}, teams: {} }, d, 3)
    expect(out.roster).toEqual([])
    expect(({} as Record<string, unknown>).bank).toBeUndefined()
    expect(parseDelta({ id: 'krótki' })).toBeNull()
  })
})

describe('gra lokalna ↔ serwer rodzinny', () => {
  async function setup() {
    const server = await side()
    const local = await side()
    const host = createSyncHost({
      book: server.book,
      profiles: server.profiles,
      journal: memoryStore(),
    })
    let online = true
    /** odpowiedź ginie po drodze — serwer doliczył, gra lokalna o tym nie wie */
    let loseReply = false
    const transport: SyncTransport = async (delta) => {
      if (!online) throw new Error('brak sieci')
      const reply = await host.apply(JSON.parse(JSON.stringify(delta)))
      if (loseReply) {
        loseReply = false
        throw new Error('serwer nie odpowiada')
      }
      if (!reply.ok) throw new Error(reply.error)
      return reply.state
    }
    const store = memoryStore<SyncFile>()
    let backups = 0
    const client = createSyncClient({
      book: local.book,
      profiles: local.profiles,
      store,
      transport,
      busy: () => false,
      onChange: () => undefined,
      beforeFirstSync: async () => void (backups += 1),
    })
    await client.ready
    return {
      server,
      local,
      client,
      store,
      backups: () => backups,
      setOnline: (v: boolean) => (online = v),
      loseNextReply: () => (loseReply = true),
    }
  }

  it('pierwsza synchronizacja bierze stan serwera (lokalny trafia do kopii)', async () => {
    const t = await setup()
    t.server.play('odium', 3)
    t.local.play('odium', 50)
    expect(await t.client.syncNow()).toBe(true)
    expect(t.backups()).toBe(1)
    expect(killsOf(t.local, 'odium')).toBe(3)
    expect(t.local.profiles.xp.snapshot().bank).toBe(3 * reward)
  })

  it('gra bez sieci, potem synchronizacja: postęp z obu stron się sumuje', async () => {
    const t = await setup()
    await t.client.syncNow()
    t.setOnline(false)
    t.local.play('hit', 4)
    t.local.book.addPlayer('Ola')
    t.local.play('ola', 2)
    expect(await t.client.syncNow()).toBe(false)
    expect(t.client.status()).toMatchObject({ problem: 'brak sieci', waiting: true })

    t.server.play('hit', 1)
    t.local.play('hit', 1)
    t.setOnline(true)
    expect(await t.client.syncNow()).toBe(true)

    for (const s of [t.server, t.local]) {
      expect(killsOf(s, 'hit')).toBe(6)
      expect(killsOf(s, 'ola')).toBe(2)
      expect(s.profiles.xp.snapshot().earned).toBe(8 * reward)
    }
    expect(t.server.book.def('ola')?.name).toBe('Ola')
    expect(t.client.status()).toMatchObject({ problem: null, waiting: false })
  })

  it('zgubiona odpowiedź: ponowienie z tym samym id nie dolicza drugi raz', async () => {
    const t = await setup()
    await t.client.syncNow()
    t.local.play('odium', 5)
    t.loseNextReply()
    expect(await t.client.syncNow()).toBe(false)
    expect(killsOf(t.server, 'odium')).toBe(5)
    // w międzyczasie gra lokalna dalej liczy
    t.local.play('odium', 1)
    // stara paczka idzie jeszcze raz (bez doliczenia), a to, co doszło, w drugiej rundzie
    expect(await t.client.syncNow()).toBe(true)
    expect(killsOf(t.server, 'odium')).toBe(6)
    expect(killsOf(t.local, 'odium')).toBe(6)
  })

  it('usunięcie i zmiana nazwy z gry lokalnej docierają na serwer; stan zapisuje się', async () => {
    const t = await setup()
    await t.client.syncNow()
    t.local.book.renamePlayer('odium', 'Odium Wielki')
    t.local.book.removePlayer('hit')
    await t.client.syncNow()
    expect(exportState(t.server.book, t.server.profiles).roster).toEqual([
      { id: 'odium', name: 'Odium Wielki', logo: LOGO_IDS[0] },
    ])
    const saved = await t.store.load()
    expect(saved?.pending).toBeNull()
    expect(saved?.lastOk).not.toBeNull()
  })
})

describe('komunikaty ssh', () => {
  it('brak sieci, zły klucz, reszta', () => {
    expect(sshProblem('ssh: Could not resolve hostname srv42.mikr.us', 255)).toBe('brak sieci')
    expect(sshProblem('root@srv: Permission denied (publickey).', 255)).toBe(
      'serwer nie przyjął klucza SSH',
    )
    expect(sshProblem('', 1)).toBe('ssh zakończył się kodem 1')
  })
})
