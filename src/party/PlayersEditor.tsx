import { useState } from 'react'
import { sendParty } from './client'
import { LOGOS, ProfileLogo } from './PlayerProfile'
import type { PartyRoomState, RosterOp } from './protocol'
import { rankProgress } from './ranks'
import { menuHint, useMenuInput, useMenuList } from './useMenu'

/**
 * Gracze gry lokalnej (Ustawienia → Gracze): lista, dodawanie, nazwa, logo, usuwanie.
 * Każdy widok to osobne menu na wierzchu stosu, więc pad, klawiatura i pilot działają wszędzie
 * tak samo. Serwer i tak sprawdza wszystko jeszcze raz (server/players.ts).
 */

type Player = NonNullable<PartyRoomState['players']>[number]

type View =
  | { k: 'list' }
  | { k: 'player'; id: string }
  | { k: 'name'; id: string | null }
  | { k: 'remove'; id: string }

const roster = (op: RosterOp) => sendParty({ t: 'roster', op })

/** jak validPlayerName na serwerze — tu tylko po to, żeby od razu powiedzieć, co jest źle */
const NAME_PATTERN = /^[\p{L}\p{N} _-]{1,24}$/u
export const NAME_MAX = 24

export function nameProblem(name: string, players: readonly Player[], self: string | null) {
  const clean = name.trim().replace(/\s+/g, ' ')
  if (clean === '') return 'Wpisz nazwę'
  if (!NAME_PATTERN.test(clean)) return 'Tylko litery, cyfry, spacja, - i _'
  const lower = clean.toLocaleLowerCase('pl')
  if (players.some((p) => p.id !== self && p.name.toLocaleLowerCase('pl') === lower))
    return 'Taki gracz już jest'
  return null
}

function nextLogo(current: string, delta: -1 | 1): string {
  const i = Math.max(
    0,
    LOGOS.findIndex((l) => l.id === current),
  )
  return LOGOS[(i + delta + LOGOS.length) % LOGOS.length]!.id
}

export default function PlayersEditor({
  room,
  onBack,
}: {
  room: PartyRoomState
  onBack: () => void
}) {
  const players = room.players ?? []
  const [view, setView] = useState<View>({ k: 'list' })
  const toList = () => setView({ k: 'list' })
  const player = view.k === 'list' ? null : players.find((p) => p.id === view.id)

  if (view.k === 'name') {
    return (
      <NameEditor
        title={player == null ? 'NOWY GRACZ' : 'NAZWA GRACZA'}
        initial={player?.name ?? ''}
        problem={(name) => nameProblem(name, players, player?.id ?? null)}
        onDone={(name) => {
          if (player == null) roster({ a: 'add', name })
          else roster({ a: 'rename', id: player.id, name })
          setView(player == null ? { k: 'list' } : { k: 'player', id: player.id })
        }}
        onBack={() => setView(player == null ? { k: 'list' } : { k: 'player', id: player.id })}
      />
    )
  }
  // gracz zniknął (usunięty) — wracamy do listy
  if (view.k !== 'list' && player == null) {
    return <PlayerList players={players} onOpen={setView} onBack={onBack} />
  }
  if (view.k === 'player' && player != null) {
    return <PlayerMenu player={player} onOpen={setView} onBack={toList} />
  }
  if (view.k === 'remove' && player != null) {
    return (
      <RemoveMenu
        player={player}
        onBack={() => setView({ k: 'player', id: player.id })}
        onRemove={() => {
          roster({ a: 'remove', id: player.id })
          toList()
        }}
      />
    )
  }
  return <PlayerList players={players} onOpen={setView} onBack={onBack} />
}

