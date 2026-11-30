import { describe, expect, it } from 'vitest'
import { moveOnGrid, NAME_COLUMNS, NAME_KEYS, nameProblem } from '../src/party/PlayersEditor'

const players = [{ id: 'hit', name: 'Hit', logo: 'x', xp: 0 }]

describe('nazwa gracza z pada', () => {
  it('siatka: lewo / prawo w wierszu, góra / dół w kolumnie, krótki ostatni wiersz', () => {
    const last = NAME_KEYS.length - 1
    const lastRow = Math.floor(last / NAME_COLUMNS) * NAME_COLUMNS
    expect(moveOnGrid(0, 'left')).toBe(NAME_COLUMNS - 1)
    expect(moveOnGrid(NAME_COLUMNS - 1, 'right')).toBe(0)
    expect(moveOnGrid(0, 'up')).toBe(lastRow)
    expect(moveOnGrid(last, 'right')).toBe(lastRow)
    // kolumna, której nie ma w ostatnim wierszu: z góry przeskakuje na pierwszy
    const missing = NAME_COLUMNS - 1
    if (lastRow + missing > last)
      expect(moveOnGrid(lastRow - NAME_COLUMNS + missing, 'down')).toBe(missing)
    expect(NAME_KEYS[NAME_KEYS.length - 1]).toBe('OK')
  })

  it('podpowiedź błędu jak sprawdzanie na serwerze', () => {
    expect(nameProblem('  ', players, null)).toBe('Wpisz nazwę')
    expect(nameProblem('hit', players, null)).toBe('Taki gracz już jest')
    expect(nameProblem('Hit', players, 'hit')).toBeNull()
    expect(nameProblem('Ola!', players, null)).toBe('Tylko litery, cyfry, spacja, - i _')
    expect(nameProblem('Łucja Ż', players, null)).toBeNull()
  })
})
