import { describe, expect, it } from 'vitest';

import { brier, eloRun, eloTimeline, expectedPoints, outcomeProbabilities, ratingOn } from './elo';

// Valores de referencia de `pipeline/metrics.py` con los mismos cuatro partidos.
const games = [
  { date: '2026-01-01', home: 'A', away: 'B', homeGoals: 2, awayGoals: 0 },
  { date: '2026-01-08', home: 'B', away: 'C', homeGoals: 1, awayGoals: 1 },
  { date: '2026-01-15', home: 'C', away: 'A', homeGoals: 0, awayGoals: 1 },
  { date: '2026-01-22', home: 'A', away: 'B', homeGoals: 0, awayGoals: 0 },
];

describe('Elo como el pipeline', () => {
  it('da el Elo antes de cada partido', () => {
    const before = eloRun(games.toReversed());
    expect(before.get('2026-01-01|A|B')).toEqual({ home: 1500, away: 1500 });
    expect(before.get('2026-01-08|B|C')?.home).toBeCloseTo(1492.8013, 4);
    expect(before.get('2026-01-15|C|A')?.away).toBeCloseTo(1507.1987, 4);
    const last = before.get('2026-01-22|A|B');
    expect(last?.home).toBeCloseTo(1519.8778, 4);
    expect(last?.away).toBeCloseTo(1490.192, 3);
  });

  it('probabilidades, Brier y xPts iguales a metrics.py', () => {
    const p = outcomeProbabilities(1519.8778266106015, 1490.1920231025056, true, 0.25);
    expect(p.win).toBeCloseTo(0.56934, 5);
    expect(p.draw).toBeCloseTo(0.218165, 5);
    expect(p.loss).toBeCloseTo(0.212495, 5);
    expect(brier(p, 'E')).toBeCloseTo(0.980567, 5);
    expect(expectedPoints(1.5, 0.8)).toBeCloseTo(1.876351, 5);
  });

  it('el último Elo conocido antes de una fecha, sin tildes ni mayúsculas', () => {
    const { history } = eloTimeline([{ date: '2026-01-01', home: 'Unión', away: 'B', homeGoals: 1, awayGoals: 0 }]);
    expect(ratingOn(history, 'union', '2026-01-02')).toBeCloseTo(1507.1987, 4);
    expect(ratingOn(history, 'Unión', '2026-01-01')).toBeNull();
    expect(ratingOn(history, 'Otro', '2026-02-01')).toBeNull();
  });
});
