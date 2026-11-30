import { useEffect, useRef, useState } from 'react'
import { insideAndroidApp } from './androidPads'
import { openMenu, type MenuAction, type MenuHandler, type MenuSource } from './menuInput'

/** podpina komponent pod wspólne wejście menu na czas, gdy jest na ekranie (i `enabled`) */
export function useMenuInput(
  handler: MenuHandler,
  { modal = true, enabled = true }: { modal?: boolean; enabled?: boolean } = {},
): void {
  const latest = useRef(handler)
  latest.current = handler
  useEffect(() => {
    if (!enabled) return
    return openMenu((action, source) => latest.current(action, source), { modal })
  }, [modal, enabled])
}

export interface MenuItem {
  /** A / Enter / OK */
  run?: () => void
  /** lewo / prawo zmienia wartość (plansza, poziom…); bez tego lewo / prawo też przesuwa kursor */
  step?: (delta: -1 | 1) => void
}

export interface MenuListOptions {
  /** B / Esc / Wstecz */
  onBack?: () => void
  enabled?: boolean
  /** kto może sterować tym menu (np. tylko pierwszy gracz) */
  allow?: (source: MenuSource) => boolean
}

/** co robi akcja na liście o `count` pozycjach z kursorem na `index` — bez Reacta, do testów */
export function menuListStep(
  action: MenuAction,
  index: number,
  items: readonly MenuItem[],
): { index: number } | { step: -1 | 1 } | 'run' | 'back' {
  const count = items.length
  const move = (delta: number) => ({ index: count === 0 ? 0 : (index + delta + count) % count })
  const item = items[index]
  switch (action) {
    case 'up':
      return move(-1)
    case 'down':
      return move(1)
    case 'left':
      return item?.step != null ? { step: -1 } : move(-1)
    case 'right':
      return item?.step != null ? { step: 1 } : move(1)
    case 'accept':
      // pozycja z samą wartością: A przełącza ją jak „w prawo”
      return item?.run != null || item?.step == null ? 'run' : { step: 1 }
    case 'back':
      return 'back'
  }
}

/**
 * Menu jako lista pozycji z kursorem: wystarczy podać pozycje, a ruch, akceptację i wstecz
 * (pad, klawiatura, pilot) załatwia wspólna warstwa. Zwraca numer zaznaczonej pozycji.
 */
export function useMenuList(
  items: readonly MenuItem[],
  { onBack, enabled = true, allow }: MenuListOptions = {},
): [number, (index: number) => void] {
  const [index, setIndex] = useState(0)
  const clamped = Math.min(index, Math.max(0, items.length - 1))
  useMenuInput(
    (action, source) => {
      if (allow != null && !allow(source)) return false
      const result = menuListStep(action, clamped, items)
      if (result === 'run') items[clamped]?.run?.()
      else if (result === 'back') onBack?.()
      else if ('step' in result) items[clamped]?.step?.(result.step)
      else setIndex(result.index)
    },
    { enabled },
  )
  return [clamped, setIndex]
}

/** jedna podpowiedź przycisków dla każdego menu — te same wszędzie */
export function menuHint({ values = false }: { values?: boolean } = {}): string {
  const change = values ? ' · ← → zmiana' : ''
  return insideAndroidApp()
    ? `Wybór: krzyżak${change} · A / OK — wybierz · B / Wstecz — wróć`
    : `Wybór: krzyżak / strzałki${change} · A / ✕ / Enter — wybierz · B / ○ / Esc — wróć`
}
