import { PILOT_MAX_LEVEL } from '../engine/ai/pilot-skill'

/** nazwy poziomów pilota-towarzysza (1–5); zasady poziomów: engine/ai/pilot-skill.ts */
const PILOT_NAMES = ['Rekrut', 'Szeregowy', 'Kapral', 'Weteran', 'Koks']

/** „LV 3 · Kapral”; 0 = wyłączony */
export function mateLabel(level: number | undefined): string {
  if (level == null || level <= 0) return 'Wyłączony'
  return `LV ${level} · ${PILOT_NAMES[Math.min(level, PILOT_MAX_LEVEL) - 1]}`
}

/** kolor czołgu towarzysza na listach (w grze: schemat „black”) */
export const MATE_HEX = '#8a8a8a'
