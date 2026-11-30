// @vitest-environment node
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { createPartyServer, type PartyServer } from '../server/party'
import {
  LOGO_IDS,
  PlayerBook,
  playerIdFor,
  validPlayerName,
  type PlayerDef,
  type PlayersFile,
  type PlayersStore,
  type RosterStore,
} from '../server/players'
import type { PartyRoomState } from '../src/party/protocol'

const START: PlayerDef[] = [
  { id: 'odium', name: 'Odium', logo: LOGO_IDS[0]! },
  { id: 'hit', name: 'Hit', logo: LOGO_IDS[1]! },
]

function memoryStores(roster: PlayerDef[] | null = null, stats: PlayersFile | null = null) {
  const saved = { roster, stats }
  const rosterStore: RosterStore = {
    load: async () => saved.roster?.map((d) => ({ ...d })) ?? null,
    save: async (defs) => void (saved.roster = defs.map((d) => ({ ...d }))),
  }
  const statsStore: PlayersStore = {
    load: async () => saved.stats,
    save: async (data) => void (saved.stats = JSON.parse(JSON.stringify(data))),
  }
  return { saved, rosterStore, statsStore }
}

describe('nazwy i id graczy', () => {
  it('nazwa: litery (też polskie), cyfry, spacja, - i _; do 24 znaków', () => {
    expect(validPlayerName('  Łucja  Ż ')).toBe('Łucja Ż')
    expect(validPlayerName('Pro4sk4')).toBe('Pro4sk4')
    expect(validPlayerName('')).toBeNull()
    expect(validPlayerName('a'.repeat(25))).toBeNull()
    expect(validPlayerName('<b>')).toBeNull()
  })

  it('id jak w aktualizuj_serwer.ps1: bez ogonków, zajęte dostaje numer', () => {
    expect(playerIdFor('Łucja Żak', [])).toBe('lucja-zak')
    expect(playerIdFor('Hit', ['hit', 'hit-2'])).toBe('hit-3')
    expect(playerIdFor('!!!', [])).toBe('gracz')
  })
})

describe('lista graczy zmieniana z gry', () => {
  it('bez pliku listy: gracze z configu, zmiany tylko w pamięci', async () => {
    const book = new PlayerBook(START)
    await book.ready
    expect(book.defs.map((d) => d.id)).toEqual(['odium', 'hit'])
    expect(book.addPlayer('Nowy')?.id).toBe('nowy')
  })

  it('plik listy ma pierwszeństwo przed configiem', async () => {
    const { rosterStore } = memoryStores([{ id: 'ola', name: 'Ola', logo: LOGO_IDS[2]! }])
    const book = new PlayerBook(START, null, 0, rosterStore)
    await book.ready
    expect(book.defs.map((d) => d.id)).toEqual(['ola'])
    expect(book.has('odium')).toBe(false)
  })

  it('dodaj, zmień nazwę i logo, usuń — lista zapisuje się, statystyki zostają', async () => {
    const { saved, rosterStore, statsStore } = memoryStores(START.map((d) => ({ ...d })))
    const book = new PlayerBook(START, statsStore, 0, rosterStore)
    await book.ready

    const ola = book.addPlayer('Ola')!
    expect(ola.id).toBe('ola')
    // pierwsze wolne logo, nie to samo co u innych
    expect([LOGO_IDS[0], LOGO_IDS[1]]).not.toContain(ola.logo)
    expect(book.addPlayer('ola')).toBeNull()
    expect(book.renamePlayer('ola', 'Hit')).toBe(false)
    expect(book.renamePlayer('ola', 'Olka')).toBe(true)
    expect(book.setLogo('ola', LOGO_IDS[3]!)).toBe(true)

    book.record({ type: 'shot', playerId: 'hit' } as never)
    expect(book.removePlayer('hit')).toBe(true)
    expect(book.has('hit')).toBe(false)
    await book.flush()

    expect(saved.roster).toEqual([
      { id: 'odium', name: 'Odium', logo: LOGO_IDS[0] },
      { id: 'ola', name: 'Olka', logo: LOGO_IDS[3] },
    ])
    expect(saved.stats?.players.hit?.shots).toBe(1)

    // nowy „Hit” nie dostaje statystyk usuniętego
    const hit = book.addPlayer('Hit')!
    expect(hit.id).toBe('hit-2')
    expect(book.statsOf('hit-2')?.shots).toBe(0)
  })
})

