import { describe, expect, it } from 'vitest';

import { parseId } from './ids';
import {
  ageCurveCoefs,
  clubValueMetrics,
  clubValueRows,
  effectsOf,
  type LeagueValue,
  performanceAdjust,
  residualSigma,
} from './value-rows';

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
    expect(rows[0]).toMatchObject({ actual: 4e6, predicted: 2e6, low: null, high: null });
    expect(rows[0]?.detail).toMatchObject({ age: 24, contractYears: null, foreign: null, effects: {}, history: [] });
  });

  it('lo calculable: promedio de la liga, resto del plantel y esperado sin rendimiento', () => {
    // Resto de River para Propio A: 4 + 1 − 4 = 1 M; promedio: e^(media de ln valor) de los cinco con valor.
    expect(rows[0]?.detail.clubRest).toBe(1e6);
    expect(rows[0]?.detail.market).toBe(2e6);
    const logs = [4e6, 1e6, 2.1e6, 9e6, 2e6].map(Math.log);
    expect(rows[0]?.detail.average).toBeCloseTo(Math.exp(logs.reduce((a, b) => a + b, 0) / logs.length), 0);
    expect(rows[0]?.features).toMatchObject({ edad: 24, delantero: 1, defensor: 0 });
  });

  it('comparables de otros clubes y misma posición, del más cercano al más lejano', () => {
    expect(rows[0]?.detail.comparables.map((c) => c.name)).toEqual(['Cerca', 'Lejos']);
  });
});

describe('rango, aportes y ajuste por rendimiento', () => {
  const many = Array.from({ length: 30 }, (_, i) =>
    v(
      `P${String(i)}`,
      i < 12 ? 'River' : 'Racing',
      'Delantero',
      18 + (i % 15),
      1e6 * (1 + (i % 7)),
      1e6 * (1 + (i % 5)),
    ),
  );

  it('el rango del 95 % sale del desvío de los residuos de la liga', () => {
    const sigma = residualSigma(many) as number;
    expect(sigma).toBeGreaterThan(0);
    const row = clubValueRows(many, mine, (x) => ({ playerId: x.name, performance: {} }))[0];
    expect(row?.low).toBeCloseTo((row?.predicted as number) * Math.exp(-1.96 * sigma), 0);
    expect(row?.high).toBeCloseTo((row?.predicted as number) * Math.exp(1.96 * sigma), 0);
  });

  it('aporte de cada variable frente al promedio, con edad y edad² juntas', () => {
    const coefs = [
      { feature: 'edad', coef: 0.5, stdErr: 0, t: 0, p: 0, low: 0, high: 0 },
      { feature: 'edad2', coef: -0.01, stdErr: 0, t: 0, p: 0, low: 0, high: 0 },
      { feature: 'extranjero', coef: 0.2, stdErr: 0, t: 0, p: 0, low: 0, high: 0 },
    ];
    const e = effectsOf({ edad: 22, edad2: 484, extranjero: 1 }, coefs, { edad: 25, edad2: 640, extranjero: 0.25 });
    expect(e.edad).toBeCloseTo(Math.exp(0.5 * -3 - 0.01 * -156) - 1, 9);
    expect(e.extranjero).toBeCloseTo(Math.exp(0.2 * 0.75) - 1, 9);
    expect(e.contrato).toBeUndefined();
  });

  it('el ajuste por rendimiento corre el esperado y suma su efecto', () => {
    const rows = clubValueRows(
      many,
      (t) => t === 'River' || t === 'Racing',
      (x) => ({
        playerId: x.name,
        performance: { rendimiento_indice: Number(x.name.slice(1)) * 3 },
      }),
    );
    const { rows: adjusted, adjust } = performanceAdjust(rows);
    expect(adjust?.n).toBe(30);
    const r = adjusted[5];
    const k = Math.exp((adjust?.a ?? 0) + (adjust?.b ?? 0) * 15);
    expect(r?.predicted).toBeCloseTo((rows[5]?.predicted as number) * k, 3);
    expect(r?.detail.effects.rendimiento).toBeCloseTo(k - 1, 9);
    expect(performanceAdjust(rows.slice(0, 5)).adjust).toBeNull();
  });

  it('la curva de edad de respaldo tiene pico cuando el valor sube y baja con la edad', () => {
    const league = Array.from({ length: 40 }, (_, i) => {
      const age = 18 + (i % 18);
      return v(`Q${String(i)}`, 'X', 'Defensor', age, Math.exp(10 + 0.6 * age - 0.011 * age * age), 1);
    });
    const coefs = ageCurveCoefs(league);
    expect(coefs.map((c) => c.feature)).toEqual(['intercepto', 'edad', 'edad2']);
    expect(coefs[1]?.coef).toBeCloseTo(0.6, 6);
    expect(ageCurveCoefs(league.slice(0, 5))).toEqual([]);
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