function PlayerList({
  players,
  onOpen,
  onBack,
}: {
  players: readonly Player[]
  onOpen: (view: View) => void
  onBack: () => void
}) {
  const items = [
    ...players.map((p) => ({
      run: () => onOpen({ k: 'player', id: p.id }),
      step: (delta: -1 | 1) => roster({ a: 'logo', id: p.id, logo: nextLogo(p.logo, delta) }),
    })),
    { run: () => onOpen({ k: 'name', id: null }) },
  ]
  const [index, setIndex] = useMenuList(items, { onBack })
  return (
    <div className="tv-pause tv-gracze" role="dialog" aria-label="Gracze">
      <p className="tv-pause-title">GRACZE</p>
      <div className="tv-pause-buttons">
        {players.map((p, i) => (
          <button
            key={p.id}
            type="button"
            className={`tv-toggle tv-gracz${i === index ? ' on' : ''}`}
            onMouseEnter={() => setIndex(i)}
            onClick={(e) => {
              items[i]!.run()
              e.currentTarget.blur()
            }}
          >
            <span className="tv-gracz-logo">{i === index ? '‹' : ''}</span>
            <ProfileLogo id={p.logo} size={36} />
            <span className="tv-gracz-logo">{i === index ? '›' : ''}</span>
            <span className="tv-gracz-nazwa">{p.name}</span>
            <small>{rankProgress(p.xp).rank.nazwa}</small>
          </button>
        ))}
        <button
          type="button"
          className={`tv-toggle${index === players.length ? ' on' : ''}`}
          onMouseEnter={() => setIndex(players.length)}
          onClick={(e) => {
            onOpen({ k: 'name', id: null })
            e.currentTarget.blur()
          }}
        >
          + Dodaj gracza
        </button>
      </div>
      <p className="tv-pause-keys">
        {menuHint({ values: true })}
        <br />← → logo · wybierz gracza: nazwa i usuwanie
      </p>
    </div>
  )
}

function PlayerMenu({
  player,
  onOpen,
  onBack,
}: {
  player: Player
  onOpen: (view: View) => void
  onBack: () => void
}) {
  const options = [
    { label: `Nazwa: ${player.name}`, run: () => onOpen({ k: 'name', id: player.id }) },
    {
      label: 'Logo',
      step: (delta: -1 | 1) =>
        roster({ a: 'logo', id: player.id, logo: nextLogo(player.logo, delta) }),
    },
    { label: 'Usuń gracza', run: () => onOpen({ k: 'remove', id: player.id }) },
    { label: 'Wróć', run: onBack },
  ]
  const [index, setIndex] = useMenuList(options, { onBack })
  return (
    <div className="tv-pause" role="dialog" aria-label={player.name}>
      <ProfileLogo id={player.logo} size={72} />
      <p className="tv-pause-title">{player.name.toUpperCase()}</p>
      <div className="tv-pause-buttons">
        {options.map((o, i) => (
          <button
            key={o.label}
            type="button"
            className={`tv-toggle${i === index ? ' on' : ''}`}
            onMouseEnter={() => setIndex(i)}
            onClick={(e) => {
              if (o.run != null) o.run()
              else o.step?.(1)
              e.currentTarget.blur()
            }}
          >
            {o.step != null ? `‹ ${o.label} ›` : i === index ? `> ${o.label} <` : o.label}
          </button>
        ))}
      </div>
      <p className="tv-pause-keys">{menuHint({ values: true })}</p>
    </div>
  )
}

function RemoveMenu({
  player,
  onBack,
  onRemove,
}: {
  player: Player
  onBack: () => void
  onRemove: () => void
}) {
  // „Nie” na start: przypadkowe A nie usuwa gracza
  const options = [
    { label: 'Nie', run: onBack },
    { label: 'Tak, usuń', run: onRemove },
  ]
  const [index, setIndex] = useMenuList(options, { onBack })
  return (
    <div className="tv-pause" role="dialog" aria-label="Usuń gracza">
      <p className="tv-pause-title">USUNĄĆ?</p>
      <p className="tv-pause-bank">{player.name}</p>
      <p className="tv-pause-keys">
        Gracz zniknie z listy. Jego statystyki zostają w pliku, ale nowy gracz o tej samej nazwie
        zacznie od zera.
      </p>
      <div className="tv-pause-buttons">
        {options.map((o, i) => (
          <button
            key={o.label}
            type="button"
            className={`tv-toggle${i === index ? ' on' : ''}`}
            onMouseEnter={() => setIndex(i)}
            onClick={(e) => {
              o.run()
              e.currentTarget.blur()
            }}
          >
            {i === index ? `> ${o.label} <` : o.label}
          </button>
        ))}
      </div>
    </div>
  )
}

const LETTERS = [...'AĄBCĆDEĘFGHIJKLŁMNŃOÓPQRSŚTUVWXYZŹŻ0123456789-_']
const SPECIAL: readonly string[] = ['␣', 'Aa', '⌫', 'OK']
export const NAME_KEYS: readonly string[] = [...LETTERS, ...SPECIAL]
export const NAME_COLUMNS = 13