type Msg = { t: string; room?: PartyRoomState }

function client(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/party`)
  let last: PartyRoomState | null = null
  ws.on('message', (d) => {
    const msg = JSON.parse(d.toString()) as Msg
    if (msg.t === 'room' && msg.room) last = msg.room
  })
  return {
    ws,
    opened: new Promise((resolve) => ws.on('open', resolve)),
    send: (msg: object) => ws.send(JSON.stringify(msg)),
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

describe('lista graczy przez serwer gry', () => {
  let server: Server
  let party: PartyServer

  afterEach(async () => {
    party.close()
    await new Promise((resolve) => server.close(resolve))
  })

  async function start(book: PlayerBook, editPlayers = true): Promise<number> {
    await book.ready
    party = createPartyServer({ players: book, editPlayers })
    server = createServer((_req, res) => res.writeHead(404).end())
    server.on('upgrade', (req, socket, head) => {
      if (!party.handleUpgrade(req, socket, head)) socket.destroy()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    return (server.address() as AddressInfo).port
  }

  it('ekran dodaje i usuwa; pad nie może; usunięty profil pada staje się gościem', async () => {
    const { rosterStore } = memoryStores(START.map((d) => ({ ...d })))
    const port = await start(new PlayerBook(START, null, 0, rosterStore))
    const tv = client(port)
    await tv.opened
    tv.send({ t: 'tv' })
    const lobby = await tv.room()
    expect(lobby.editPlayers).toBe(true)

    const pad = client(port)
    await pad.opened
    pad.send({ t: 'pad', code: lobby.code, device: 'telefon-1' })
    await tv.room((r) => r.pads[0] === true)
    pad.send({ t: 'player', id: 'hit' })
    await tv.room((r) => r.padPlayers?.[0] === 'hit')

    pad.send({ t: 'roster', op: { a: 'add', name: 'Z pada' } })
    tv.send({ t: 'roster', op: { a: 'add', name: 'Ola' } })
    const added = await tv.room((r) => r.players?.some((p) => p.id === 'ola') === true)
    expect(added.players?.some((p) => p.name === 'Z pada')).toBe(false)

    tv.send({ t: 'roster', op: { a: 'remove', id: 'hit' } })
    const removed = await tv.room((r) => r.players?.some((p) => p.id === 'hit') === false)
    expect(removed.padPlayers?.[0]).toBeNull()
    tv.ws.close()
    pad.ws.close()
  })

  it('serwer rodzinny (z kluczem) nie zmienia graczy z ekranu', async () => {
    const { rosterStore } = memoryStores(START.map((d) => ({ ...d })))
    const port = await start(new PlayerBook(START, null, 0, rosterStore), false)
    const tv = client(port)
    await tv.opened
    tv.send({ t: 'tv' })
    expect((await tv.room()).editPlayers).toBeUndefined()
    tv.send({ t: 'roster', op: { a: 'remove', id: 'hit' } })
    tv.send({ t: 'roster', op: { a: 'logo', id: 'hit', logo: LOGO_IDS[5] } })
    await new Promise((r) => setTimeout(r, 100))
    const room = await tv.room()
    expect(room.players?.map((p) => p.id)).toEqual(['odium', 'hit'])
    expect(room.players?.[1]?.logo).toBe(LOGO_IDS[1])
    tv.ws.close()
  })
})
