import { describe, expect, it } from 'vitest';

import type { TeamMatchRow } from '@/lib/stats/catalog';
import type { StandingLike } from '@/lib/stats/standings';

import { leadersFrom, leaguePpg, playerMatchesFrom, refereeRows, scorersFrom, situationCards } from './club-landing';

// Filas reales del archivo abierto (temporada 2026), recortadas a las columnas que se usan.
const match = (id: string, date: string, opponent: string, home: boolean, gf: number, ga: number): TeamMatchRow => ({
  matchId: id,
  date,
  competitionCode: 'bra-serie-a',
  competitionName: 'Série A',
  opponent,
  home,
  goalsFor: gf,
  goalsAgainst: ga,
  referee: null,
  venue: null,
  stats: {},
});

// Flamengo en la Série A (league_team_match).
const FLAMENGO = [
  match('egdchha', '2026-05-30', 'Coritiba', true, 3, 0),
  match('egdchfh', '2026-07-22', 'Chapecoense', false, 4, 0),
  match('egdchfg', '2026-07-26', 'São Paulo', true, 1, 1),
];

describe('refereeRows', () => {
  // José Burgos en la Primera de Uruguay: Promiedos no da faltas en esa liga.
  const burgos = [
    [5, 6, 0, 0],
    [4, 1, 0, 0],
    [3, 4, 0, 1],
    [0, 1, 1, 1],
    [1, 0, 0, 0],
    [3, 2, 1, 0],
  ].map(([yh, ya, rh, ra]) => ({
    referee: 'José Burgos',
    yellow_home: yh,
    yellow_away: ya,
    red_home: rh,
    red_away: ra,
    fouls_home: null,
    fouls_away: null,
  }));

  it('promedia las tarjetas de los dos equipos y deja las faltas sin dato si no hay', () => {
    expect(refereeRows(burgos)).toEqual([{ name: 'José Burgos', games: 6, yellow: 5, red: 0.67, fouls: null }]);
  });

  it('descarta árbitros con menos de cinco partidos o sin amarillas', () => {
    expect(refereeRows(burgos.slice(0, 4))).toEqual([]);
    expect(refereeRows(burgos.map((r) => ({ ...r, yellow_home: null })))).toEqual([]);
  });
});

describe('leaguePpg', () => {
  const st = (table: string, team: string, played: number, points: number): StandingLike => ({
    table_name: table,
    rank: null,
    team_name: team,
    played,
    won: null,
    drawn: null,
    lost: null,
    goals_for: null,
    goals_against: null,
    points,
  });

  it('usa la tabla anual publicada y no la de promedios', () => {
    const rows = [
      st('Tabla Anual - Tabla Anual', 'River Plate', 31, 60),
      st('Tabla Anual - Tabla Anual', 'Aldosivi', 31, 23),
      st('Promedios - Relegation', 'River Plate', 100, 190),
      st('Apertura - Zona A', 'River Plate', 16, 30),
    ];
    expect(leaguePpg(rows)).toBeCloseTo(83 / 62);
  });

  it('en una liga de un solo torneo usa esa tabla; sin tabla, null', () => {
    expect(leaguePpg([st('Temporada Regular', 'Flamengo', 37, 80), st('Temporada Regular', 'Santos', 37, 40)])).toBe(
      120 / 74,
    );
    expect(leaguePpg([])).toBeNull();
  });
});

describe('leadersFrom', () => {
  // Liga Profesional: Promiedos escribe los clubes con un código.
  const rows = [
    { stat: 'goles', rank: 3, player_name: 'Junior Marabel', team_name: 'hbbh', value: 8 },
    { stat: 'goles', rank: 1, player_name: 'Ronaldo Martínez', team_name: 'ihc', value: 10 },
    { stat: 'asistencias', rank: 1, player_name: 'Otro', team_name: 'River Plate', value: 9 },
    { stat: 'goles', rank: 5, player_name: 'Cristian Tarragona', team_name: 'Unión de Santa Fe', value: 7 },
  ];
  const squads = [
    { player_name: 'Junior Marabel', team_name: 'Sarmiento Junín' },
    { player_name: 'Cristián Tarragona', team_name: 'Unión de Santa Fe' },
  ];

  it('ordena los goleadores y resuelve el código por el plantel del jugador', () => {
    expect(leadersFrom(rows, ['Unión de Santa Fe', 'Sarmiento Junín'], squads)).toEqual([
      { name: 'Ronaldo Martínez', team: '', value: 10 },
      { name: 'Junior Marabel', team: 'Sarmiento Junín', value: 8 },
      { name: 'Cristian Tarragona', team: 'Unión de Santa Fe', value: 7 },
    ]);
  });
});

