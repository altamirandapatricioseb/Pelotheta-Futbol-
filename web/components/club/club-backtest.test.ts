import { describe, expect, it } from 'vitest';

import { backtestSummary } from './club-backtest';

const row = (p: [number, number, number], score: [number | null, number | null]) => ({
  match_date: '2026-03-01',
  home_team: 'A',
  away_team: 'B',
  p_home: p[0],
  p_draw: p[1],
  p_away: p[2],
  actual_home: score[0],
  actual_away: score[1],
});

describe('backtest del predictor por club', () => {
  it('cuenta aciertos del resultado más probable y promedia el Brier; sin marcador no cuenta', () => {
    const summary = backtestSummary([
      row([0.6, 0.3, 0.1], [2, 0]),
      row([0.6, 0.3, 0.1], [0, 1]),
      row([1, 0, 0], [null, null]),
    ]);
    expect([summary.n, summary.hits]).toEqual([2, 1]);
    // (0,4² + 0,3² + 0,1²) y (0,6² + 0,3² + 0,9²): 0,26 y 1,26 → 0,76
    expect(summary.brier).toBeCloseTo(0.76);
  });
});
