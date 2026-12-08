import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import type { LandingData } from '@/lib/data/landing';
import type { PlayerRow, StatDef, TeamMatchRow } from '@/lib/stats/catalog';

import { CHARTS, shortComp, type ChartContext } from './definitions';

// El catálogo es la fuente única (data/chart_catalog.csv): cada gráfico con datos tiene que
// tener su dibujo y ninguno «sin datos» puede dibujarse con datos inventados.
const csv = readFileSync(fileURLToPath(new URL('../../../data/chart_catalog.csv', import.meta.url)), 'utf-8');
const rows = csv
  .trim()
  .split('\n')
  .slice(1)
  .map((line) => line.split(','))
  .map((cells) => ({ id: cells[0] ?? '', available: cells[8] === 'true' }));

describe('definiciones de los gráficos', () => {
  it('cada gráfico con datos del catálogo tiene su dibujo', () => {
    const missing = rows.filter((r) => r.available && !(r.id in CHARTS)).map((r) => r.id);
    expect(missing).toEqual([]);
  });

  it('ningún gráfico sin datos tiene dibujo y no sobran dibujos fuera del catálogo', () => {
    const ids = new Set(rows.map((r) => r.id));
    const unavailable = new Set(rows.filter((r) => !r.available).map((r) => r.id));
    expect(Object.keys(CHARTS).filter((id) => unavailable.has(id) || !ids.has(id))).toEqual([]);
  });

  it('los rótulos cortos de competición sirven para cualquier liga', () => {
    expect(
      [
        'Liga Profesional: Torneo Clausura',
        'Primera División: Torneo Apertura',
        'CONMEBOL Copa Libertadores',
        'Copa Sudamericana',
        'Copa Argentina',
        'Copa do Brasil',
        'Série A',
      ].map(shortComp),
    ).toEqual(['Clausura', 'Apertura', 'Libertadores', 'Sudamericana', 'C. Argentina', 'C. do Brasil', 'Série A']);
  });

  it('el piso de 50 gráficos con datos se cumple', () => {
    expect(rows.filter((r) => r.available).length).toBeGreaterThanOrEqual(50);
  });
});

// «N con datos» cuenta los dibujos que no devuelven {empty}: sin dato, ningún gráfico puede dibujar ceros.
const EMPTY: LandingData = {
  team: 'River Plate',
  isBoca: false,
  matches: [],
  players: [],
  playerCatalog: [],
  teamCatalog: [],
  windowValues: {},
  clubs: [],
  shots: [],
  formations: {},
  momentum: [],
  playerMatches: {},
  leaders: [],
  referees: [],
  previousSeason: [],
  tableEvolution: [],
  leaguePpg: null,
  params: {},
  situations: {},
  projectionDetail: {},
  metricSeries: {},
  models: { values: [], backtest: [], clubs: [], teamName: 'River Plate' },
  updated: null,
};
const withData = (data: LandingData) => {
  const regulars = data.players.filter((p) => p.minutes >= 450).toSorted((a, b) => b.minutes - a.minutes);
  const ctx: ChartContext = { data, team: data.team, matches: data.matches, regulars };
  return Object.entries(CHARTS)
    .filter(([, render]) => !('empty' in render(ctx)))
    .map(([id]) => id)
    .toSorted();
};

// Cuatro partidos reales de River en la Liga Profesional (`league_team_match`): las 42 claves de Promiedos.
const bands = (f: number[], a: number[]) =>
  Object.fromEntries(
    ['00_15', '16_30', '31_45', '46_60', '61_75', '76_90'].flatMap((b, i) => [
      [`goals_for_${b}`, f[i] ?? 0],
      [`goals_against_${b}`, a[i] ?? 0],
    ]),
  );
