import { afterEach, describe, expect, it } from 'vitest'
import { IDLE_INPUT, type PadInput } from '../src/party/controls'
import {
  createMenuGuard,
  createPadMenuReader,
  menuActive,
  openMenu,
  type MenuAction,
  type MenuSource,
} from '../src/party/menuInput'
import { menuListStep } from '../src/party/useMenu'

function pad(index: number, pressed: number[] = [], axes: number[] = [0, 0]): Gamepad {
  return {
    index,
    id: `pad-${index}`,
    connected: true,
    mapping: 'standard',
    axes,
    buttons: Array.from({ length: 17 }, (_, i) => ({
      pressed: pressed.includes(i),
      touched: false,
      value: pressed.includes(i) ? 1 : 0,
    })),
  } as unknown as Gamepad
}

const A = 0
const B = 1
const UP = 12
const DOWN = 13
const LEFT = 14

describe('pad w menu', () => {
  it('pierwszy odczyt to punkt wyjścia: przycisk, który otworzył menu, niczego nie wybiera', () => {
    const reader = createPadMenuReader()
    expect(reader.read([pad(0, [A])], 0)).toEqual([])
    expect(reader.read([pad(0, [A])], 16)).toEqual([])
    expect(reader.read([pad(0)], 32)).toEqual([])
    expect(reader.read([pad(0, [A])], 48)).toEqual([{ index: 0, action: 'accept' }])
  })

  it('A akceptuje, B cofa, krzyżak i gałka ruszają kursorem — każdy pad osobno', () => {
    const reader = createPadMenuReader()
    reader.read([pad(0), pad(1)], 0)
    expect(reader.read([pad(0, [DOWN]), pad(1, [B])], 16)).toEqual([
      { index: 0, action: 'down' },
      { index: 1, action: 'back' },
    ])
    expect(reader.read([pad(0, [DOWN, A]), pad(1, [B])], 32)).toEqual([
      { index: 0, action: 'accept' },
    ])
    // gałka: lekkie wychylenie (sam obrót czołgu) nie rusza kursorem, pełne tak
    expect(reader.read([pad(0, [], [0.4, 0]), pad(1)], 48)).toEqual([])
    expect(reader.read([pad(0, [], [0.9, 0]), pad(1)], 64)).toEqual([{ index: 0, action: 'right' }])
  })

  it('trzymany kierunek powtarza się po chwili, przyciski nie', () => {
    const reader = createPadMenuReader()
    reader.read([pad(0)], 0)
    expect(reader.read([pad(0, [LEFT, A])], 10)).toEqual([
      { index: 0, action: 'left' },
      { index: 0, action: 'accept' },
    ])
    expect(reader.read([pad(0, [LEFT, A])], 300)).toEqual([])
    expect(reader.read([pad(0, [LEFT, A])], 420)).toEqual([{ index: 0, action: 'left' }])
    expect(reader.read([pad(0, [LEFT, A])], 500)).toEqual([])
    expect(reader.read([pad(0, [LEFT, A])], 570)).toEqual([{ index: 0, action: 'left' }])
  })

  it('pad w trybie D-input: krzyżak z osi „hat”, A i B z własnych numerów', () => {
    const dinput = (pressed: number[], hat: number) =>
      ({ ...pad(0, pressed, [0, 0, 0, 0, 0, 0, 0, 0, 0, hat]), mapping: '' }) as Gamepad
    const reader = createPadMenuReader()
    reader.read([dinput([], 3.29)], 0)
    expect(reader.read([dinput([], -1)], 16)).toEqual([{ index: 0, action: 'up' }])
    expect(reader.read([dinput([1], 3.29)], 32)).toEqual([{ index: 0, action: 'back' }])
  })

  it('po odłączeniu i ponownym podłączeniu pad znów zaczyna od punktu wyjścia', () => {
    const reader = createPadMenuReader()
    reader.read([pad(0)], 0)
    reader.read([], 16)
    expect(reader.read([pad(0, [UP])], 32)).toEqual([])
  })
})

