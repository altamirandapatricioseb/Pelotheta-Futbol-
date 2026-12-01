import { describe, expect, it } from 'vitest';

import { parseId } from './ids';
import { clubValueMetrics, clubValueRows, type LeagueValue } from './value-rows';

const v = (
  name: string,
  team: string,
  position: string,
  age: number,
  value: number,
  predicted: number,
): LeagueValue => ({
  name,
  team,
  position,
  age,
  value,
  predicted,
  gapPct: ((value - predicted) / predicted) * 100,
});

const LEAGUE: LeagueValue[] = [
  v('Propio A', 'River', 'Delantero', 24, 4e6, 2e6),
  v('Propio B', 'River', 'Defensor', 30, 1e6, 1e6),
  v('Sin valor', 'River', 'Defensor', 30, 0, 1e6),
  v('Cerca', 'Racing', 'Delantero', 25, 2.1e6, 3e6),
  v('Lejos', 'Racing', 'Delantero', 33, 9e6, 3e6),
  v('Otro puesto', 'Racing', 'Defensor', 24, 2e6, 2e6),
];
const mine = (t: string) => t === 'River';

describe('clubValueRows', () => {
  const rows = clubValueRows(LEAGUE, mine, (x) => ({ playerId: x.name, performance: { rendimiento_indice: null } }));

  it('solo el club con valor, con la forma de Boca y lo que falta vacío', () => {
    expect(rows.map((r) => r.playerId)).toEqual(['Propio A', 'Propio B']);
    expect(rows[0]).toMatchObject({ actual: 4e6, predicted: 2e6, low: null, high: null, features: {} });
    expect(rows[0]?.detail).toMatchObject({ age: 24, contractYears: null, foreign: null, effects: {}, history: [] });
  });

  it('comparables de otros clubes y misma posición, del más cercano al más lejano', () => {
    expect(rows[0]?.detail.comparables.map((c) => c.name)).toEqual(['Cerca', 'Lejos']);
  });
});

describe('clubValueMetrics', () => {
  it('error fuera de muestra sobre el club y sin prueba de rendimiento con pocos jugadores', () => {
    const rows = clubValueRows(LEAGUE, mine, (x) => ({ playerId: x.name, performance: {} }));
    const m = clubValueMetrics(rows);
    // |2/4 − 1| = 50 % y |1/1 − 1| = 0 %.
    expect(m.median_ape_oos).toBe(25);
    expect(m.mean_ape_oos).toBe(25);
    expect(m.performance_test).toBeNull();
    expect(m.n_oos).toBe(2);
  });
});

describe('parseId', () => {
  it('números, ids de texto y basura', () => {
    expect(parseId('240')).toBe(240);
    expect(parseId('ss123')).toBe('ss123');
    expect(parseId('agust%C3%ADn%20rossi')).toBe('agustín rossi');
    expect(parseId('%E0')).toBeNull();
    expect(parseId('<script>')).toBeNull();
    expect(parseId(undefined)).toBeNull();
  });
});
