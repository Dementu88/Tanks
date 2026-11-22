import { afterEach, describe, expect, it, vi } from 'vitest'
import { installAndroidPads } from '../src/party/androidPads'
import { readGamepad } from '../src/party/controls'

const original = Object.getOwnPropertyDescriptor(navigator, 'getGamepads')

afterEach(() => {
  delete (window as unknown as { AndroidPads?: unknown }).AndroidPads
  if (original) Object.defineProperty(navigator, 'getGamepads', original)
  else delete (navigator as unknown as { getGamepads?: unknown }).getGamepads
})

describe('pady z aplikacji na Androida', () => {
  it('poza aplikacją nic nie podmienia', () => {
    expect(installAndroidPads()).toBe(false)
  })

  it('stan z aplikacji to pady w układzie standard; zmiana stanu odblokowuje dźwięk', () => {
    const buttons = Array.from({ length: 17 }, (_, i) => (i === 0 || i === 12 ? 1 : 0))
    let state = '[]'
    ;(window as unknown as { AndroidPads: { state(): string } }).AndroidPads = {
      state: () => state,
    }
    const onActivity = vi.fn()
    expect(installAndroidPads(onActivity)).toBe(true)
    expect(navigator.getGamepads()).toEqual([])
    state = JSON.stringify([{ index: 1, id: '8BitDo', axes: [0, 0], buttons }])
    const [pad] = navigator.getGamepads()
    expect(pad!.index).toBe(1)
    expect(pad!.mapping).toBe('standard')
    expect(readGamepad(pad!)).toEqual({ direction: 'up', turnOnly: false, fire: true })
    // ten sam stan — bez ponownego parsowania i bez „aktywności”
    navigator.getGamepads()
    expect(onActivity).toHaveBeenCalledTimes(2)
  })
})
