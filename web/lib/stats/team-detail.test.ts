import { describe, expect, it } from 'vitest';

import type { StatDef } from './catalog';
import { statDetail, type DetailRow } from './team-detail';

function stat(id: string, over: Partial<StatDef> = {}): StatDef {
  return {
    id,
    entity: 'team',
    name: id,
    short: id,
    description: '',
    reading: '',
    group: 'Ataque',
    category: 'ataque',
    unit: '',
    source: '',
    level: 'A',
    formula: '',
    higherIsBetter: true,
    available: true,
    estimated: false,
    per90: true,
    rule: 'suma',
    arg1: id,
    arg2: '',
    factor: 1,
    lines: ['todas'],
    key: false,
    ...over,
  };
}

const SHOTS = stat('eq_remates', { arg1: 'shots_total' });
const ON_TARGET = stat('eq_remates_arco', { arg1: 'shots_on_target' });
const ACCURACY = stat('eq_precision', {
  rule: 'cociente',
  arg1: 'eq_remates_arco',
  arg2: 'eq_remates',
  factor: 100,
  unit: '%',
});
const byId = new Map([SHOTS, ON_TARGET, ACCURACY].map((s) => [s.id, s]));

const row = (
  id: string,
  date: string,
  gf: number,
  ga: number,
  home: boolean,
  opponent: string,
  stats: Record<string, number>,
): DetailRow => ({
  matchId: id,
  date,
  competitionCode: date < '2026-07-01' ? 'apertura' : 'clausura',
  competitionName: date < '2026-07-01' ? 'Apertura' : 'Clausura',
  opponent,
  home,
  goalsFor: gf,
  goalsAgainst: ga,
  stats,
});

const ROWS = [
  row('a', '2026-05-20', 2, 0, true, 'Rival', { shots_total: 10, shots_on_target: 5 }),
  row('b', '2026-06-25', 0, 1, false, 'Otro', { shots_total: 4, shots_on_target: 1 }),
  row('c', '2026-07-10', 1, 1, true, 'Rival', {}),
  row('d', '2026-07-20', 3, 1, false, 'Rival', { shots_total: 6, shots_on_target: 0 }),
];

describe('statDetail', () => {
  it('serie partido a partido con resultado; sin dato, null', () => {
    const { series } = statDetail(ROWS.toReversed(), SHOTS, byId);
    expect(series.map((p) => [p.matchId, p.result, p.value])).toEqual([
      ['a', 'G', 10],
      ['b', 'P', 4],
      ['c', 'E', null],
      ['d', 'G', 6],
    ]);
  });

  it('ventanas como api.stat_windows: últimos, días desde el último con dato, mes, competición, localía, resultado y rival', () => {
    const { windows } = statDetail(ROWS, SHOTS, byId);
    const w = Object.fromEntries(windows.map((x) => [x.key, x]));
    expect(w.u1).toMatchObject({ n: 1, value: 6, total: 6 });
    expect(w.u3).toMatchObject({ n: 3, value: 20 / 3, best: 10, worst: 4 });
    expect(w.d30).toMatchObject({ n: 2, value: 5 });
    expect(w.mes).toMatchObject({ n: 1, value: 6 });
    expect(w.mes_anterior).toMatchObject({ n: 1, value: 4 });
    expect(w.temporada).toMatchObject({ n: 3, value: 20 / 3, total: 20, delta: 0 });
    expect(w['comp:clausura']).toMatchObject({ label: 'Clausura', n: 1, value: 6 });
    expect(w.local).toMatchObject({ n: 1, value: 10 });
    expect(w['res:G']).toMatchObject({ label: 'En victorias', n: 2, value: 8 });
    expect(w['rival:Rival']).toMatchObject({ n: 2, value: 8, delta: 8 - 20 / 3 });
    // Contra Otro hay un solo partido: no hay ventana.
    expect(w['rival:Otro']).toBeUndefined();
    expect(windows.map((x) => x.order)).toEqual(windows.map((x) => x.order).toSorted((a, b) => a - b));
  });

  it('los cocientes suman arriba y abajo, no promedian porcentajes', () => {
    const { series, windows } = statDetail(ROWS, ACCURACY, byId);
    expect(series.map((p) => p.value)).toEqual([50, 25, null, 0]);
    const season = windows.find((x) => x.key === 'temporada');
    expect(season?.value).toBeCloseTo((6 / 20) * 100);
    expect(season?.total).toBeNull();
  });

  it('sin ningún dato, sin ventanas', () => {
    expect(statDetail(ROWS, stat('eq_xg', { arg1: 'xg' }), byId).windows).toEqual([]);
  });
});
