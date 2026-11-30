import type { Direction } from '../engine/types'
import { encodeInput } from '../lan/input'
import { INPUT_TURN_ONLY } from './protocol'

/**
 * Fizyczne sterowanie (klawiatura, pad PlayStation/Xbox przez Gamepad API) — wspólne dla
 * pada na telefonie, strony testowej i graczy podpiętych bezpośrednio do TV / PC.
 */

export interface PadInput {
  direction: Direction | null
  /** małe wychylenie: czołg tylko się obraca */
  turnOnly: boolean
  fire: boolean
}

/** start: w lobby START, w grze pauza / wznowienie */
export type PadCommand =
  | 'start'
  | 'pause'
  | 'stage-prev'
  | 'stage-next'
  | 'difficulty-down'
  | 'difficulty-up'

export const IDLE_INPUT: PadInput = { direction: null, turnOnly: false, fire: false }

export function sameInput(a: PadInput, b: PadInput): boolean {
  return a.direction === b.direction && a.turnOnly === b.turnOnly && a.fire === b.fire
}

/** bity wiadomości 'in' (jak lan/input encodeInput + INPUT_TURN_ONLY) */
export function encodePadInput(input: PadInput): number {
  return (
    encodeInput({ direction: input.direction, fireHeld: input.fire, firePressed: false }) |
    (input.turnOnly ? INPUT_TURN_ONLY : 0)
  )
}

// ---------- klawiatura ----------

const KEY_DIRECTIONS: Record<string, Direction> = {
  ArrowUp: 'up',
  KeyW: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
}
const FIRE_KEYS = new Set(['Space', 'KeyJ', 'KeyK'])
const KEY_COMMANDS: Record<string, PadCommand> = {
  Enter: 'start',
  // Enter z klawiatury numerycznej to dla przeglądarki osobny klawisz
  NumpadEnter: 'start',
  KeyP: 'pause',
  Escape: 'pause',
  KeyQ: 'stage-prev',
  KeyE: 'stage-next',
  KeyZ: 'difficulty-down',
  KeyX: 'difficulty-up',
}

/** fokus w polu tekstowym: klawisze należą do pisania, nie do gry ani menu */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false
  return (
    target.isContentEditable ||
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT'
  )
}

/**
 * Strzałki / WASD jazda (z Shift tylko obrót), spacja / J ogień, Enter start, P / Esc pauza,
 * Q / E plansza, Z / X poziom trudności. Zwraca funkcję odpinającą.
 */
export function attachKeyboard(
  target: Window,
  onInput: (input: PadInput) => void,
  onCommand: (command: PadCommand) => void,
): () => void {
  /** wciśnięte kierunki w kolejności — działa ostatni, jak w oryginale */
  let order: Direction[] = []
  let shift = false
  const fireKeys = new Set<string>()
  const publish = () => {
    const direction = order[order.length - 1] ?? null
    onInput({ direction, turnOnly: direction != null && shift, fire: fireKeys.size > 0 })
  }
  const onDown = (e: KeyboardEvent) => {
    shift = e.shiftKey
    // pisanie w polu tekstowym (nazwa gracza) to nie sterowanie: WASD i spacja mają trafić do pola
    if (isTypingTarget(e.target)) return
    const dir = KEY_DIRECTIONS[e.code]
    const command = KEY_COMMANDS[e.code]
    if (dir != null) {
      if (!order.includes(dir)) order = [...order, dir]
    } else if (FIRE_KEYS.has(e.code)) {
      fireKeys.add(e.code)
    } else if (command != null) {
      if (!e.repeat) onCommand(command)
    } else if (!e.code.startsWith('Shift')) {
      return
    }
    e.preventDefault()
    publish()
  }
  const onUp = (e: KeyboardEvent) => {
    shift = e.shiftKey
    const dir = KEY_DIRECTIONS[e.code]
    if (dir != null) order = order.filter((d) => d !== dir)
    fireKeys.delete(e.code)
    publish()
  }
  const onBlur = () => {
    order = []
    fireKeys.clear()
    publish()
  }
  target.addEventListener('keydown', onDown)
  target.addEventListener('keyup', onUp)
  target.addEventListener('blur', onBlur)
  return () => {
    target.removeEventListener('keydown', onDown)
    target.removeEventListener('keyup', onUp)
    target.removeEventListener('blur', onBlur)
  }
}

// ---------- pad (Gamepad API, układ „standard”: PlayStation / Xbox) ----------

/** gałka: do 0.25 nic, do 0.6 tylko obrót, dalej jazda */
const STICK_DEAD = 0.25
const STICK_TURN = 0.6
/** tyle ms gałka musi stać w strefie obrotu, zanim czołg się obróci (odbicie po puszczeniu) */
const STICK_SETTLE_MS = 80

const enum Btn {
  Cross = 0,
  Circle = 1,
  Square = 2,
  Triangle = 3,
  L1 = 4,
  R1 = 5,
  L2 = 6,
  R2 = 7,
  Share = 8,
  Options = 9,
  Up = 12,
  Down = 13,
  Left = 14,
  Right = 15,
}

/**
 * Pad bez układu „standard” (np. 8BitDo przełączony na D-input): krzyżak to jedna oś
 * „hat” (nr 9, w spoczynku ~3.29, kierunki co 2/7 od -1 = góra zgodnie z zegarem),
 * a przyciski mają inne numery. Tłumaczymy na numery układu standard.
 */