describe('stos menu i klawiatura', () => {
  const closers: (() => void)[] = []
  const open = (handler: Parameters<typeof openMenu>[0], modal = true) => {
    const close = openMenu(handler, { modal })
    closers.push(close)
    return close
  }
  const key = (k: string, init: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init })
    document.body.dispatchEvent(e)
    return e
  }
  afterEach(() => {
    while (closers.length > 0) closers.pop()!()
  })

  it('akcje dostaje tylko menu na wierzchu', () => {
    const below: MenuAction[] = []
    const above: MenuAction[] = []
    open((a) => void below.push(a))
    const close = open((a) => void above.push(a))
    key('ArrowDown')
    key('Enter')
    close()
    key('Escape')
    expect(above).toEqual(['down', 'accept'])
    expect(below).toEqual(['back'])
  })

  it('obsłużony klawisz jest zatrzymany; nieobsłużony leci dalej do gry', () => {
    const seen: string[] = []
    const onWindow = (e: Event) => seen.push((e as KeyboardEvent).key)
    window.addEventListener('keydown', onWindow)
    try {
      // lobby: niemodalne, bierze tylko „akceptuj” ze spacji
      open(
        (action, source: MenuSource) =>
          action === 'accept' && source.kind === 'keys' && source.key === ' ',
        false,
      )
      expect(menuActive()).toBe(false)
      expect(key(' ').defaultPrevented).toBe(true)
      expect(key('Enter').defaultPrevented).toBe(false)
      expect(key('ArrowLeft').defaultPrevented).toBe(false)
      expect(seen).toEqual(['Enter', 'ArrowLeft'])
    } finally {
      window.removeEventListener('keydown', onWindow)
    }
  })

  it('przytrzymany Enter nie klika w kółko, a WASD rusza kursorem tylko w modalnym menu', () => {
    const actions: MenuAction[] = []
    open((a) => void actions.push(a))
    expect(menuActive()).toBe(true)
    key('Enter')
    key('Enter', { repeat: true })
    key('s', { code: 'KeyS' })
    key('ArrowDown', { repeat: true })
    expect(actions).toEqual(['accept', 'down', 'down'])
  })

  it('klawisz już obsłużony przez inną nakładkę albo pisanie w polu nie trafia do menu', () => {
    const actions: MenuAction[] = []
    open((a) => void actions.push(a))
    const taken = (e: Event) => e.preventDefault()
    window.addEventListener('keydown', taken, true)
    key('Enter')
    window.removeEventListener('keydown', taken, true)
    const input = document.createElement('input')
    document.body.appendChild(input)
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    input.remove()
    expect(actions).toEqual([])
  })
})

describe('sterowanie gry obok menu', () => {
  const fire: PadInput = { direction: null, turnOnly: false, fire: true }
  const up: PadInput = { direction: 'up', turnOnly: false, fire: false }

  it('przy otwartym menu gra dostaje „nic”, a trzymany przycisk działa dopiero po puszczeniu', () => {
    const guard = createMenuGuard()
    expect(guard(up)).toEqual(up)
    const close = openMenu(() => {})
    expect(guard(fire)).toEqual(IDLE_INPUT)
    close()
    // A, którym wybrano „Graj dalej”, jest jeszcze wciśnięte — czołg nie strzela
    expect(guard({ ...fire, direction: 'up' })).toEqual(IDLE_INPUT)
    expect(guard(IDLE_INPUT)).toEqual(IDLE_INPUT)
    expect(guard(fire)).toEqual(fire)
  })

  it('przycisk puszczony jeszcze w menu niczego potem nie blokuje', () => {
    const guard = createMenuGuard()
    const close = openMenu(() => {})
    expect(guard(up)).toEqual(IDLE_INPUT)
    expect(guard(IDLE_INPUT)).toEqual(IDLE_INPUT)
    close()
    expect(guard(up)).toEqual(up)
  })

  it('niemodalne menu (lobby) nie zabiera sterowania', () => {
    const close = openMenu(() => false, { modal: false })
    try {
      expect(createMenuGuard()(up)).toEqual(up)
    } finally {
      close()
    }
  })
})

describe('lista pozycji', () => {
  const plain = { run: () => {} }
  const value = { step: () => {} }

  it('góra / dół przesuwa kursor w kółko', () => {
    const items = [plain, plain, plain]
    expect(menuListStep('up', 0, items)).toEqual({ index: 2 })
    expect(menuListStep('down', 2, items)).toEqual({ index: 0 })
  })

  it('lewo / prawo zmienia wartość pozycji, a bez wartości przesuwa kursor', () => {
    expect(menuListStep('left', 1, [plain, value])).toEqual({ step: -1 })
    expect(menuListStep('right', 1, [plain, value])).toEqual({ step: 1 })
    expect(menuListStep('right', 0, [plain, value])).toEqual({ index: 1 })
  })

  it('akceptuj uruchamia pozycję, a samą wartość przełącza w prawo; wstecz zawsze cofa', () => {
    expect(menuListStep('accept', 0, [plain, value])).toBe('run')
    expect(menuListStep('accept', 1, [plain, value])).toEqual({ step: 1 })
    expect(menuListStep('back', 1, [plain, value])).toBe('back')
  })
})
