import { describe, expect, it } from 'vitest';

import type { PlayerRow, StatDef } from '@/lib/stats/catalog';

import {
  bookStats,
  comparisonSheet,
  indexSheet,
  masterSheet,
  media,
  minMinutes,
  percentile,
  percentileSheet,
} from './sheets';

const stat = (over: Partial<StatDef>): StatDef => ({
  id: 'goles',
  entity: 'player',
  name: 'Goles',
  short: 'G',
  description: '',
  reading: '',
  group: 'Ataque',
  category: 'ataque',
  unit: 'goles',
  source: 'promiedos',
  level: 'A',
  formula: '',
  higherIsBetter: true,
  available: true,
  estimated: false,
  per90: true,
  rule: 'suma',
  arg1: 'goals',
  arg2: '',
  factor: 1,
  lines: ['todas'],
  key: false,
  ...over,
});

const player = (name: string, position: string, minutes: number, stats: Record<string, number>): PlayerRow => ({
  playerId: name,
  name,
  shortName: null,
  position,
  shirtNumber: null,
  age: null,
  heightCm: null,
  weightKg: null,
  foot: null,
  nationality: null,
  matches: 10,
  minutes,
  stats,
});

const goals = stat({});
const squad = [
  player('A', 'Delantero', 900, { goles: 10 }),
  player('B', 'Delantero', 900, { goles: 5 }),
  player('C', 'Arquero', 900, {}),
  player('D', 'Defensor', 100, { goles: 1 }),
];

describe('libro de Excel de un club', () => {
  it('deja afuera las estadísticas de perfil, sin fuente o no disponibles', () => {
    const list = [
      goals,
      stat({ id: 'p', rule: 'perfil' }),
      stat({ id: 'n', rule: 'nd' }),
      stat({ id: 'x', available: false }),
    ];
    expect(bookStats(list).map((s) => s.id)).toEqual(['goles']);
  });

  it('baja el mínimo de minutos en competiciones cortas y promedia cada 90 sin inventar ceros', () => {
    expect(minMinutes(squad)).toBe(360);
    expect(minMinutes([player('E', 'Delantero', 2000, {})])).toBe(450);
    expect(media(squad.slice(0, 2), goals)).toBe(0.75);
    expect(media(squad.slice(2, 3), goals)).toBeNull();
  });

  it('calcula el percentil como el libro de Boca', () => {
    expect(percentile([1, 2, 3, 4], 4, true)).toBe(87.5);
    expect(percentile([1, 2, 3, 4], 1, false)).toBe(87.5);
    expect(percentile([], 1, true)).toBe(0);
  });

  it('arma las hojas aunque no haya jugadores', () => {
    expect(masterSheet([], [goals]).rows).toEqual([['Jugador', 'Línea', 'Partidos', 'Minutos', 'Goles']]);
    expect(percentileSheet([], [goals]).rows).toHaveLength(1);
    const cmp = comparisonSheet(squad, [goals]);
    expect(cmp.rows[2]).toEqual(['Goles', 0.75, null, null, null, 0.75]);
    expect(indexSheet([cmp], { Comparación: 'Medias' }).rows).toEqual([
      ['Hoja', 'Contenido'],
      ['Comparación', 'Medias'],
    ]);
  });
});
