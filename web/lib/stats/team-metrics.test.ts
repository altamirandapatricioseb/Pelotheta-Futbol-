import { describe, expect, it } from 'vitest';

import type { TeamMatchRow } from './catalog';
import {
  calibratePythagorean,
  herfindahl,
  longestStreak,
  pythagoreanShare,
  stdev,
  teamWindowValues,
  type PlayerLineLike,
} from './team-metrics';

const match = (
  id: string,
  date: string,
  gf: number,
  ga: number,
  home: boolean,
  opponent: string,
  code = 'liga-apertura',
): TeamMatchRow<string> => ({
  matchId: id,
  date,
  competitionCode: code,
  competitionName: code,
  opponent,
  home,
  goalsFor: gf,
  goalsAgainst: ga,
  referee: null,
  venue: null,
  stats: {},
});

// G, G, E, P, G (el último es de copa) contra rivales de los tres tercios de una tabla de 6.
const MATCHES = [
  match('1', '2026-02-01', 2, 0, true, 'Alto'),
  match('2', '2026-02-08', 1, 0, false, 'Medio'),
  match('3', '2026-02-15', 1, 1, true, 'Bajo'),
  match('4', '2026-02-22', 0, 3, false, 'Alto'),
  match('5', '2026-03-01', 3, 1, true, 'De copa', 'copa'),
];
const ANNUAL = [
  { team_name: 'Alto', rank: 1 },
  { team_name: 'Club', rank: 2 },
  { team_name: 'Medio', rank: 3 },
  { team_name: 'Otro', rank: 4 },
  { team_name: 'Bajo', rank: 5 },
  { team_name: 'Último', rank: 6 },
];

describe('fórmulas de pipeline/metrics.py', () => {
  it('pitagóricos, rachas, desvío y concentración', () => {
    expect(pythagoreanShare(0, 0, 2)).toBe(0.5);
    expect(pythagoreanShare(2, 1, 2)).toBeCloseTo(0.8);
    expect(longestStreak(['G', 'G', 'E', 'G'], new Set(['G']))).toBe(2);
    expect(stdev([1])).toBeNull();
    expect(stdev([1, 3])).toBeCloseTo(Math.SQRT2);
    expect(herfindahl([])).toBeNull();
    expect(herfindahl([2, 2])).toBeCloseTo(0.5);
  });

  it('el exponente calibrado reproduce una tabla armada con ese exponente', () => {
    const x = 1.8;
    const table = [
      [40, 20],
      [30, 30],
      [20, 35],
      [25, 25],
    ].map(([gf = 0, ga = 0]) => ({
      played: 30,
      goals_for: gf,
      goals_against: ga,
      points: 90 * pythagoreanShare(gf, ga, x),
    }));
    expect(calibratePythagorean(table)).toBeCloseTo(x, 2);
  });
});

describe('teamWindowValues', () => {
  const lines: PlayerLineLike[] = MATCHES.flatMap((m) => [
    { matchId: m.matchId, player: 'joven', minutes: 90, goals: m.goalsFor, age: 20 },
    { matchId: m.matchId, player: 'grande', minutes: 30, goals: 0, age: 33 },
  ]);
  const out = teamWindowValues(MATCHES, {
    x: 2,
    annual: ANNUAL,
    positions: { todas: 2, 'liga-apertura': 3 },
    lines,
  });

  it('una ventana por competición y la de todas', () => {
    expect(Object.keys(out).toSorted()).toEqual(['copa', 'liga-apertura', 'todas']);
  });

  it('forma, rachas, consistencia y localía como el pipeline', () => {
    const all = out.todas ?? {};
    expect(all.eq_forma_5).toBe(3 + 3 + 1 + 0 + 3);
    expect(all.eq_racha_victorias).toBe(2);
    expect(all.eq_racha_invicto).toBe(3);
    expect(all.eq_racha_derrotas).toBe(1);
    expect(all.eq_racha_vallas).toBe(2);
    expect(all.eq_consistencia_gf).toBeCloseTo(stdev([2, 1, 1, 0, 3]) ?? 0);
    // Local: G, E, G = 7/3; visitante: G, P = 3/2.
    expect(all.eq_ventaja_localia).toBeCloseTo(7 / 3 - 3 / 2);
    expect(all.eq_puntos_pitagoricos).toBeCloseTo(15 * pythagoreanShare(7, 5, 2));
    expect(all.eq_exponente_pitagorico).toBe(2);
    expect(all.eq_posicion).toBe(2);
    expect(out['liga-apertura']?.eq_posicion).toBe(3);
    expect(out.copa?.eq_posicion).toBeUndefined();
  });

  it('puntos por partido contra cada tercio de la tabla anual; el rival de copa no cuenta', () => {
    const all = out.todas ?? {};
    expect(all.eq_ppp_rival_alto).toBeCloseTo(3 / 2);
    expect(all.eq_ppp_rival_medio).toBe(3);
    expect(all.eq_ppp_rival_bajo).toBe(1);
  });

  it('goleadores, edad del once y minutos por tramo de edad con la planilla', () => {
    const all = out.todas ?? {};
    expect(all.eq_herfindahl).toBe(1);
    expect(all.eq_edad_once).toBeCloseTo((20 * 450 + 33 * 150) / 600);
    expect(all.eq_min_hasta_21).toBeCloseTo(75);
    expect(all.eq_min_32_mas).toBeCloseTo(25);
    expect(all.eq_min_22_26).toBe(0);
  });

  it('con el 80 % de los partidos con planilla, se calcula con esos partidos', () => {
    const most = teamWindowValues(MATCHES, { x: 2, annual: [], positions: {}, lines: lines.slice(0, 8) });
    expect(most.todas?.eq_edad_once).toBeCloseTo((20 * 360 + 33 * 120) / 480);
  });

  it('con menos del 80 % de los partidos con planilla, nada de goleadores ni edades', () => {
    const partial = teamWindowValues(MATCHES, { x: 2, annual: [], positions: {}, lines: lines.slice(0, 2) });
    expect(partial.todas?.eq_herfindahl).toBeUndefined();
    expect(partial.todas?.eq_edad_once).toBeUndefined();
    expect(partial.todas?.eq_ppp_rival_alto).toBeUndefined();
    expect(partial.todas?.eq_forma_5).toBe(10);
  });
});