/** ruch kursora po siatce liter: góra / dół w tej samej kolumnie, lewo / prawo w wierszu */
export function moveOnGrid(index: number, action: 'up' | 'down' | 'left' | 'right'): number {
  const count = NAME_KEYS.length
  const rows = Math.ceil(count / NAME_COLUMNS)
  const row = Math.floor(index / NAME_COLUMNS)
  const col = index % NAME_COLUMNS
  const inRow = Math.min(NAME_COLUMNS, count - row * NAME_COLUMNS)
  switch (action) {
    case 'left':
      return row * NAME_COLUMNS + ((col - 1 + inRow) % inRow)
    case 'right':
      return row * NAME_COLUMNS + ((col + 1) % inRow)
    case 'up':
    case 'down': {
      let r = row
      // krótszy ostatni wiersz: kolumny, których w nim nie ma, przeskakują
      for (let n = 0; n < rows; n += 1) {
        r = (r + (action === 'up' ? -1 : 1) + rows) % rows
        if (r * NAME_COLUMNS + col < count) return r * NAME_COLUMNS + col
      }
      return index
    }
  }
}

/**
 * Nazwa z padem: siatka liter (krzyżak + A), z klawiatury: zwykłe pisanie w polu.
 * Pierwsza litera wielka, dalej małe — jak w telefonie; Aa przełącza.
 */
function NameEditor({
  title,
  initial,
  problem,
  onDone,
  onBack,
}: {
  title: string
  initial: string
  problem: (name: string) => string | null
  onDone: (name: string) => void
  onBack: () => void
}) {
  const [text, setText] = useState(initial)
  const [cursor, setCursor] = useState(0)
  const [upper, setUpper] = useState(initial === '')
  const [tried, setTried] = useState(false)
  const error = problem(text)

  const submit = () => {
    setTried(true)
    if (error == null) onDone(text.trim().replace(/\s+/g, ' '))
  }
  const type = (char: string) => {
    if (text.length >= NAME_MAX) return
    setText(text + char)
    setUpper(false)
  }
  const press = (key: string) => {
    if (key === 'OK') submit()
    else if (key === '⌫') setText(text.slice(0, -1))
    else if (key === 'Aa') setUpper(!upper)
    else if (key === '␣') type(' ')
    else type(upper ? key : key.toLocaleLowerCase('pl'))
  }
  useMenuInput((action) => {
    if (action === 'back') onBack()
    else if (action === 'accept') press(NAME_KEYS[cursor]!)
    else setCursor(moveOnGrid(cursor, action))
  })

  return (
    <div className="tv-pause tv-nazwa" role="dialog" aria-label={title}>
      <p className="tv-pause-title">{title}</p>
      <input
        className="tv-nazwa-pole"
        value={text}
        maxLength={NAME_MAX}
        autoFocus
        spellCheck={false}
        aria-label="Nazwa gracza"
        onChange={(e) => {
          setText(e.target.value)
          setUpper(e.target.value === '')
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') submit()
          else if (e.key === 'Escape') onBack()
          else return
          e.preventDefault()
          e.stopPropagation()
        }}
      />
      <p className="tv-nazwa-blad">{tried || text !== '' ? (error ?? ' ') : ' '}</p>
      <div className="tv-litery" style={{ gridTemplateColumns: `repeat(${NAME_COLUMNS}, auto)` }}>
        {NAME_KEYS.map((key, i) => (
          <button
            key={key}
            type="button"
            tabIndex={-1}
            className={`tv-litera${i === cursor ? ' on' : ''}${SPECIAL.includes(key) ? ' tv-litera-x' : ''}`}
            onMouseEnter={() => setCursor(i)}
            // pole tekstowe zostaje w fokusie: klawiatura dalej pisze
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => press(key)}
          >
            {SPECIAL.includes(key) || upper ? key : key.toLocaleLowerCase('pl')}
          </button>
        ))}
      </div>
      <p className="tv-pause-keys">
        Pad: krzyżak + A — litera · OK — zapisz · B — wróć
        <br />
        Klawiatura: pisz · Enter — zapisz · Esc — wróć
      </p>
    </div>
  )
}