const HAT_AXIS = 9
/** numer w układzie standard → numer surowy (8BitDo D-input: A 0, B 1, X 3, Y 4, L1 6, …) */
const DINPUT_BUTTONS: Partial<Record<number, number>> = {
  [Btn.Cross]: 0,
  [Btn.Circle]: 1,
  [Btn.Square]: 3,
  [Btn.Triangle]: 4,
  [Btn.L1]: 6,
  [Btn.R1]: 7,
  [Btn.L2]: 8,
  [Btn.R2]: 9,
  [Btn.Share]: 10,
  [Btn.Options]: 11,
}
/** pozycje „hat” 0–7 (góra, góra-prawo, … góra-lewo) → wciśnięte strzałki krzyżaka */
const HAT_DIRS: number[][] = [
  [Btn.Up],
  [Btn.Up, Btn.Right],
  [Btn.Right],
  [Btn.Right, Btn.Down],
  [Btn.Down],
  [Btn.Down, Btn.Left],
  [Btn.Left],
  [Btn.Left, Btn.Up],
]

const isDinput = (gp: Gamepad) => gp.mapping !== 'standard' && gp.axes.length > HAT_AXIS

/** wciśnięte przyciski w numeracji układu standard (jak PlayStation / Xbox) */
export function standardButtons(gp: Gamepad): boolean[] {
  if (!isDinput(gp)) return gp.buttons.map((b) => b.pressed)
  const out = Array.from({ length: 16 }, () => false)
  for (const [std, raw] of Object.entries(DINPUT_BUTTONS)) {
    out[Number(std)] = gp.buttons[raw!]?.pressed === true
  }
  const hat = gp.axes[HAT_AXIS] ?? 9
  if (hat >= -1.05 && hat <= 1.05) {
    for (const b of HAT_DIRS[Math.round((hat + 1) / (2 / 7)) % 8]!) out[b] = true
  }
  return out
}

/** stan jednego pada: krzyżak = jazda, lewa gałka = obrót/jazda, ✕ / □ / R1 / R2 = ogień */
export function readGamepad(gp: Gamepad, buttons = standardButtons(gp)): PadInput {
  const pressed = (b: number) => buttons[b] === true
  const fire = [Btn.Cross, Btn.Square, Btn.R1, Btn.R2].some(pressed)
  let direction: Direction | null = null
  let turnOnly = false
  if (pressed(Btn.Up)) direction = 'up'
  else if (pressed(Btn.Down)) direction = 'down'
  else if (pressed(Btn.Left)) direction = 'left'
  else if (pressed(Btn.Right)) direction = 'right'
  else {
    const x = gp.axes[0] ?? 0
    const y = gp.axes[1] ?? 0
    const dist = Math.hypot(x, y)
    if (dist >= STICK_DEAD) {
      direction = Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : y > 0 ? 'down' : 'up'
      turnOnly = dist < STICK_TURN
    }
  }
  return { direction, turnOnly, fire }
}

/** przyciski poleceń: Options = start / pauza, L1 / △ plansza, L2 / Share trudność */
const COMMAND_BUTTONS: [number, PadCommand][] = [
  [Btn.Options, 'start'],
  [Btn.L1, 'stage-prev'],
  [Btn.Triangle, 'stage-next'],
  [Btn.L2, 'difficulty-down'],
  [Btn.Share, 'difficulty-up'],
]

export interface GamepadHandlers {
  /** pad pierwszy raz wcisnął przycisk (przeglądarki ujawniają pada dopiero po naciśnięciu) */
  onConnect?: (index: number, name: string) => void
  onDisconnect?: (index: number) => void
  onInput: (index: number, input: PadInput) => void
  onCommand: (index: number, command: PadCommand) => void
}

/** czyta pady co klatkę (Gamepad API nie ma zdarzeń dla przycisków) */
export function watchGamepads(handlers: GamepadHandlers): () => void {
  if (typeof navigator.getGamepads !== 'function') return () => {}
  const last = new Map<
    number,
    { input: PadInput; buttons: boolean[]; raw: PadInput; rawSince: number }
  >()
  let raf = 0
  const tick = (now: number) => {
    const pads = navigator.getGamepads()
    const seen = new Set<number>()
    for (const gp of pads) {
      if (gp == null || !gp.connected) continue
      seen.add(gp.index)
      const buttons = standardButtons(gp)
      const raw = readGamepad(gp, buttons)
      const prev = last.get(gp.index)
      const rawSince = prev != null && sameInput(prev.raw, raw) ? prev.rawSince : now
      // puszczona gałka odbija na chwilę na drugą stronę — sam obrót dopiero, gdy chwilę trwa
      const input =
        raw.turnOnly && now - rawSince < STICK_SETTLE_MS ? { ...IDLE_INPUT, fire: raw.fire } : raw
      if (prev == null) {
        handlers.onConnect?.(gp.index, gp.id)
      }
      if (prev == null || !sameInput(prev.input, input)) handlers.onInput(gp.index, input)
      for (const [b, command] of COMMAND_BUTTONS) {
        if (buttons[b] && !(prev?.buttons[b] ?? false)) handlers.onCommand(gp.index, command)
      }
      last.set(gp.index, { input, buttons, raw, rawSince })
    }
    for (const index of [...last.keys()]) {
      if (!seen.has(index)) {
        last.delete(index)
        handlers.onDisconnect?.(index)
      }
    }
    raf = requestAnimationFrame(tick)
  }
  raf = requestAnimationFrame(tick)
  return () => cancelAnimationFrame(raf)
}
