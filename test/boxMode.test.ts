// @vitest-environment node
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { createPartyServer, type PartyServer } from '../server/party'
import type { PartyRoomState } from '../src/party/protocol'

type Msg = { t: string; room?: PartyRoomState; [k: string]: unknown }

describe('tryb TV boxa', () => {
  let server: Server
  let party: PartyServer
  let port: number

  beforeEach(async () => {
    party = createPartyServer({ box: true })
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

  it('bez losowej szerokiej planszy, drużyna na sztywno, lobby wie o trybie boxa', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/party`)
    let last: PartyRoomState | null = null
    ws.on('message', (d) => {
      const msg = JSON.parse(d.toString()) as Msg
      if (msg.t === 'room' && msg.room) last = msg.room
    })
    await new Promise((resolve) => ws.on('open', resolve))
    const send = (msg: object) => ws.send(JSON.stringify(msg))
    const room = async (pred: (r: PartyRoomState) => boolean) => {
      const end = Date.now() + 3000
      while (Date.now() < end) {
        if (last != null && pred(last)) return last
        await new Promise((r) => setTimeout(r, 10))
      }
      throw new Error('timeout')
    }
    send({ t: 'tv' })
    const start = await room(() => true)
    expect(start.box).toBe(true)
    const team = start.profile?.name

    // w tył od planszy 1: losowa, potem od razu ostatnia — bez szerokiej (-2)
    const seen = new Set<number>()
    let index = start.stageIndex
    for (let i = 0; i < start.stageCount + 2; i++) {
      send({ t: 'stage', delta: -1 })
      const prev = index
      index = (await room((r) => r.stageIndex !== prev)).stageIndex
      seen.add(index)
    }
    expect(seen.has(-2)).toBe(false)
    expect(seen.has(-1)).toBe(true)

    send({ t: 'profile', delta: 1 })
    send({ t: 'stage', delta: 1 })
    const after = await room((r) => r.stageIndex !== index)
    expect(after.profile?.name).toBe(team)
    ws.close()
  })
})
