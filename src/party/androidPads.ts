/**
 * Aplikacja na Androida (TV box): pady łapie sama aplikacja (WebView nie zawsze daje
 * Gamepad API) i podaje ich stan przez window.AndroidPads w układzie „standard”.
 * Tu podmieniamy navigator.getGamepads — reszta gry (controls.ts) działa bez zmian.
 */

interface AndroidPadsBridge {
  /** JSON: [{ index, id, axes: [x, y], buttons: [0/1 × 17] }] */
  state(): string
}

interface RawPad {
  index: number
  id: string
  axes: number[]
  buttons: number[]
}

function toGamepad(raw: RawPad): Gamepad {
  return {
    index: raw.index,
    id: raw.id,
    connected: true,
    mapping: 'standard',
    timestamp: performance.now(),
    axes: raw.axes,
    buttons: raw.buttons.map((v) => ({ pressed: v > 0, touched: v > 0, value: v })),
    hapticActuators: [],
    vibrationActuator: null,
  } as unknown as Gamepad
}

/** strona działa w aplikacji na TV box */
export const insideAndroidApp = (): boolean => 'AndroidPads' in window

/** zamyka aplikację na TV box (koniec sesji: XP i postęp od zera); null poza aplikacją */
export const exitAndroidApp: (() => void) | null = (() => {
  const app = (window as unknown as { AndroidApp?: { exit(): void } }).AndroidApp
  return app == null ? null : () => app.exit()
})()

/** zwraca false poza aplikacją na Androida; `onActivity` — pad coś wcisnął (odblokowanie dźwięku) */
export function installAndroidPads(onActivity?: () => void): boolean {
  const bridge = (window as unknown as { AndroidPads?: AndroidPadsBridge }).AndroidPads
  if (bridge == null) return false
  let lastJson = ''
  let pads: Gamepad[] = []
  const read = (): (Gamepad | null)[] => {
    const json = bridge.state()
    if (json !== lastJson) {
      lastJson = json
      try {
        pads = (JSON.parse(json) as RawPad[]).map(toGamepad)
      } catch {
        pads = []
      }
      onActivity?.()
    }
    return pads
  }
  Object.defineProperty(navigator, 'getGamepads', { value: read, configurable: true })
  return true
}
