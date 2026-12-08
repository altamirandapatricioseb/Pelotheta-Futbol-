import { describe, expect, it } from 'vitest';

import { clubRowsFromMatches, leagueComparison, type ClubRow } from './league';

const clubs: ClubRow[] = [
  { team: 'Boca Juniors', stats: { goals_for: 1.5, goals_against: 0.8, clean_sheets: 14, games: 31 } },
  { team: 'River Plate', stats: { goals_for: 1.4, goals_against: 0.9, clean_sheets: 12, games: 31 } },
  { team: 'Otro', stats: { goals_for: 0.5, goals_against: 1.4, clean_sheets: 5, games: 30 } },
];

describe('leagueComparison', () => {
  it('promedio de la liga por partido y percentil del equipo elegido', () => {
    const goals = leagueComparison('eq_goles_favor', true, clubs, 'Boca Juniors');
    expect(goals?.average).toBeCloseTo((1.5 + 1.4 + 0.5) / 3);
    expect(goals?.teamPercentile).toBe(100);
    expect(leagueComparison('eq_goles_favor', true, clubs, 'River Plate')?.teamPercentile).toBe(50);
  });

  it('si más bajo es mejor, el percentil se invierte', () => {
    expect(leagueComparison('eq_goles_contra', false, clubs, 'Boca Juniors')?.teamPercentile).toBe(100);
  });

  it('las que la fuente da como total se pasan a porcentaje de partidos', () => {
    const cs = leagueComparison('eq_pct_vallas', true, clubs, 'Boca Juniors');
    expect(cs?.average).toBeCloseTo(((14 / 31 + 12 / 31 + 5 / 30) / 3) * 100);
  });

  it('sin equivalente en la liga, no hay comparación; un equipo fuera de la liga no tiene percentil', () => {
    expect(leagueComparison('eq_dominio', true, clubs, 'Boca Juniors')).toBeNull();
    expect(leagueComparison('eq_goles_favor', true, clubs, 'Flamengo')?.teamPercentile).toBeNull();
  });
});

describe('clubRowsFromMatches', () => {
  it('promedia por partido con dato, suma los totales y cuenta los partidos', () => {
    const rows = clubRowsFromMatches([
      { team: 'A', stats: { goals_for: 2, goals_against: 0, clean_sheets: 1, red_cards: 1, shots_total: 10 } },
      { team: 'A', stats: { goals_for: 1, goals_against: 1, clean_sheets: 0, red_cards: 0 } },
      { team: 'B', stats: { goals_for: 0, goals_against: 2, clean_sheets: 0 } },
    ]);
    const a = rows.find((r) => r.team === 'A')?.stats;
    expect(a).toEqual({
      games: 2,
      goals_for: 1.5,
      goals_against: 0.5,
      shots_for: 10,
      clean_sheets: 1,
      red_cards_total: 1,
    });
    expect(leagueComparison('eq_pct_vallas', true, rows, 'A')?.average).toBeCloseTo((50 + 0) / 2);
    expect(rows.find((r) => r.team === 'B')?.stats.red_cards_total).toBeUndefined();
  });
});

describe('avanzadas del crudo privado', () => {
  it('xG, pases y precisión de pase como suma sobre suma', () => {
    const [row] = clubRowsFromMatches([
      { team: 'A', stats: { matches: 1, xg: 1, passes: 400, passes_accurate: 300 } },
      { team: 'A', stats: { matches: 1, xg: 2, passes: 100, passes_accurate: 100 } },
      { team: 'A', stats: { matches: 1 } },
    ]);
    expect(row?.stats).toMatchObject({ games: 3, xg_for: 1.5, passes: 250 });
    expect(row?.stats.pass_accuracy_pct).toBeCloseTo(80);
  });
});
