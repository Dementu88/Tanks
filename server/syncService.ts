import { spawn } from 'node:child_process'
import { randomUUID, timingSafeEqual, createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { GAMEPLAY } from '../src/engine/gameplayConfig'
import type { SyncStatus } from '../src/party/protocol'
import type { PlayerBook } from './players'
import type { Profiles } from './profiles'
import {
  applyDelta,
  deltaIsEmpty,
  diffState,
  emptyDelta,
  parseDelta,
  type SyncDelta,
  type SyncState,
} from './sync'

/**
 * Synchronizacja w praktyce: serwer rodzinny dolicza przysłane różnice (SyncHost), gra lokalna
 * pamięta stan z ostatniej udanej synchronizacji i wysyła różnicę przez SSH (SyncClient).
 * Zasady scalania: server/sync.ts.
 */

export function exportState(book: PlayerBook, profiles: Profiles): SyncState {
  const { roster, stats } = book.exportSync()
  return { version: 1, roster, stats, teams: profiles.exportSync() }
}

function importState(book: PlayerBook, profiles: Profiles, state: SyncState): void {
  book.importSync(state)
  profiles.importSync(state.teams)
}

/** zapis atomowy JSON (najpierw .tmp) */
export interface JsonStore<T> {
  load(): Promise<T | null>
  save(data: T): Promise<void>
}

export function jsonFileStore<T>(path: string): JsonStore<T> {
  return {
    async load() {
      try {
        return JSON.parse(await readFile(path, 'utf8')) as T
      } catch {
        return null
      }
    },
    async save(data) {
      await mkdir(dirname(path), { recursive: true })
      const tmp = `${path}.tmp`
      await writeFile(tmp, JSON.stringify(data))
      await rename(tmp, path)
    },
  }
}

export const memoryStore = <T>(initial: T | null = null): JsonStore<T> => {
  let data = initial
  return {
    load: async () => (data == null ? null : structuredClone(data)),
    save: async (next) => void (data = structuredClone(next)),
  }
}

export type SyncReply = { ok: true; state: SyncState } | { ok: false; error: string }

// ---------- serwer rodzinny ----------

interface Journal {
  /** id już doliczonych różnic (ostatnie) — ponowienie po zerwanym połączeniu nie liczy drugi raz */
  applied: string[]
}
const JOURNAL_SIZE = 500

export function createSyncHost({
  book,
  profiles,
  journal,
  onApplied,
}: {
  book: PlayerBook
  profiles: Profiles
  journal: JsonStore<Journal>
  onApplied?: () => void
}) {
  let applied: string[] | null = null
  let queue: Promise<unknown> = Promise.resolve()

  const apply = async (raw: unknown): Promise<SyncReply> => {
    const delta = parseDelta(raw)
    if (delta == null) return { ok: false, error: 'zła paczka synchronizacji' }
    applied ??= (await journal.load())?.applied ?? []
    if (!applied.includes(delta.id)) {
      // export → scalenie → import w jednym kroku: zdarzenia gry nie wejdą pomiędzy
      const merged = applyDelta(exportState(book, profiles), delta, GAMEPLAY.xpMaxLevel)
      importState(book, profiles, merged)
      applied = [...applied, delta.id].slice(-JOURNAL_SIZE)
      await journal.save({ applied })
      await Promise.all([book.flush(), profiles.flush()])
      onApplied?.()
    }
    return { ok: true, state: exportState(book, profiles) }
  }

  return {
    /** po kolei: dwie synchronizacje naraz nie przeplatają się */
    apply(raw: unknown): Promise<SyncReply> {
      const run = queue.then(() => apply(raw))
      queue = run.catch(() => undefined)
      return run
    },
  }
}

export type SyncHost = ReturnType<typeof createSyncHost>

const digest = (text: string) => createHash('sha256').update(text).digest()

/** ten sam token (porównanie w stałym czasie) */
export function tokenMatches(expected: string, given: unknown): boolean {
  return typeof given === 'string' && timingSafeEqual(digest(expected), digest(given))
}

// ---------- gra lokalna ----------

export interface SyncFile {
  version: 1
  /** stan serwera po ostatniej udanej synchronizacji; null = jeszcze nigdy */
  base: SyncState | null
  /** wysłana różnica bez potwierdzenia — wysyłamy ją ponownie, z tym samym id */
  pending: { delta: SyncDelta; snapshot: SyncState } | null
  lastOk: string | null
}

export type SyncTransport = (delta: SyncDelta) => Promise<SyncState>

export function createSyncClient({
  book,
  profiles,
  store,
  transport,
  busy,
  onChange,
  beforeFirstSync,
}: {
  book: PlayerBook
  profiles: Profiles
  store: JsonStore<SyncFile>
  transport: SyncTransport
  /** trwa gra — wtedy nie zaczynamy (podmiana postępu w trakcie gry myli wyniki na ekranie) */
  busy: () => boolean
  /** stan synchronizacji albo dane się zmieniły */
  onChange: () => void
  /** pierwsza synchronizacja zastępuje lokalny postęp stanem serwera — np. kopia plików */
  beforeFirstSync?: () => Promise<void>
}) {
  let file: SyncFile | null = null
  let running = false
  let problem: string | null = null
  let timer: ReturnType<typeof setInterval> | null = null

  const load = async (): Promise<SyncFile> => {
    if (file != null) return file
    const saved = await store.load()
    file = saved?.version === 1 ? saved : { version: 1, base: null, pending: null, lastOk: null }
    return file
  }

  /** jest postęp, którego serwer jeszcze nie ma (kilkunastu graczy — liczy się na bieżąco) */
  const waiting = (): boolean => {
    if (file == null) return false
    const now = exportState(book, profiles)
    if (file.pending != null)
      return (
        !deltaIsEmpty(file.pending.delta) ||
        !deltaIsEmpty(diffState(file.pending.snapshot, now, 'x'))
      )
    return file.base != null && !deltaIsEmpty(diffState(file.base, now, 'x'))
  }

  const syncNow = async (): Promise<boolean> => {
    if (running || busy()) return false
    running = true
    onChange()
    try {
      const state = await load()
      // ponowiona stara paczka nie ma tego, co doszło później — wtedy od razu druga runda
      for (let round = 0; round < 3; round += 1) {
        if (state.pending == null) {
          const snapshot = exportState(book, profiles)
          const id = randomUUID()
          // pierwszy raz nic nie wysyłamy: bierzemy stan serwera (lokalny trafia do kopii)
          const delta = state.base == null ? emptyDelta(id) : diffState(state.base, snapshot, id)
          if (round > 0 && deltaIsEmpty(delta)) break
          state.pending = { delta, snapshot }
          await store.save(state)
        }
        const pending = state.pending
        const merged = await transport(pending.delta)
        if (state.base == null) await beforeFirstSync?.()
        // co doszło lokalnie w trakcie wysyłania, dokładamy do stanu z serwera
        const during = diffState(pending.snapshot, exportState(book, profiles), 'lokalnie')
        importState(book, profiles, applyDelta(merged, during, GAMEPLAY.xpMaxLevel))
        state.base = merged
        state.pending = null
        state.lastOk = new Date().toISOString()
        await store.save(state)
        if (deltaIsEmpty(during)) break
      }
      await Promise.all([book.flush(), profiles.flush()])
      problem = null
      return true
    } catch (err) {
      problem = err instanceof Error ? err.message : String(err)
      return false
    } finally {
      running = false
      onChange()
    }
  }

  return {
    ready: load(),
    syncNow,
    status(): SyncStatus {
      return {
        running,
        lastOk: file?.lastOk ?? null,
        waiting: waiting(),
        problem,
      }
    },
    /** próby co `everyMs` (bez sieci po prostu się nie udają; następna za chwilę) */
    start(everyMs: number, firstAfterMs = 3000) {
      setTimeout(() => void syncNow(), firstAfterMs)
      timer = setInterval(() => void syncNow(), everyMs)
    },
    stop() {
      if (timer != null) clearInterval(timer)
      timer = null
    },
  }
}

export type SyncClient = ReturnType<typeof createSyncClient>

/** kopia danych gry przed pierwszą synchronizacją (data/kopie/<czas>-przed-synchronizacja) */
export async function backupDataFiles(dataDir: string, files: string[]): Promise<void> {
  const d = new Date()
  const two = (n: number) => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}_${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}`
  const dir = join(dataDir, 'kopie', `${stamp}-przed-synchronizacja`)
  await mkdir(dir, { recursive: true })
  for (const name of files) {
    try {
      await writeFile(join(dir, name), await readFile(join(dataDir, name)))
    } catch {
      // pliku jeszcze nie było
    }
  }
}

/**
 * Wysyłka przez SSH: ten sam klucz co aktualizuj_serwer.bat, a na serwerze komenda
 * battle-city-sync przekazuje paczkę do działającej gry. `target` = „user@host:port”.
 */
export function sshTransport(target: string, timeoutMs = 45000): SyncTransport {
  const match = /^([^@\s]+@[^:\s]+)(?::(\d+))?$/.exec(target.trim())
  if (match == null) throw new Error(`PARTY_SYNC_SSH: zły adres „${target}” (user@host:port)`)
  const [, host, port] = match
  const winSsh =
    process.platform === 'win32'
      ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe')
      : null
  const exe = winSsh != null && existsSync(winSsh) ? winSsh : 'ssh'
  const args = [
    ...(port != null ? ['-p', port] : []),
    '-o',
    'BatchMode=yes',
    '-o',
    'ConnectTimeout=10',
    '-o',
    'ServerAliveInterval=5',
    host!,
    'battle-city-sync',
  ]
  return (delta) =>
    new Promise((resolve, reject) => {
      const child = spawn(exe, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
      const out: Buffer[] = []
      let size = 0
      let err = ''
      const timer = setTimeout(() => {
        child.kill()
        reject(new Error('serwer nie odpowiada'))
      }, timeoutMs)
      child.stdout.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size <= 8_000_000) out.push(chunk)
      })
      child.stderr.on('data', (chunk: Buffer) => (err = (err + chunk.toString()).slice(-2000)))
      child.on('error', (e) => {
        clearTimeout(timer)
        reject(new Error(`nie da się uruchomić ssh: ${e.message}`))
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        if (code !== 0) return reject(new Error(sshProblem(err, code)))
        try {
          const reply = JSON.parse(Buffer.concat(out).toString('utf8')) as SyncReply
          if (reply.ok) resolve(reply.state)
          else reject(new Error(`serwer: ${reply.error}`))
        } catch {
          reject(new Error('serwer odpowiedział czymś, czego gra nie rozumie'))
        }
      })
      child.stdin.on('error', () => undefined)
      child.stdin.end(JSON.stringify(delta))
    })
}

export function sshProblem(stderr: string, code: number | null): string {
  if (
    /could not resolve|name or service not known|no such host|network is unreachable|timed out|no route/i.test(
      stderr,
    )
  )
    return 'brak sieci'
  if (/permission denied|host key verification failed/i.test(stderr))
    return 'serwer nie przyjął klucza SSH'
  if (/connection refused/i.test(stderr)) return 'serwer nie przyjmuje połączeń'
  const last = stderr.trim().split(/\r?\n/).pop()?.slice(0, 120)
  return last ? `ssh: ${last}` : `ssh zakończył się kodem ${code}`
}

/**
 * Wysyłka prosto na punkt synchronizacji (http://127.0.0.1:8092/sync) — do sprawdzania na
 * jednym komputerze dwóch serwerów naraz; w domu idzie przez SSH.
 */
export function httpTransport(url: string, token: string, timeoutMs = 45000): SyncTransport {
  return async (delta) => {
    let res: Response
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-sync-token': token },
        body: JSON.stringify(delta),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch {
      throw new Error('brak sieci')
    }
    const reply = (await res.json().catch(() => null)) as SyncReply | null
    if (reply == null) throw new Error('serwer odpowiedział czymś, czego gra nie rozumie')
    if (!reply.ok) throw new Error(`serwer: ${reply.error}`)
    return reply.state
  }
}
