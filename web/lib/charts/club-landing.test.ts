import { describe, expect, it } from 'vitest';

import type { TeamMatchRow } from '@/lib/stats/catalog';
import type { StandingLike } from '@/lib/stats/standings';

import {
  formationsFrom,
  leadersFrom,
  leaguePpg,
  metricSeriesFrom,
  momentumFrom,
  playerMatchesFrom,
  projectionDetailFrom,
  refereeRows,
  scorersFrom,
  seasonPoints,
  shotsFrom,
  situationCards,
  tableEvolution,
} from './club-landing';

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

const isFla = (t: string) => t === 'Flamengo';
const game = (
  date: string,
  stage: string,
  home: string,
  away: string,
  hg: number,
  ag: number,
  source = 'promiedos',
) => ({
  match_date: date,
  stage,
  home_team: home,
  away_team: away,
  home_goals: hg,
  away_goals: ag,
  source,
});

describe('tableEvolution', () => {
  it('rankea por puntos, diferencia y goles al cerrar cada fecha del club, solo en su torneo', () => {
    const rows = [
      // Apertura: no cuenta, el último partido del club es del Clausura.
      game('2026-02-01', 'Apertura, Fecha 1', 'Flamengo', 'Bahia', 5, 0),
      game('2026-07-01', 'Clausura, Fecha 1', 'Flamengo', 'Bahia', 1, 0),
      game('2026-07-01', 'Clausura, Fecha 1', 'Palmeiras', 'Santos', 3, 0),
      game('2026-07-08', 'Clausura, Fecha 2', 'Santos', 'Flamengo', 2, 2),
      game('2026-07-08', 'Clausura, Fecha 2', 'Bahia', 'Palmeiras', 0, 0),
      // Otra fuente con el mismo partido y otra grafía: no duplica ni suma un club.
      game('2026-07-08', 'Clausura, Fecha 2', 'Santos FC', 'Flamengo', 2, 2, 'otra'),
    ];
    expect(tableEvolution(rows, isFla)).toEqual([
      { date: '2026-07-01', position: 2, teams: 4 },
      { date: '2026-07-08', position: 2, teams: 4 },
    ]);
  });

  it('sin torneo en la etapa usa toda la temporada y sin partidos del club queda vacío', () => {
    const rows = [
      game('2026-05-30', 'Fecha 1', 'Flamengo', 'Coritiba', 3, 0),
      game('2026-05-30', 'Fecha 1', 'A', 'B', 1, 0),
    ];
    expect(tableEvolution(rows, isFla)).toEqual([{ date: '2026-05-30', position: 1, teams: 4 }]);
    expect(tableEvolution(rows, () => false)).toEqual([]);
  });
});

describe('seasonPoints', () => {
  it('un partido por fecha aunque lo traigan dos fuentes, ordenado', () => {
    const rows = [
      game('2025-03-02', 'Fecha 2', 'Bahia', 'Flamengo', 1, 1),
      game('2025-02-20', 'Fecha 1', 'Flamengo', 'Santos', 0, 1),
      game('2025-02-20', 'Fecha 1', 'Flamengo', 'Santos', 0, 1, 'otra'),
    ];
    expect(seasonPoints(rows, isFla)).toEqual([
      { date: '2025-02-20', points: 0 },
      { date: '2025-03-02', points: 1 },
    ]);
  });
});

describe('projectionDetailFrom', () => {
  it('lee el detalle como objeto o como texto JSON y descarta lo que no es número', () => {
    expect(
      projectionDetailFrom([
        { player_id: '7', stat_id: 'rendimiento_indice', detail: '{"componentes": {"A": 60, "C": "x"}}' },
        { player_id: '7', stat_id: 'potencial_beta', detail: { partes: { nivel: 30, tendencia: 5, edad: 9 } } },
        { player_id: '8', stat_id: 'potencial_beta', detail: 'no es json' },
      ]),
    ).toEqual({ '7': { components: { A: 60 }, parts: { nivel: 30, tendencia: 5, edad: 9 } } });
  });
});

describe('tablas por partido del archivo', () => {
  const fx = { home_team: 'Flamengo', away_team: 'São Paulo' };
  it('momentum desde el club: de visitante cambia el signo; cruza un día de diferencia (UTC)', () => {
    const rows = [
      { match_date: '2026-07-27', home_team: 'Chapecoense', away_team: 'Flamengo', minute: 1, value: 40 },
      { match_date: '2026-07-26', ...fx, minute: 1, value: 20 },
      { match_date: '2026-07-26', home_team: 'A', away_team: 'B', minute: 1, value: 99 },
    ];
    expect(momentumFrom(rows, FLAMENGO, isFla)).toEqual([{ minute: 1, value: -10 }]);
  });

  it('remates con las coordenadas del mapa (distancia al arco en medias canchas, ancho de 0 a 1)', () => {
    const shot = { match_date: '2026-07-26', ...fx, player_name: 'Pedro', minute: 10, xg: 0.3, outcome: 'gol' };
    const out = shotsFrom(
      [
        { ...shot, team: 'Flamengo', x: 90, y: 50 },
        { ...shot, team: 'São Paulo', x: 75, y: 20 },
        { ...shot, team: 'Flamengo', x: null, y: 50 },
      ],
      FLAMENGO,
      isFla,
    );
    expect(out.map((s) => [s.matchId, s.own, s.x, s.y])).toEqual([
      ['egdchfg', true, 0.2, 0.5],
      ['egdchfg', false, 0.5, 0.2],
    ]);
  });

  it('formaciones propias y del rival según la localía', () => {
    expect(
      formationsFrom(
        [
          { ext_id: 'egdchfh', home_formation: '4-4-2', away_formation: '4-3-3' },
          { ext_id: 'egdchha', home_formation: null, away_formation: null },
        ],
        FLAMENGO,
      ),
    ).toEqual({ egdchfh: { own: '4-3-3', rival: '4-4-2' } });
  });

  it('serie de métricas por partido del club', () => {
    expect(
      metricSeriesFrom([{ player_id: '7', match_date: '2026-05-30', stat_id: 'mejoria_alpha', value: 3 }], FLAMENGO),
    ).toEqual({ '7': { egdchha: { mejoria_alpha: 3 } } });
  });
});
