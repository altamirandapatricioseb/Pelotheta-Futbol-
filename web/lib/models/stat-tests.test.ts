import { describe, expect, it } from 'vitest';

import { dedupeGames, statTests } from './stat-tests';

// Liga chica de prueba; los valores esperados salen de pipeline/match_predictor.py stat_tests(games, 'Penarol').
const RAW: [string, string, number, number][] = [
  ['Peñarol', 'Nacional', 3, 3],
  ['Peñarol', 'Defensor', 4, 3],
  ['Peñarol', 'Danubio', 3, 1],
  ['Peñarol', 'Wanderers', 4, 3],
  ['Peñarol', 'Liverpool', 1, 0],
  ['Nacional', 'Peñarol', 4, 1],
  ['Nacional', 'Defensor', 1, 0],
  ['Nacional', 'Danubio', 3, 1],
  ['Nacional', 'Wanderers', 1, 0],
  ['Nacional', 'Liverpool', 4, 3],
  ['Defensor', 'Peñarol', 0, 2],
  ['Defensor', 'Nacional', 2, 1],
  ['Defensor', 'Danubio', 1, 2],
  ['Defensor', 'Wanderers', 0, 3],
  ['Defensor', 'Liverpool', 4, 0],
  ['Danubio', 'Peñarol', 0, 0],
  ['Danubio', 'Nacional', 1, 0],
  ['Danubio', 'Defensor', 0, 3],
  ['Danubio', 'Wanderers', 3, 1],
  ['Danubio', 'Liverpool', 3, 2],
  ['Wanderers', 'Peñarol', 1, 2],
  ['Wanderers', 'Nacional', 1, 2],
  ['Wanderers', 'Defensor', 1, 1],
  ['Wanderers', 'Danubio', 0, 2],
  ['Wanderers', 'Liverpool', 0, 1],
  ['Liverpool', 'Peñarol', 1, 1],
  ['Liverpool', 'Nacional', 4, 3],
  ['Liverpool', 'Defensor', 0, 2],
  ['Liverpool', 'Danubio', 1, 1],
  ['Liverpool', 'Wanderers', 1, 2],
];
const games = RAW.map(([home, away, homeGoals, awayGoals]) => ({ home, away, homeGoals, awayGoals }));
const byId = Object.fromEntries(statTests(games, (t) => t === 'Peñarol').map((t) => [t.id, t]));

describe('statTests (paridad con el pipeline)', () => {
  it('bondad de ajuste de los goles a favor y en contra', () => {
    expect(byId.gof_goles_favor?.statistic).toBeCloseTo(0.11925165063341782, 9);
    expect(byId.gof_goles_favor?.p).toBeCloseTo(0.7298475561851631, 6);
    expect(byId.gof_goles_favor?.detail).toMatchObject({ labels: ['0', '1', '2+'], observed: [1, 3, 6] });
    expect(byId.gof_goles_contra?.statistic).toBeCloseTo(0.5972839019626849, 9);
    expect(byId.gof_goles_contra?.detail).toMatchObject({ labels: ['0', '1+'], expected: [2.019, 7.981] });
  });

  it('intervalo de la media de goles a favor', () => {
    const ic = byId.ic_goles_favor;
    expect(ic?.statistic).toBeCloseTo(2.1, 9);
    expect(ic?.detail.low).toBeCloseTo(1.1197318961207787, 6);
    expect(ic?.decision).toBe('La media verdadera está entre 1.12 y 3.08 con 95 % de confianza.');
  });

  it('localía contra resultado y goles de la liga', () => {
    expect(byId.indep_localia_resultado?.statistic).toBeCloseTo(2, 9);
    expect(byId.indep_localia_resultado?.p).toBeCloseTo(0.3678794411714422, 6);
    expect(byId.indep_localia_resultado?.detail.observed).toEqual([
      [4, 1, 0],
      [2, 2, 1],
    ]);
    expect(byId.gof_goles_liga?.statistic).toBeCloseTo(4.619535766792179, 9);
    expect(byId.gof_goles_liga?.df).toBe(3);
    expect(byId.gof_goles_liga?.decision).toBe(
      'Con p = 0.202 ≥ 0,05 no hay evidencia para rechazar que los goles de la liga sean Poisson.',
    );
  });

  it('con menos de 8 partidos solo queda la prueba de la liga', () => {
    expect(statTests(games, (t) => t === 'Otro club').map((t) => t.id)).toEqual(['gof_goles_liga']);
  });
});

describe('dedupeGames', () => {
  it('el mismo partido en dos fuentes (un día de diferencia por la hora) cuenta una vez', () => {
    const g = (date: string, home: string, away: string) => ({ date, home, away, homeGoals: 1, awayGoals: 0 });
    const out = dedupeGames([
      g('2026-03-02', 'River Plate', 'Boca'),
      g('2026-03-03', 'River Plate', 'Boca'), // la otra fuente, en UTC
      g('2026-03-02', 'Ríver Plate', 'Boca'), // con tilde: el mismo
      g('2026-09-10', 'River Plate', 'Boca'), // la revancha meses después sí cuenta
      g('2026-01-20', 'Boca', 'River Plate'),
    ]);
    expect(out.map((x) => `${x.date} ${x.home}`)).toEqual([
      '2026-01-20 Boca',
      '2026-03-02 River Plate',
      '2026-09-10 River Plate',
    ]);
  });
});
