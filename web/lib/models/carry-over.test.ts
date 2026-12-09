import { describe, expect, it } from 'vitest';

import { withPreviousSeason } from '@/lib/season';

import { carryOver } from './league-market';

describe('temporada anterior en los modelos', () => {
  it('suma solo a quien sigue en la liga, con su club de hoy', () => {
    const now = [
      { player_id: 1, player_name: 'A', team_name: 'Viejo', match_date: '2026-02-01' },
      { player_id: 1, player_name: 'A', team_name: 'Nuevo', match_date: '2026-03-01' },
    ];
    const before = [
      { player_id: 1, player_name: 'A', team_name: 'Otro', match_date: '2025-05-01', goals: 3 },
      { player_id: 2, player_name: 'B', team_name: 'Otro', match_date: '2025-05-01', goals: 9 },
    ];
    expect(carryOver(now, before)).toEqual([
      { player_id: 1, player_name: 'A', team_name: 'Nuevo', match_date: '2025-05-01', goals: 3 },
    ]);
  });

  it('de febrero a junio', () => {
    expect(withPreviousSeason(new Date(2026, 0, 20))).toBe(false);
    expect(withPreviousSeason(new Date(2026, 5, 30))).toBe(true);
    expect(withPreviousSeason(new Date(2026, 6, 1))).toBe(false);
  });
});