describe('scorersFrom', () => {
  // Primera de Uruguay: `league_leader` quedó en la primera fecha (cuatro jugadores con un gol); las
  // planillas de todos los partidos dan la tabla real (Maximiliano Gómez 19, Álvaro López 17).
  const line = (player_name: string, team_name: string, goals: number | null) => ({
    player_key: player_name.toLowerCase(),
    player_name,
    team_name,
    goals,
  });

  it('suma los goles por jugador y club, ordena y descarta a los que no marcaron', () => {
    const lines = [
      ...Array.from({ length: 9 }, () => line('Maximiliano Gómez', 'Nacional', 2)),
      line('Maximiliano Gómez', 'Nacional', 1),
      line('Álvaro López', 'Albion', 17),
      line('Matias Arezo', 'Peñarol', 15),
      line('Washington Aguerre', 'Peñarol', 0),
      line('Eric Remedi', 'Peñarol', null),
    ];
    expect(scorersFrom(lines)).toEqual([
      { name: 'Maximiliano Gómez', team: 'Nacional', value: 19 },
      { name: 'Álvaro López', team: 'Albion', value: 17 },
      { name: 'Matias Arezo', team: 'Peñarol', value: 15 },
    ]);
  });

  it('deja 15 y desempata por nombre', () => {
    const many = Array.from({ length: 20 }, (_, i) => line(`Jugador ${String(i).padStart(2, '0')}`, 'Club', 1));
    const top = scorersFrom(many);
    expect(top).toHaveLength(15);
    expect(top[0]?.name).toBe('Jugador 00');
  });
});

describe('playerMatchesFrom', () => {
  it('cruza por fecha con los partidos del club, deja las claves de Boca y saltea al que no jugó', () => {
    const line = (playerId: string | number, date: string | null, stats: Record<string, number>) => ({
      playerId,
      date,
      stats,
    });
    const out = playerMatchesFrom(
      [
        line('pedro', '2026-05-30', { minutes: 90, starts: 1, goals: 2, assists: 0, yellow_cards: 1 }),
        line(90661, '2026-07-26', { minutes: 78, starts: 1, rating: 7.4, goals: 1 }),
        line(90661, '2026-01-01', { minutes: 90 }), // no es partido del club
        line('bruno henrique', '2026-07-22', { minutes: 0, starts: 0, goals: 0 }), // en el banco
        line('ss123', null, { minutes: 1500, goals: 4 }), // total de un perfil, sin partidos
      ],
      FLAMENGO,
    );
    expect(out).toEqual({
      pedro: { egdchha: { minutes: 90, starts: 1, goals: 2, assists: 0 } },
      '90661': { egdchfg: { minutes: 78, starts: 1, rating: 7.4, goals: 1 } },
    });
  });
});

describe('situationCards', () => {
  const row = (param: string, order: number, n: number, w: number, d: number, l: number, ppg: number) => ({
    param,
    order,
    n,
    w,
    d,
    l,
    ppg,
    winPct: (w / n) * 100,
    goalDiff: 0,
  });

  it('se queda con las tarjetas de los gráficos 14 y 66 y solo los campos que usan', () => {
    const rows = new Map([
      ['s132', [row('Flamengo marca primero', 1, 4, 2, 1, 1, 1.75)]],
      ['s006', [row('+1', 1, 1, 0, 1, 0, 1)]],
      ['s007', []],
      ['s015', [row('A favor (+3 o más)', 1, 2, 2, 0, 0, 3)]],
    ]);
    expect(situationCards(rows)).toEqual({
      s132: [{ param: 'Flamengo marca primero', order: 1, n: 4, w: 2, d: 1, l: 1, ppg: 1.75 }],
      s006: [{ param: '+1', order: 1, n: 1, w: 0, d: 1, l: 0, ppg: 1 }],
    });
  });
});