const river = (
  id: string,
  date: string,
  opponent: string,
  home: boolean,
  [gf, ga]: [number, number],
  // remates, al arco, posesión, ataques, tiros libres, córners, offsides, faltas, amarillas, rojas
  own: number[],
  rival: number[],
  goalBands: Record<string, number>,
): TeamMatchRow => {
  const keys = ['shots_total', 'shots_on_target', 'possession_pct', 'attacks', 'free_kicks', 'corners'];
  const more = ['offsides', 'fouls', 'yellow_cards', 'red_cards'];
  const stats: Record<string, number> = {
    matches: 1,
    wins: gf > ga ? 1 : 0,
    draws: gf === ga ? 1 : 0,
    losses: gf < ga ? 1 : 0,
    points: gf > ga ? 3 : gf === ga ? 1 : 0,
    goals_for: gf,
    goals_against: ga,
    goal_difference: gf - ga,
    clean_sheets: ga === 0 ? 1 : 0,
    failed_to_score: gf === 0 ? 1 : 0,
    ...goalBands,
  };
  [...keys, ...more].forEach((k, i) => {
    stats[k] = own[i] ?? 0;
    stats[`${k}_against`] = rival[i] ?? 0;
  });
  return {
    matchId: id,
    date,
    competitionCode: 'arg-liga-profesional-argentina',
    competitionName: 'Liga Profesional',
    opponent,
    home,
    goalsFor: gf,
    goalsAgainst: ga,
    referee: null,
    venue: null,
    stats,
  };
};
const RIVER = [
  river(
    'egdbhjd',
    '2026-01-24',
    'Barracas Central',
    false,
    [1, 0],
    [20, 7, 67, 103, 15, 6, 5, 9, 2, 0],
    [11, 2, 33, 72, 8, 6, 4, 15, 2, 0],
    bands([0, 0, 0, 1, 0, 0], []),
  ),
  river(
    'egdbhhg',
    '2026-01-28',
    'Gimnasia y Esgrima La Plata',
    true,
    [2, 0],
    [17, 8, 71, 44, 11, 6, 2, 12, 2, 1],
    [3, 1, 29, 32, 11, 4, 5, 11, 2, 2],
    bands([0, 0, 1, 1, 0, 0], []),
  ),
  river(
    'egdbhgg',
    '2026-02-01',
    'Rosario Central',
    false,
    [0, 0],
    [17, 4, 66, 83, 9, 3, 2, 16, 4, 0],
    [9, 3, 34, 48, 16, 6, 5, 10, 2, 0],
    bands([], []),
  ),
  river(
    'egdbhfb',
    '2026-02-07',
    'Tigre',
    true,
    [1, 4],
    [17, 5, 71, 89, 12, 7, 1, 9, 2, 1],
    [11, 6, 29, 53, 8, 2, 0, 13, 4, 0],
    bands([0, 0, 0, 0, 0, 1], [1, 1, 0, 1, 1, 0]),
  ),
];

describe('conteo de gráficos con datos', () => {
  it('sin partidos ni jugadores, todos los gráficos quedan vacíos', () => {
    expect(withData(EMPTY)).toEqual([]);
  });

  it('con solo los partidos de Promiedos dibujan los que usan esas claves; xG, minutos de ventaja, penales y estilo no', () => {
    expect(withData({ ...EMPTY, matches: RIVER })).toEqual(
      [
        'g01',
        'g04',
        'g05',
        'g06',
        'g07',
        'g08',
        'g09',
        'g10',
        'g20',
        'g21',
        'g24',
        'g30',
        'g34',
        'g35',
        'g59',
        'g60',
        'g63',
        'g67',
        'g70',
        'g71',
        'g72',
        'g102',
      ].toSorted(),
    );
  });

  it('con un plantel solo de planillas (sin xG, nota ni carga) dibujan los de goles, minutos y tarjetas', () => {
    expect(withData({ ...EMPTY, players: PENAROL, playerCatalog: CATALOG })).toEqual(
      ['g16', 'g39', 'g40', 'g41', 'g44', 'g45', 'g48', 'g52', 'g61', 'g97'].toSorted(),
    );
  });
});

// Peñarol en la Primera de Uruguay: totales de `league_player_line` (Promiedos) de los que más jugaron.
const stat = (id: string): StatDef => ({
  id,
  entity: 'player',
  name: id,
  short: id,
  description: '',
  reading: '',
  group: '',
  category: '',
  unit: '',
  source: 'Promiedos',
  level: 'A',
  formula: '',
  higherIsBetter: !['amarillas', 'rojas'].includes(id),
  available: true,
  estimated: false,
  per90: id !== 'minutos' && id !== 'minutos_como_suplente',
  rule: 'suma',
  arg1: id,
  arg2: '',
  factor: 1,
  lines: ['todas'],
  key: false,
});
const CATALOG = ['goles', 'asistencias', 'minutos', 'minutos_como_suplente', 'amarillas', 'rojas'].map(stat);
const player = (
  id: string,
  name: string,
  position: string,
  age: number,
  matches: number,
  [minutos, suplente, goles, asistencias, amarillas, rojas]: number[],
): PlayerRow => ({
  playerId: id,
  name,
  shortName: null,
  position,
  shirtNumber: null,
  age,
  heightCm: null,
  weightKg: null,
  foot: null,
  nationality: null,
  matches,
  minutes: minutos ?? 0,
  stats: {
    minutos: minutos ?? 0,
    minutos_como_suplente: suplente ?? 0,
    goles: goles ?? 0,
    asistencias: asistencias ?? 0,
    amarillas: amarillas ?? 0,
    rojas: rojas ?? 0,
  },
});
const PENAROL = [
  player('washington aguerre', 'Washington Aguerre', 'Arquero', 33, 32, [2880, 0, 0, 0, 5, 1]),
  player('matias arezo', 'Matias Arezo', 'Delantero', 24, 34, [2635, 149, 15, 1, 4, 1]),
  player('lucas ferreira', 'Lucas Ferreira', 'Defensor', 26, 31, [2588, 66, 3, 0, 12, 1]),
  player('nicolas fernandez', 'Nicolás Fernández', 'Mediocampista', 28, 32, [2433, 80, 4, 1, 8, 1]),
  player('eric remedi', 'Eric Remedi', 'Mediocampista', 31, 29, [2203, 135, 1, 2, 13, 2]),
];
