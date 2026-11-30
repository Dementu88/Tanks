import { IDLE_INPUT, readGamepad, standardButtons, type PadInput } from './controls'

/**
 * Jedno wejście dla wszystkich menu (pad, klawiatura, pilot TV) — stałe znaczenie przycisków:
 * krzyżak / gałka / strzałki = ruch, A / ✕ / Enter / OK = akceptuj, B / ○ / Esc / Wstecz = wstecz.
 * Start / Options zostaje poleceniem gry (start w lobby, pauza w grze) i tu nie trafia.
 * Menu rejestruje się na stosie; akcje dostaje tylko to na wierzchu.
 */

export type MenuAction = 'up' | 'down' | 'left' | 'right' | 'accept' | 'back'

export type MenuSource = { kind: 'pad'; index: number } | { kind: 'keys'; key: string }

/** false = „to nie moje” — klawisz leci dalej (np. Enter jako START gracza z klawiatury) */
export type MenuHandler = (action: MenuAction, source: MenuSource) => boolean | void

interface Entry {
  handler: MenuHandler
  /** modalne menu zabiera graczom sterowanie; niemodalne (lobby) tylko nasłuchuje */
  modal: boolean
}

/** trzymany kierunek powtarza się: pierwszy raz po chwili, potem szybciej (długie listy) */
const REPEAT_FIRST_MS = 400
const REPEAT_NEXT_MS = 140

const PAD_ACCEPT = 0
const PAD_BACK = 1

const stack: Entry[] = []

/** otwarte jest menu, które zabiera sterowanie */
export function menuActive(): boolean {
  return stack.some((e) => e.modal)
}

function dispatch(action: MenuAction, source: MenuSource): boolean {
  const top = stack[stack.length - 1]
  return top != null && top.handler(action, source) !== false
}

// ---------- pady ----------

interface Held {
  dir: MenuAction | null
  accept: boolean
  back: boolean
  /** kiedy trzymany kierunek ma się powtórzyć */
  repeatAt: number
}

export interface PadMenuEvent {
  index: number
  action: MenuAction
}

/**
 * Zamienia stan padów na akcje menu (zbocza przycisków, powtarzanie kierunku). Pierwszy odczyt
 * pada to punkt wyjścia: przycisk, który otworzył menu albo ujawnił pada, niczego nie wybiera.
 */
export function createPadMenuReader() {
  const held = new Map<number, Held>()
  return {
    reset: () => held.clear(),
    read(pads: readonly (Gamepad | null)[], time: number): PadMenuEvent[] {
      const events: PadMenuEvent[] = []
      const seen = new Set<number>()
      for (const gp of pads) {
        if (gp == null || gp.connected === false) continue
        seen.add(gp.index)
        const buttons = standardButtons(gp)
        const input = readGamepad(gp, buttons)
        // lekko wychylona gałka (sam obrót czołgu) to jeszcze nie ruch w menu
        const dir = input.turnOnly ? null : input.direction
        const state = {
          dir,
          accept: buttons[PAD_ACCEPT] === true,
          back: buttons[PAD_BACK] === true,
        }
        const prev = held.get(gp.index)
        if (prev == null) {
          held.set(gp.index, { ...state, repeatAt: Infinity })
          continue
        }
        let repeatAt = prev.repeatAt
        if (state.dir !== prev.dir) {
          if (state.dir != null) events.push({ index: gp.index, action: state.dir })
          repeatAt = state.dir == null ? Infinity : time + REPEAT_FIRST_MS
        } else if (state.dir != null && time >= repeatAt) {
          events.push({ index: gp.index, action: state.dir })
          repeatAt = time + REPEAT_NEXT_MS
        }
        if (state.accept && !prev.accept) events.push({ index: gp.index, action: 'accept' })
        if (state.back && !prev.back) events.push({ index: gp.index, action: 'back' })
        held.set(gp.index, { ...state, repeatAt })
      }
      for (const index of [...held.keys()]) if (!seen.has(index)) held.delete(index)
      return events
    },
  }
}

const reader = createPadMenuReader()
let raf = 0

function pollPads(time: number): void {
  const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : []
  for (const { index, action } of reader.read(pads, time)) {
    dispatch(action, { kind: 'pad', index })
  }
  raf = requestAnimationFrame(pollPads)
}

// ---------- klawiatura i pilot ----------

const KEY_ACTIONS: Record<string, MenuAction> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Enter: 'accept',
  ' ': 'accept',
  Escape: 'back',
}
/** WASD rusza kursorem tylko w modalnym menu — w lobby to sterowanie gracza z klawiatury */
const MODAL_CODE_ACTIONS: Record<string, MenuAction> = {
  KeyW: 'up',
  KeyS: 'down',
  KeyA: 'left',
  KeyD: 'right',
}

function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return (
    target.isContentEditable ||
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT'
  )
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || typing(e.target)) return
  const action = KEY_ACTIONS[e.key] ?? (menuActive() ? MODAL_CODE_ACTIONS[e.code] : undefined)
  if (action == null) return
  const moving = action !== 'accept' && action !== 'back'
  // przytrzymany Enter / Esc nie klika w kółko; strzałki powtarza sama klawiatura
  if (e.repeat && !moving) {
    if (menuActive()) e.preventDefault()
    return
  }
  if (!dispatch(action, { kind: 'keys', key: e.key })) return
  // przechwycone: ten sam klawisz nie steruje już grą ani przyciskiem pod kursorem
  e.preventDefault()
  e.stopPropagation()
}

// ---------- stos ----------

function listening(on: boolean): void {
  if (typeof document === 'undefined') return
  if (on) {
    document.addEventListener('keydown', onKeyDown, true)
    if (typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(pollPads)
  } else {
    document.removeEventListener('keydown', onKeyDown, true)
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf)
  }
}

/** rejestruje menu na wierzchu stosu; zwraca funkcję zamykającą */
export function openMenu(handler: MenuHandler, { modal = true } = {}): () => void {
  const entry: Entry = { handler, modal }
  if (stack.length === 0) listening(true)
  stack.push(entry)
  // nowe menu zaczyna od bieżącego stanu padów: trzymany przycisk nie klika drugi raz
  reader.reset()
  return () => {
    const i = stack.indexOf(entry)
    if (i === -1) return
    stack.splice(i, 1)
    reader.reset()
    if (stack.length === 0) listening(false)
  }
}

// ---------- sterowanie gry obok menu ----------

/**
 * Filtr wejścia jednego gracza: przy otwartym menu gra dostaje „nic”. Przycisk wciśnięty
 * w menu i trzymany po jego zamknięciu (A z „Graj dalej”) zaczyna działać dopiero po puszczeniu.
 */
export function createMenuGuard(): (input: PadInput) => PadInput {
  /** w menu coś wciśnięto i jeszcze nie puszczono */
  let held = false
  return (input) => {
    const idle = input.direction == null && !input.fire
    if (menuActive()) {
      held = !idle
      return IDLE_INPUT
    }
    if (!held) return input
    if (idle) held = false
    return IDLE_INPUT
  }
}
