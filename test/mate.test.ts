// @vitest-environment node
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { createPartyServer, MATE_ID, type PartyServer } from '../server/party'
import { Profiles } from '../server/profiles'
import { pilotSkill } from '../src/engine/ai/pilot-skill'
import type { GameEvent } from '../src/engine/events'
import type { PartyRoomState } from '../src/party/protocol'

type Msg = { t: string; room?: PartyRoomState; [k: string]: unknown }

function client(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/party`)
  let last: PartyRoomState | null = null
  let frames = 0
  ws.on('message', (d) => {
    const msg = JSON.parse(d.toString()) as Msg
    if (msg.t === 'room' && msg.room) last = msg.room
    if (msg.t === 'f') frames += 1
  })
  return {
    ws,
    opened: new Promise((resolve) => ws.on('open', resolve)),
    send: (msg: object) => ws.send(JSON.stringify(msg)),
    frames: () => frames,
    async room(pred: (r: PartyRoomState) => boolean = () => true) {
      const end = Date.now() + 3000
      while (Date.now() < end) {
        if (last != null && pred(last)) return last
        await new Promise((r) => setTimeout(r, 10))
      }
      throw new Error('timeout')
    },
  }
}

describe('towarzysz NPC', () => {
  let server: Server
  let party: PartyServer
  let port: number
  let events: GameEvent[]
  let profiles: Profiles

  beforeEach(async () => {
    events = []
    profiles = new Profiles(['TankMonsters'])
    await profiles.ready
    profiles.xp.configure({ ...profiles.xp.snapshot().config, enabled: true })
    party = createPartyServer({ box: true, profiles, onGameEvent: (e) => events.push(e) })
    server = createServer((_req, res) => res.writeHead(404).end())
    server.on('upgrade', (req, socket, head) => {
      if (!party.handleUpgrade(req, socket, head)) socket.destroy()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as AddressInfo).port
  })

  afterEach(async () => {
    party.close()
    await new Promise((resolve) => server.close(resolve))
  })

  it('poziom 0–5 z ekranu; bez graczy i bez towarzysza gra nie startuje', async () => {
    const tv = client(port)
    await tv.opened
    tv.send({ t: 'tv' })
    const start = await tv.room()
    expect(start.mate).toBe(0)
    expect(start.mateSlot).toBeNull()

    tv.send({ t: 'start' })
    tv.send({ t: 'mate', delta: -1 })
    tv.send({ t: 'mate', delta: 1 })
    const on = await tv.room((r) => r.mate === 1)
    expect(on.playing).toBe(false)
    expect(on.mateSlot).toBe(0)

    for (let i = 0; i < 6; i += 1) tv.send({ t: 'mate', delta: 1 })
    expect((await tv.room((r) => r.mate === 5)).mate).toBe(5)
    tv.ws.close()
  })

  it('symulator: sam towarzysz gra, poziom zmienia się w trakcie, nic się nie zapisuje', async () => {
    const tv = client(port)
    await tv.opened
    tv.send({ t: 'tv' })
    await tv.room()
    tv.send({ t: 'mate', delta: 1 })
    tv.send({ t: 'mate', delta: 1 })
    await tv.room((r) => r.mate === 2)
    tv.send({ t: 'start' })
    const sim = await tv.room((r) => r.playing)
    expect(sim.sim).toBe(true)
    expect(sim.mateSlot).toBe(0)
    expect(sim.playerOfSlot.every((p) => p == null)).toBe(true)

    // w trakcie gry: poziom w górę działa od razu, wyłączyć się nie da
    tv.send({ t: 'mate', delta: 1 })
    await tv.room((r) => r.mate === 3)
    for (let i = 0; i < 5; i += 1) tv.send({ t: 'mate', delta: -1 })
    expect((await tv.room((r) => r.mate === 1)).playing).toBe(true)

    const before = tv.frames()
    await new Promise((r) => setTimeout(r, 300))
    expect(tv.frames()).toBeGreaterThan(before)
    // symulator nie zgłasza zdarzeń gry (XP, statystyki, dziennik)
    expect(events).toEqual([])

    tv.send({ t: 'quit' })
    expect((await tv.room((r) => !r.playing)).sim).toBeUndefined()
    tv.ws.close()
  })

  it('z graczem: towarzysz bierze wolne miejsce, a gra nie jest symulatorem', async () => {
    const tv = client(port)
    await tv.opened
    tv.send({ t: 'tv' })
    const code = (await tv.room()).code
    const pad = client(port)
    await pad.opened
    pad.send({ t: 'pad', code, device: 'telefon-1' })
    await tv.room((r) => r.pads[0] === true)

    // niekupiony: z graczem nie da się go włączyć
    pad.send({ t: 'mate', delta: 1 })
    await new Promise((r) => setTimeout(r, 100))
    expect(await tv.room()).toMatchObject({ mate: 0, mateMax: 0 })

    // kupiony za XP pierwszy poziom: pierwszy gracz też może włączyć towarzysza
    profiles.xp.restore({ bank: 100_000 })
    tv.send({ t: 'xp-buy', trait: 'mate' })
    await tv.room((r) => r.mateMax === 1)
    pad.send({ t: 'mate', delta: 1 })
    pad.send({ t: 'mate', delta: 1 })
    const lobby = await tv.room((r) => r.mate === 1)
    expect(lobby.mateMax).toBe(1)
    expect(lobby.mateSlot).toBe(1)

    pad.send({ t: 'start' })
    const game = await tv.room((r) => r.playing)
    expect(game.sim).toBeUndefined()
    expect(game.playerOfSlot[0]).toBe(0)
    expect(game.mateSlot).toBe(1)
    // plansza ładuje się dopiero za kurtyną
    const end = Date.now() + 4000
    while (Date.now() < end && !events.some((e) => e.type === 'stage_started')) {
      await new Promise((r) => setTimeout(r, 20))
    }
    const started = events.find((e) => e.type === 'stage_started')
    expect(started?.type === 'stage_started' && started.playerIds).toEqual(['telefon-1', MATE_ID])
    tv.ws.close()
    pad.ws.close()
  })
})

describe('towarzysz kupowany za XP', () => {
  it('poziom ustawiony w symulatorze przycina się do kupionego, gdy dołączy gracz', async () => {
    const profiles = new Profiles(['TankMonsters'])
    await profiles.ready
    profiles.xp.configure({ ...profiles.xp.snapshot().config, enabled: true })
    profiles.xp.restore({ bank: 100_000 })
    expect(profiles.xp.buy('mate')).toBe(true)
    expect(profiles.xp.buy('mate')).toBe(true)
    const party = createPartyServer({ box: true, profiles })
    const server = createServer((_req, res) => res.writeHead(404).end())
    server.on('upgrade', (req, socket, head) => {
      if (!party.handleUpgrade(req, socket, head)) socket.destroy()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    try {
      const tv = client(port)
      await tv.opened
      tv.send({ t: 'tv' })
      const { code } = await tv.room()
      for (let i = 0; i < 4; i += 1) tv.send({ t: 'mate', delta: 1 })
      expect((await tv.room((r) => r.mate === 4)).mateMax).toBe(5)
      const pad = client(port)
      await pad.opened
      pad.send({ t: 'pad', code, device: 'telefon-1' })
      expect(await tv.room((r) => r.pads[0] === true)).toMatchObject({ mate: 2, mateMax: 2 })
      tv.ws.close()
      pad.ws.close()
    } finally {
      party.close()
      await new Promise((resolve) => server.close(resolve))
    }
  })
})

describe('poziomy pilota', () => {
  it('każdy kolejny poziom umie co najmniej tyle, co poprzedni, i reaguje nie wolniej', () => {
    const abilities = [
      'counter',
      'watchBullets',
      'evade',
      'exposure',
      'powerUps',
      'guardEagle',
      'lead',
    ] as const
    for (let level = 2; level <= 5; level += 1) {
      const prev = pilotSkill(level - 1)
      const next = pilotSkill(level)
      expect(next.replanMs).toBeLessThanOrEqual(prev.replanMs)
      expect(next.aimDelayMs).toBeLessThanOrEqual(prev.aimDelayMs)
      for (const a of abilities) expect(Number(next[a])).toBeGreaterThanOrEqual(Number(prev[a]))
    }
  })

  it('poziom spoza zakresu przycina się, a brak poziomu to pilot z oryginału', () => {
    expect(pilotSkill(0)).toBe(pilotSkill(1))
    expect(pilotSkill(9)).toBe(pilotSkill(5))
    expect(pilotSkill()).toBe(pilotSkill(4))
    expect(pilotSkill(4)).toMatchObject({ replanMs: 300, aimDelayMs: 0, lead: false })
  })
})
